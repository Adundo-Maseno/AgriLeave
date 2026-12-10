import type { RequestHandler } from './$types';
import { fail, fromEngineResult, requireAdminOrHR } from '$lib/server/http';
import { getAuditLogs } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const limitParam = event.url.searchParams.get('limit');
	let limit = 100;
	if (limitParam !== null && limitParam !== '') {
		const parsed = Number(limitParam);
		if (!Number.isFinite(parsed) || parsed < 1) {
			return fail('limit must be a positive number', 400);
		}
		limit = Math.min(Math.floor(parsed), 500);
	}

	const res = await getAuditLogs(limit);
	return fromEngineResult(res);
};
