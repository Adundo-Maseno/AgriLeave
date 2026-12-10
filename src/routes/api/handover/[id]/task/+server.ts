import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import { toggleHandoverTask } from '$lib/server/leave-engine';

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		taskId?: string;
		taskIndex?: number;
		completed?: boolean;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const taskId = body.taskId ?? (body.taskIndex != null ? String(body.taskIndex) : '');
	if (!taskId) return fail('taskId is required', 400);

	const res = await toggleHandoverTask(
		auth.user,
		event.params.id,
		taskId,
		Boolean(body.completed)
	);
	return fromEngineResult(res);
};
