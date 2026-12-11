import { sql } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { normalizeRole } from '$lib/server/auth';
import { db } from '$lib/server/db';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { resetStaffPassword } from '$lib/server/leave-engine';
import { staff } from '$lib/server/schema';

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ temporaryPassword?: unknown }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	if (
		body.temporaryPassword !== undefined &&
		body.temporaryPassword !== null &&
		typeof body.temporaryPassword !== 'string'
	) {
		return fail('temporaryPassword must be a string', 400);
	}

	const targetEmail = decodeURIComponent(event.params.email);

	if (auth.user.role !== 'admin') {
		const existing = await db
			.select({ role: staff.role })
			.from(staff)
			.where(sql`LOWER(${staff.email}) = ${targetEmail.trim().toLowerCase()}`)
			.limit(1);
		if (existing[0] && normalizeRole(existing[0].role) === 'admin') {
			return fail("Only System Administrators can reset another Administrator's password", 403);
		}
	}

	const temporaryPassword =
		typeof body.temporaryPassword === 'string' && body.temporaryPassword.trim().length > 0
			? body.temporaryPassword
			: undefined;

	const res = await resetStaffPassword(auth.user, targetEmail, temporaryPassword);
	return fromEngineResult(res);
};
