import type { RequestHandler } from './$types';
import {
	fail,
	fromEngineResult,
	readJsonBody,
	requireAdminOrHR,
	requireUser
} from '$lib/server/http';
import {
	deleteBlackoutPeriod,
	getBlackoutPeriods,
	saveBlackoutPeriod
} from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const res = await getBlackoutPeriods();
	return fromEngineResult(res);
};

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<Record<string, unknown>>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await saveBlackoutPeriod(auth.user, {
		id: (body.id ?? body.period_id) as string | undefined,
		name: String(body.name || ''),
		department: body.department ? String(body.department) : undefined,
		startDate: String(body.startDate ?? body.start_date ?? ''),
		endDate: String(body.endDate ?? body.end_date ?? ''),
		severity: body.severity === 'strict' ? 'strict' : 'warning',
		reason: body.reason ? String(body.reason) : undefined,
		minimumStaffing:
			body.minimumStaffing != null
				? Number(body.minimumStaffing)
				: body.minimum_staffing != null
					? Number(body.minimum_staffing)
					: undefined
	});
	return fromEngineResult(res);
};

export const DELETE: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ periodId?: string; id?: string }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const periodId = body.periodId || body.id || event.url.searchParams.get('id') || '';
	if (!periodId) return fail('periodId is required', 400);

	const res = await deleteBlackoutPeriod(auth.user, periodId);
	return fromEngineResult(res);
};
