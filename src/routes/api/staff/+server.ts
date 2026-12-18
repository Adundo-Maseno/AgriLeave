import type { RequestHandler } from './$types';
import { normalizeRole } from '$lib/server/auth';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { createStaff, getAllStaff } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const includeInactiveParam = event.url.searchParams.get('includeInactive');
	const includeInactive = includeInactiveParam === 'true' || includeInactiveParam === '1';
	const res = await getAllStaff(includeInactive);
	return fromEngineResult(res);
};

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<Record<string, unknown>>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const requestedRole = body.role ? String(body.role) : undefined;
	if (requestedRole && normalizeRole(requestedRole) === 'admin' && auth.user.role !== 'admin') {
		return fail('Only Admin can create admin accounts', 403);
	}

	const workingHoursPerDay =
		body.workingHoursPerDay != null
			? Number(body.workingHoursPerDay)
			: body.working_hours_per_day != null
				? Number(body.working_hours_per_day)
				: undefined;
	if (
		workingHoursPerDay !== undefined &&
		(!Number.isFinite(workingHoursPerDay) || workingHoursPerDay <= 0)
	) {
		return fail('workingHoursPerDay must be a finite number greater than 0', 400);
	}

	const monthlyAccrualRate =
		body.monthlyAccrualRate != null
			? Number(body.monthlyAccrualRate)
			: body.monthly_accrual_rate != null
				? Number(body.monthly_accrual_rate)
				: undefined;
	if (
		monthlyAccrualRate !== undefined &&
		(!Number.isFinite(monthlyAccrualRate) || monthlyAccrualRate <= 0)
	) {
		return fail('monthlyAccrualRate must be a finite number greater than 0', 400);
	}

	const res = await createStaff(auth.user, {
		email: String(body.email || ''),
		name: String(body.name || ''),
		role: requestedRole,
		department: body.department ? String(body.department) : undefined,
		supervisorEmail: (body.supervisorEmail ?? body.supervisor_email) as string | undefined,
		supervisorName: (body.supervisorName ?? body.supervisor_name) as string | undefined,
		workingHoursPerDay,
		joinDate: (body.joinDate ?? body.join_date) as string | undefined,
		eligibleForLeave:
			body.eligibleForLeave !== undefined
				? Boolean(body.eligibleForLeave)
				: body.eligible_for_leave !== undefined
					? Boolean(body.eligible_for_leave)
					: undefined,
		monthlyAccrualRate,
		initialPassword: (body.initialPassword ?? body.password) as string | undefined
	});
	return fromEngineResult(res, 201);
};
