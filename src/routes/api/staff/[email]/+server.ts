import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { deactivateStaff, updateStaff } from '$lib/server/leave-engine';

export const PATCH: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<Record<string, unknown>>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const targetEmail = decodeURIComponent(event.params.email);
	const res = await updateStaff(auth.user, targetEmail, {
		name: body.name != null ? String(body.name) : undefined,
		role: body.role != null ? String(body.role) : undefined,
		department: body.department != null ? String(body.department) : undefined,
		supervisorEmail:
			body.supervisorEmail !== undefined
				? (body.supervisorEmail as string | null)
				: body.supervisor_email !== undefined
					? (body.supervisor_email as string | null)
					: undefined,
		supervisorName:
			body.supervisorName !== undefined
				? (body.supervisorName as string | null)
				: body.supervisor_name !== undefined
					? (body.supervisor_name as string | null)
					: undefined,
		workingHoursPerDay:
			body.workingHoursPerDay != null
				? Number(body.workingHoursPerDay)
				: body.working_hours_per_day != null
					? Number(body.working_hours_per_day)
					: undefined,
		eligibleForLeave:
			body.eligibleForLeave !== undefined
				? Boolean(body.eligibleForLeave)
				: body.eligible_for_leave !== undefined
					? Boolean(body.eligible_for_leave)
					: undefined,
		active: body.active !== undefined ? Boolean(body.active) : undefined,
		monthlyAccrualRate:
			body.monthlyAccrualRate != null
				? Number(body.monthlyAccrualRate)
				: body.monthly_accrual_rate != null
					? Number(body.monthly_accrual_rate)
					: undefined
	});
	return fromEngineResult(res);
};

export const DELETE: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const targetEmail = decodeURIComponent(event.params.email);
	const res = await deactivateStaff(auth.user, targetEmail);
	return fromEngineResult(res);
};
