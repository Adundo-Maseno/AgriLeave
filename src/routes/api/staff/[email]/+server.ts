import { sql } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { normalizeRole } from '$lib/server/auth';
import { db } from '$lib/server/db';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { deactivateStaff, deleteStaff, updateStaff } from '$lib/server/leave-engine';
import { staff } from '$lib/server/schema';

export const PATCH: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<Record<string, unknown>>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const targetEmail = decodeURIComponent(event.params.email);
	const requestedRole = body.role != null ? String(body.role) : undefined;

	if (auth.user.role !== 'admin') {
		if (requestedRole && normalizeRole(requestedRole) === 'admin') {
			return fail('Only Admin can assign the admin role', 403);
		}
		const existing = await db
			.select({ role: staff.role })
			.from(staff)
			.where(sql`LOWER(${staff.email}) = ${targetEmail.trim().toLowerCase()}`)
			.limit(1);
		if (existing[0] && normalizeRole(existing[0].role) === 'admin') {
			return fail('Only Admin can modify an admin account', 403);
		}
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

	const parseOptionalNumber = (val: unknown): number | undefined => {
		if (val === undefined || val === null || val === '') return undefined;
		return Number(val);
	};

	const res = await updateStaff(auth.user, targetEmail, {
		name: body.name != null ? String(body.name) : undefined,
		role: requestedRole,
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
		workingHoursPerDay,
		joinDate:
			body.joinDate !== undefined
				? (body.joinDate as string | null)
				: body.join_date !== undefined
					? (body.join_date as string | null)
					: undefined,
		eligibleForLeave:
			body.eligibleForLeave !== undefined
				? Boolean(body.eligibleForLeave)
				: body.eligible_for_leave !== undefined
					? Boolean(body.eligible_for_leave)
					: undefined,
		active: body.active !== undefined ? Boolean(body.active) : undefined,
		monthlyAccrualRate,
		accruedYearToDate: parseOptionalNumber(body.accruedYearToDate ?? body.accrued_year_to_date),
		usedYearToDate: parseOptionalNumber(body.usedYearToDate ?? body.used_year_to_date),
		bfwDays: parseOptionalNumber(body.bfwDays ?? body.bfw_days),
		bfwExpiryDate:
			body.bfwExpiryDate !== undefined
				? (body.bfwExpiryDate as string | null)
				: body.bfw_expiry_date !== undefined
					? (body.bfw_expiry_date as string | null)
					: undefined,
		sickUsed: parseOptionalNumber(body.sickUsed ?? body.sick_used),
		compBalance: parseOptionalNumber(body.compBalance ?? body.comp_balance),
		annualDeficitAmount: parseOptionalNumber(body.annualDeficitAmount ?? body.annual_deficit_amount),
		balanceAdjustmentReason:
			body.balanceAdjustmentReason != null ? String(body.balanceAdjustmentReason) : undefined
	});
	return fromEngineResult(res);
};

export const DELETE: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const targetEmail = decodeURIComponent(event.params.email);
	const permanent = event.url.searchParams.get('permanent') === 'true';

	if (permanent) {
		if (auth.user.role !== 'admin') {
			return fail('Only System Administrators can permanently delete a staff account', 403);
		}
		const res = await deleteStaff(auth.user, targetEmail);
		return fromEngineResult(res);
	}

	if (auth.user.role !== 'admin') {
		const existing = await db
			.select({ role: staff.role })
			.from(staff)
			.where(sql`LOWER(${staff.email}) = ${targetEmail.trim().toLowerCase()}`)
			.limit(1);
		if (existing[0] && normalizeRole(existing[0].role) === 'admin') {
			return fail('Only Admin can deactivate an admin account', 403);
		}
	}

	const res = await deactivateStaff(auth.user, targetEmail);
	return fromEngineResult(res);
};
