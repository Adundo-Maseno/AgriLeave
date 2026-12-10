import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireSupervisor } from '$lib/server/http';
import { getActingSupervisorStatus, setActingSupervisor } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireSupervisor(event);
	if (auth.response) return auth.response;

	const res = await getActingSupervisorStatus(auth.user);
	return fromEngineResult(res);
};

export const POST: RequestHandler = async (event) => {
	const auth = requireSupervisor(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		active?: boolean;
		actingEmail?: string | null;
		startDate?: string | null;
		endDate?: string | null;
		notes?: string | null;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await setActingSupervisor(auth.user, {
		active: Boolean(body.active),
		actingEmail: body.actingEmail || undefined,
		startDate: body.startDate || undefined,
		endDate: body.endDate || undefined,
		notes: body.notes || undefined
	});
	return fromEngineResult(res);
};
