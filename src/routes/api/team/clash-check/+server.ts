import type { RequestHandler } from './$types';
import { isSupervisorOrAbove } from '$lib/server/auth';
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

	const requestedDept = typeof body.department === 'string' ? body.department.trim() : '';
	if (
		requestedDept &&
		!isSupervisorOrAbove(auth.user) &&
		requestedDept.toLowerCase() !== auth.user.department.trim().toLowerCase()
	) {
		return fail('You can only check leave clashes within your own department', 403);
	}

	const department = isSupervisorOrAbove(auth.user)
		? requestedDept || auth.user.department
		: auth.user.department;

	const res = await checkTeamLeaveClashes(
		department,
		body.startDate || '',
		body.endDate || '',
		body.excludeAppId
	);
	return fromEngineResult(res);
};
