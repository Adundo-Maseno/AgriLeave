import type { RequestHandler } from './$types';
import { ok, requireUser } from '$lib/server/http';
import { getBootstrapData } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const data = await getBootstrapData(auth.user);
	return ok(data);
};
