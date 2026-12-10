import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireSupervisor } from '$lib/server/http';
import { batchProcessDecisions } from '$lib/server/leave-engine';

function normalizeDecision(val?: string): 'approve' | 'decline' | null {
	const v = (val || '').trim().toLowerCase();
	if (v === 'approve' || v === 'approved') return 'approve';
	if (v === 'decline' || v === 'declined') return 'decline';
	return null;
}

export const POST: RequestHandler = async (event) => {
	const auth = requireSupervisor(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		items?: Array<{ appId: string; decision: string; comment?: string }>;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	if (!Array.isArray(body.items) || body.items.length === 0) {
		return fail('items array is required', 400);
	}

	const normalized: Array<{ appId: string; decision: 'approve' | 'decline'; comment?: string }> = [];
	for (const item of body.items) {
		const decision = normalizeDecision(item.decision);
		if (!item.appId || !decision) {
			return fail('Each item must include appId and decision (approve or decline)', 400);
		}
		normalized.push({ appId: item.appId, decision, comment: item.comment });
	}

	const res = await batchProcessDecisions(auth.user, normalized);
	return fromEngineResult(res);
};
