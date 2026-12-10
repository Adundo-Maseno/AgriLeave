import type { RequestHandler } from './$types';
import { askLeaveAssistant, type ChatTurn } from '$lib/server/ai-assistant';
import { fail, ok, readJsonBody, requireUser } from '$lib/server/http';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ question?: string; history?: ChatTurn[] }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await askLeaveAssistant(auth.user, body.question || '', body.history || []);
	if (!res.success || !res.data) {
		return fail(res.error || 'AI assistant request failed', 400);
	}

	return ok({
		reply: res.data.answer,
		modelUsed: res.data.model,
		answer: res.data.answer,
		model: res.data.model
	});
};
