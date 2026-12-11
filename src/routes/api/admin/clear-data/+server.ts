import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import { normalizeRole } from '$lib/server/auth';
import { clearSystemData } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	if (normalizeRole(auth.user.role) !== 'admin') {
		return fail('Super Administrator access is required to clear system data', 403);
	}

	const body = await readJsonBody<{
		confirmationPhrase?: string;
		currentPassword?: string;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await clearSystemData(auth.user, {
		confirmationPhrase: body.confirmationPhrase,
		currentPassword: body.currentPassword
	});
	return fromEngineResult(res);
};
