import type { RequestHandler } from './$types';
import { isAdminOrHR } from '$lib/server/auth';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import {
	getAllApplications,
	getMyApplications,
	submitLeaveApplication,
	type SubmitLeavePayload
} from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const url = event.url;
	const scope = url.searchParams.get('scope') || 'mine';
	const status = url.searchParams.get('status') || undefined;
	const leaveType = url.searchParams.get('leaveType') || undefined;
	const department = url.searchParams.get('department') || undefined;
	const email = url.searchParams.get('email') || undefined;
	const limitParam = url.searchParams.get('limit');
	let limit: number | undefined;
	if (limitParam !== null && limitParam !== '') {
		const parsed = Number(limitParam);
		if (!Number.isFinite(parsed) || parsed < 1) {
			return fail('limit must be a positive number', 400);
		}
		limit = Math.min(Math.floor(parsed), 500);
	}

	if (scope === 'all') {
		if (!isAdminOrHR(auth.user)) {
			return fail('HR or Admin access required to view all applications', 403);
		}
		const res = await getAllApplications({ status, department, email, limit });
		return fromEngineResult(res);
	}

	const res = await getMyApplications(auth.user, { status, leaveType });
	return fromEngineResult(res);
};

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<Partial<SubmitLeavePayload>>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await submitLeaveApplication(auth.user, body as SubmitLeavePayload);
	return fromEngineResult(res, 201);
};
