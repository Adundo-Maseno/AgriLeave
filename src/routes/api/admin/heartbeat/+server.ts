import type { RequestHandler } from './$types';
import { fromEngineResult, requireAdminOrHR } from '$lib/server/http';
import { triggerDailyHeartbeat } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const res = await triggerDailyHeartbeat(auth.user.email);
	return fromEngineResult(res);
};
