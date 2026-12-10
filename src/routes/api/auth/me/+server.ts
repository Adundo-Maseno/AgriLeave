import type { RequestHandler } from './$types';
import { ok, requireUser } from '$lib/server/http';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	return ok({ user: auth.user });
};
