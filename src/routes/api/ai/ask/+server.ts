import type { RequestHandler } from './$types';
import { askLeaveAssistant, type ChatTurn } from '$lib/server/ai-assistant';
import { fail, ok, readJsonBody, requireUser } from '$lib/server/http';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{ question?: string; history?: ChatTurn[] }>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const question = typeof body.question === 'string' ? body.question : '';
	if (question.trim().length > 2000) {
		return fail('Question must be 2000 characters or fewer', 400);
	}

	const history = Array.isArray(body.history) ? body.history.slice(-12) : [];

	const res = await askLeaveAssistant(auth.user, question, history);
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
