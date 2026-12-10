import type { RequestHandler } from './$types';
import { authenticateUser, createSession, setSessionCookie } from '$lib/server/auth';
import { fail, ok, readJsonBody } from '$lib/server/http';

function formatDbError(err: unknown): { message: string; status: number } {
	const e = err as { code?: string; errno?: number; message?: string };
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
		message: e?.message ? `Login error: ${e.message}` : 'Unexpected server error during login.'
	};
}

export const POST: RequestHandler = async ({ request, cookies }) => {
	const body = await readJsonBody<{ email?: string; password?: string }>(request);
	if (!body) return fail('Invalid JSON body', 400);

	try {
		const result = await authenticateUser(body.email || '', body.password || '');
		if (!result.success) {
			return fail(result.error, 401);
		}

		const sessionToken = await createSession(result.user.id);
		setSessionCookie(cookies, sessionToken);

		return ok({ user: result.user });
	} catch (err) {
		console.error('[api/auth/login] error:', err);
		const mapped = formatDbError(err);
		return fail(mapped.message, mapped.status);
	}
};
