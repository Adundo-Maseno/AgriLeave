import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireUser } from '$lib/server/http';
import { getCompensationClaims, submitCompensationClaim } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const scopeParam = event.url.searchParams.get('scope');
	const scope: 'mine' | 'pending' | 'all' =
		scopeParam === 'pending' || scopeParam === 'all' ? scopeParam : 'mine';

	const res = await getCompensationClaims(auth.user, scope);
	return fromEngineResult(res);
};

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<{
		dateWorked?: string;
		hoursWorked?: number;
		reason?: string;
		location?: string;
	}>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await submitCompensationClaim(auth.user, {
		dateWorked: body.dateWorked || '',
		hoursWorked: Number(body.hoursWorked || 0),
		reason: body.reason || '',
		location: body.location
	});
	return fromEngineResult(res, 201);
};
