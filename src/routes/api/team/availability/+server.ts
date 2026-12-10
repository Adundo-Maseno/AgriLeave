import type { RequestHandler } from './$types';
import { fromEngineResult, requireUser } from '$lib/server/http';
import { getTeamAvailability } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const yearParam = event.url.searchParams.get('year');
	const monthParam = event.url.searchParams.get('month');
	const department = event.url.searchParams.get('department') || 'all';
	const scopeParam = event.url.searchParams.get('scope');
	const scope = scopeParam === 'hr' || scopeParam === 'supervisor' ? scopeParam : undefined;

	const res = await getTeamAvailability(auth.user, {
		year: yearParam ? Number(yearParam) : undefined,
		month: monthParam ? Number(monthParam) : undefined,
		department,
		scope
	});
	return fromEngineResult(res);
};
