import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { getSystemConfig, saveSystemConfig } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const res = await getSystemConfig();
	return fromEngineResult(res);
};

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<Record<string, unknown>>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const rawUpdates =
		body.config && typeof body.config === 'object' && !Array.isArray(body.config)
			? (body.config as Record<string, string | number | boolean>)
			: (body as Record<string, string | number | boolean>);

	const res = await saveSystemConfig(auth.user, rawUpdates);
	return fromEngineResult(res);
};
