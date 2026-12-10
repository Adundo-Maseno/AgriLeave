import type { RequestHandler } from './$types';
import { fromEngineResult, requireAdminOrHR } from '$lib/server/http';
import { getAuditLogs } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const limitParam = event.url.searchParams.get('limit');
	const limit = limitParam ? Number(limitParam) : 100;

	const res = await getAuditLogs(limit);
	return fromEngineResult(res);
};
