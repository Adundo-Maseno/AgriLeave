import type { RequestHandler } from './$types';
import {
	fail,
	fromEngineResult,
	readJsonBody,
	requireAdminOrHR,
	requireSupervisor
} from '$lib/server/http';
import { adjustCompensationLeave, awardCompensationLeave } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const body = await readJsonBody<{
		email?: string;
		days?: number;
		newBalance?: number;
		reason?: string;
		mode?: 'award' | 'adjust';
		workDate?: string;
		hoursWorked?: number;
		location?: string;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	if (body.mode === 'adjust') {
		const auth = requireAdminOrHR(event);
		if (auth.response) return auth.response;

		const res = await adjustCompensationLeave(auth.user, {
			email: body.email || '',
			newBalance: Number(body.newBalance ?? body.days ?? 0),
			reason: body.reason || 'Manual adjustment'
		});
		return fromEngineResult(res);
	}

	const auth = requireSupervisor(event);
	if (auth.response) return auth.response;

	const res = await awardCompensationLeave(auth.user, {
		email: body.email || '',
		days: Number(body.days || 0),
		reason: body.reason || '',
		workDate: body.workDate,
		hoursWorked: body.hoursWorked,
		location: body.location
	});
	return fromEngineResult(res);
};
