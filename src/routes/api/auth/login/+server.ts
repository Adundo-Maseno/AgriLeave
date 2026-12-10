import type { RequestHandler } from './$types';
import { authenticateUser, createSession, setSessionCookie } from '$lib/server/auth';
import { fail, ok, readJsonBody } from '$lib/server/http';

export const POST: RequestHandler = async ({ request, cookies }) => {
	const body = await readJsonBody<{ email?: string; password?: string }>(request);
	if (!body) return fail('Invalid JSON body', 400);

	const result = await authenticateUser(body.email || '', body.password || '');
	if (!result.success) {
		return fail(result.error, 401);
	}

	const sessionToken = await createSession(result.user.id);
	setSessionCookie(cookies, sessionToken);

	return ok({ user: result.user });
};
