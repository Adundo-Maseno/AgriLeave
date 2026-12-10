import type { RequestHandler } from './$types';
import { deleteSession } from '$lib/server/auth';
import { ok } from '$lib/server/http';

export const POST: RequestHandler = async ({ cookies }) => {
	await deleteSession(cookies);
	return ok({ ok: true });
};
