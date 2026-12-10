import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { recalibrateOverlappingLeaves } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ holidayDate?: string }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await recalibrateOverlappingLeaves(auth.user, body.holidayDate);
	return fromEngineResult(res);
};
