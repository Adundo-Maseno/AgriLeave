import { sql } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { isAdminOrHR } from '$lib/server/auth';
import { db } from '$lib/server/db';
import {
	fail,
	fromEngineResult,
	readJsonBody,
	requireAdminOrHR,
	requireSupervisor
} from '$lib/server/http';
import { adjustCompensationLeave, awardCompensationLeave } from '$lib/server/leave-engine';
import { staff } from '$lib/server/schema';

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

		const newBalance = Number(body.newBalance ?? body.days ?? 0);
		if (!Number.isFinite(newBalance) || newBalance < 0) {
			return fail('newBalance must be a finite non-negative number', 400);
		}

		const res = await adjustCompensationLeave(auth.user, {
			email: body.email || '',
			newBalance,
			reason: body.reason || 'Manual adjustment'
		});
		return fromEngineResult(res);
	}

	const auth = requireSupervisor(event);
	if (auth.response) return auth.response;

	const targetEmail = String(body.email || '').trim().toLowerCase();
	if (!targetEmail) {
		return fail('Staff email is required', 400);
	}

	const days = Number(body.days);
	if (!Number.isFinite(days) || days <= 0 || days > 30) {
		return fail('days must be a finite number greater than 0 and at most 30', 400);
	}

	let hoursWorked: number | undefined;
	if (body.hoursWorked !== undefined && body.hoursWorked !== null) {
		hoursWorked = Number(body.hoursWorked);
		if (!Number.isFinite(hoursWorked) || hoursWorked <= 0 || hoursWorked > 240) {
			return fail('hoursWorked must be a finite number greater than 0 and at most 240', 400);
		}
	}

	if (!isAdminOrHR(auth.user)) {
		const targetRows = await db
			.select({
				department: staff.department,
				supervisorEmail: staff.supervisorEmail
			})
			.from(staff)
			.where(sql`LOWER(${staff.email}) = ${targetEmail}`)
			.limit(1);

		const target = targetRows[0];
		if (!target) {
			return fail('Target staff member not found', 404);
		}

		const sameDepartment =
			target.department.trim().toLowerCase() === auth.user.department.trim().toLowerCase();
		const isDirectReport =
			(target.supervisorEmail || '').trim().toLowerCase() ===
			auth.user.email.trim().toLowerCase();

		if (!sameDepartment && !isDirectReport) {
			return fail(
				'Supervisors can only award compensation leave to staff in their department or direct reports',
				403
			);
		}
	}

	const res = await awardCompensationLeave(auth.user, {
		email: body.email || '',
		days,
		reason: body.reason || '',
		workDate: body.workDate,
		hoursWorked,
		location: body.location
	});
	return fromEngineResult(res);
};
