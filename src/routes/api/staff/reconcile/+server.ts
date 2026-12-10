import type { RequestHandler } from './$types';
import { fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { reconcileStaffBalances } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ targetEmail?: string }>(event.request).catch(() => null);
	const targetEmail = body?.targetEmail?.trim() || undefined;

	const res = await reconcileStaffBalances(auth.user, targetEmail);
	return fromEngineResult(res);
};
