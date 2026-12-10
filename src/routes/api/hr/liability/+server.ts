import type { RequestHandler } from './$types';
import { fail, fromEngineResult, requireAdminOrHR } from '$lib/server/http';
import { getLeaveLiabilityReport } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const dailyRateParam = event.url.searchParams.get('defaultDailySalary');
	const currency = event.url.searchParams.get('currency') || 'KES';
	let defaultDailySalary = 0;
	if (dailyRateParam !== null && dailyRateParam !== '') {
		const parsed = Number(dailyRateParam);
		if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
			return fail('defaultDailySalary must be a finite non-negative number', 400);
		}
		defaultDailySalary = parsed;
	}

	const res = await getLeaveLiabilityReport(auth.user, defaultDailySalary, currency);
	return fromEngineResult(res);
};
