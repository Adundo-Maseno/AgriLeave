import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import { respondToHandover } from '$lib/server/leave-engine';

function normalizeHandoverDecision(val?: string): 'accept' | 'decline' | null {
	const v = (val || '').trim().toLowerCase();
	if (v === 'accept' || v === 'accepted') return 'accept';
	if (v === 'decline' || v === 'declined') return 'decline';
	return null;
}

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		decision?: string;
		status?: string;
		notes?: string;
		comment?: string;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const decision = normalizeHandoverDecision(body.decision || body.status);
	if (!decision) {
		return fail('Decision must be accept or decline', 400);
	}

	const res = await respondToHandover(
		auth.user,
		event.params.id,
		decision,
		body.notes ?? body.comment ?? ''
	);
	return fromEngineResult(res);
};
