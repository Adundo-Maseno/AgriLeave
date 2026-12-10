import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import { cancelApplication } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ reason?: string }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await cancelApplication(auth.user, event.params.id, body.reason || '');
	return fromEngineResult(res);
};
