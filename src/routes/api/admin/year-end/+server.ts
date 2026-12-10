import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { processYearEndRollover } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ targetYear?: number }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const targetYear = Number(body.targetYear || new Date().getFullYear());
	if (!Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2100) {
		return fail('Valid targetYear is required', 400);
	}

	const res = await processYearEndRollover(auth.user.email, targetYear);
	return fromEngineResult(res);
};
