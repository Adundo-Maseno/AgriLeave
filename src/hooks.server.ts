import { json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { getSessionUser } from '$lib/server/auth';
import { startAutomationScheduler } from '$lib/server/scheduler';

startAutomationScheduler();

const PASSWORD_CHANGE_ALLOWED_API_PATHS = new Set([
	'/api/auth/change-password',
	'/api/auth/logout',
	'/api/auth/me',
	'/api/auth/login',
	'/api/auth/google',
	'/api/auth/google/callback',
	'/api/health',
	'/api/cron/daily'
]);

function applySecurityHeaders(response: Response, pathname: string): Response {
	if (!response.headers.has('X-Frame-Options')) {
		response.headers.set('X-Frame-Options', 'DENY');
	}
	if (!response.headers.has('X-Content-Type-Options')) {
		response.headers.set('X-Content-Type-Options', 'nosniff');
	}
	if (!response.headers.has('Referrer-Policy')) {
		response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	}
	if (!response.headers.has('Permissions-Policy')) {
		response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
	}
	if (pathname.startsWith('/api/') && !response.headers.has('Cache-Control')) {
		response.headers.set('Cache-Control', 'no-store');
	}
	return response;
}

export const handle: Handle = async ({ event, resolve }) => {
	try {
		event.locals.user = await getSessionUser(event.cookies);
	} catch (err) {
		console.error('[hooks] session lookup failed:', err);
		event.locals.user = null;
	}

	const pathname = event.url.pathname;
	const normalizedPath =
		pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;

	if (
		event.locals.user?.mustChangePassword === true &&
		pathname.startsWith('/api/') &&
		!PASSWORD_CHANGE_ALLOWED_API_PATHS.has(normalizedPath)
	) {
		const blockedResponse = json(
			{
				success: false,
				error: 'Password change required before accessing workspace resources.',
				code: 'PASSWORD_CHANGE_REQUIRED'
			},
			{ status: 403 }
		);
		return applySecurityHeaders(blockedResponse, pathname);
	}

	const response = await resolve(event);
	return applySecurityHeaders(response, pathname);
};
