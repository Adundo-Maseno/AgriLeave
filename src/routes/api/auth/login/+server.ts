import { isIP } from 'node:net';
import type { RequestHandler } from './$types';
import { authenticateUser, createSession, setSessionCookie } from '$lib/server/auth';
import { fail, ok, readJsonBody } from '$lib/server/http';

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 10;

interface RateLimitEntry {
	count: number;
	resetAt: number;
}

const failedLoginAttempts = new Map<string, RateLimitEntry>();

function pruneExpiredAttempts(now: number): void {
	if (failedLoginAttempts.size < 500) return;
	for (const [key, entry] of failedLoginAttempts.entries()) {
		if (now >= entry.resetAt) {
			failedLoginAttempts.delete(key);
		}
	}
}

function getRateLimitRetryAfterSeconds(key: string, now: number): number {
	const entry = failedLoginAttempts.get(key);
	if (!entry) return 0;
	if (now >= entry.resetAt) {
		failedLoginAttempts.delete(key);
		return 0;
	}
	if (entry.count < MAX_FAILED_ATTEMPTS) return 0;
	return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
}

function isLoopbackIp(ip: string): boolean {
	const normalized = ip.trim().toLowerCase();
	return normalized === '127.0.0.1' || normalized === '::1' || normalized === '::ffff:127.0.0.1';
}

function extractValidIp(headerValue: string | null): string | null {
	if (!headerValue) return null;
	for (const part of headerValue.split(',')) {
		const candidate = part.trim();
		if (candidate && isIP(candidate) !== 0) {
			return candidate;
		}
	}
	return null;
}

function resolveClientIp(event: Parameters<RequestHandler>[0]): string {
	let directIp = '';
	try {
		directIp = event.getClientAddress() || '';
	} catch {
		directIp = '';
	}

	if (directIp && !isLoopbackIp(directIp)) {
		return directIp;
	}

	const forwardedIp =
		extractValidIp(event.request.headers.get('x-forwarded-for')) ||
		extractValidIp(event.request.headers.get('x-real-ip'));
	if (forwardedIp) {
		return forwardedIp;
	}

	return directIp || 'unknown';
}

function recordFailedAttempt(key: string, now: number): void {
	pruneExpiredAttempts(now);
	const existing = failedLoginAttempts.get(key);
	if (!existing || now >= existing.resetAt) {
		failedLoginAttempts.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
		return;
	}
	existing.count += 1;
}

function formatDbError(err: unknown): { message: string; status: number } {
	const e = err as { code?: string; errno?: number };
	const code = e?.code || '';
	if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ENOTFOUND') {
		return {
			status: 503,
			message: `Database connection failed (${code}). Check DB_HOST, DB_PORT, and MySQL server status in Hostinger.`
		};
	}
	if (code === 'ER_ACCESS_DENIED_ERROR' || code === 'ER_DBACCESS_DENIED_ERROR') {
		return {
			status: 503,
			message: 'Database access denied. Check DB_USER, DB_PASSWORD, and DB_NAME in Hostinger environment variables.'
		};
	}
	if (code === 'ER_BAD_DB_ERROR') {
		return {
			status: 503,
			message: 'Database does not exist. Check DB_NAME in Hostinger environment variables.'
		};
	}
	if (code === 'ER_NO_SUCH_TABLE') {
		return {
			status: 503,
			message: 'Database tables are not initialized yet. Run `npm run db:migrate` or check /api/health.'
		};
	}
	return {
		status: 500,
		message: 'Unexpected server error during login.'
	};
}

export const POST: RequestHandler = async (event) => {
	const { request, cookies } = event;
	const body = await readJsonBody<{ email?: string; password?: string }>(request);
	if (!body) return fail('Invalid JSON body', 400);

	const now = Date.now();
	const clientIp = resolveClientIp(event);

	const normalizedEmail = (body.email || '').trim().toLowerCase();
	const ipKey = `ip:${clientIp}`;
	const emailKey = normalizedEmail ? `email:${normalizedEmail}` : '';

	const retryAfterSeconds = Math.max(
		getRateLimitRetryAfterSeconds(ipKey, now),
		emailKey ? getRateLimitRetryAfterSeconds(emailKey, now) : 0
	);

	if (retryAfterSeconds > 0) {
		const res = fail('Too many failed login attempts. Please try again in 15 minutes.', 429);
		res.headers.set('Retry-After', String(retryAfterSeconds));
		return res;
	}

	try {
		const result = await authenticateUser(body.email || '', body.password || '');
		if (!result.success) {
			recordFailedAttempt(ipKey, now);
			if (emailKey) recordFailedAttempt(emailKey, now);
			return fail(result.error, 401);
		}

		if (emailKey) failedLoginAttempts.delete(emailKey);

		const sessionToken = await createSession(result.user.id);
		setSessionCookie(cookies, sessionToken);

		return ok({ user: result.user });
	} catch (err) {
		console.error('[api/auth/login] error:', err);
		const mapped = formatDbError(err);
		return fail(mapped.message, mapped.status);
	}
};
