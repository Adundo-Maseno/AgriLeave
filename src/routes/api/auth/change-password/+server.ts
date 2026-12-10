import type { RequestHandler } from './$types';
import { changeUserPassword, createSession, setSessionCookie } from '$lib/server/auth';
import { fail, ok, readJsonBody, requireUser } from '$lib/server/http';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ currentPassword?: string; newPassword?: string }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await changeUserPassword(
		auth.user.id,
		body.currentPassword || '',
		body.newPassword || ''
	);
	if (!res.success) {
		return fail(res.error || 'Failed to change password', 400);
	}

	const sessionToken = await createSession(auth.user.id);
	setSessionCookie(event.cookies, sessionToken);

	return ok({ ok: true });
};
