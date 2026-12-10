import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import { amendLeaveDates } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		newStartDate?: string;
		newEndDate?: string;
		reason?: string;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	if (!body.newStartDate || !body.newEndDate) {
		return fail('newStartDate and newEndDate are required', 400);
	}

	const res = await amendLeaveDates(
		auth.user,
		event.params.id,
		body.newStartDate,
		body.newEndDate,
		body.reason || ''
	);
	return fromEngineResult(res);
};
