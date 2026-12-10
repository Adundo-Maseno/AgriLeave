import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireSupervisor } from '$lib/server/http';
import { processApplicationDecision } from '$lib/server/leave-engine';

function normalizeDecision(val?: string): 'approve' | 'decline' | null {
	const v = (val || '').trim().toLowerCase();
	if (v === 'approve' || v === 'approved') return 'approve';
	if (v === 'decline' || v === 'declined') return 'decline';
	return null;
}

export const POST: RequestHandler = async (event) => {
	const auth = requireSupervisor(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ decision?: string; comment?: string }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const decision = normalizeDecision(body.decision);
	if (!decision) {
		return fail('Decision must be approve or decline', 400);
	}

	const res = await processApplicationDecision(
		auth.user,
		event.params.id,
		decision,
		body.comment || ''
	);
	return fromEngineResult(res);
};
