import type { RequestHandler } from './$types';
import {
	fail,
	fromEngineResult,
	readJsonBody,
	requireAdminOrHR,
	requireUser
} from '$lib/server/http';
import {
	addGazettedHoliday,
	deleteGazettedHoliday,
	getGazettedHolidays
} from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const res = await getGazettedHolidays();
	return fromEngineResult(res);
};

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		name?: string;
		date?: string;
		holidayDate?: string;
		description?: string;
		isRecurring?: boolean;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await addGazettedHoliday(auth.user, {
		name: body.name || '',
		date: body.date || body.holidayDate || '',
		description: body.description,
		isRecurring: Boolean(body.isRecurring)
	});
	return fromEngineResult(res, 201);
};

export const DELETE: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ holidayId?: string; id?: string }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const holidayId =
		body.holidayId || body.id || event.url.searchParams.get('id') || '';
	if (!holidayId) return fail('holidayId is required', 400);

	const res = await deleteGazettedHoliday(auth.user, holidayId);
	return fromEngineResult(res);
};
