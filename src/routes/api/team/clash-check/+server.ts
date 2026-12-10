import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import { checkTeamLeaveClashes } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		department?: string;
		startDate?: string;
		endDate?: string;
		excludeAppId?: string;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await checkTeamLeaveClashes(
		body.department || auth.user.department,
		body.startDate || '',
		body.endDate || '',
		body.excludeAppId
	);
	return fromEngineResult(res);
};
