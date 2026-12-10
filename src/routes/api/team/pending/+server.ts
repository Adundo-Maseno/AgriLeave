import type { RequestHandler } from './$types';
import { fromEngineResult, requireSupervisor } from '$lib/server/http';
import { getPendingApplications } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireSupervisor(event);
	if (auth.response) return auth.response;

	const res = await getPendingApplications(auth.user);
	return fromEngineResult(res);
};
