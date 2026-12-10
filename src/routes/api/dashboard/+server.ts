import type { RequestHandler } from './$types';
import { fromEngineResult, requireUser } from '$lib/server/http';
import { getDashboardData } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const res = await getDashboardData(auth.user);
	return fromEngineResult(res);
};
