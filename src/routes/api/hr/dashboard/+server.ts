import type { RequestHandler } from './$types';
import { fromEngineResult, requireAdminOrHR } from '$lib/server/http';
import { getHRDashboard } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const res = await getHRDashboard(auth.user);
	return fromEngineResult(res);
};
