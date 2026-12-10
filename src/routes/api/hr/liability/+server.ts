import type { RequestHandler } from './$types';
import { fromEngineResult, requireAdminOrHR } from '$lib/server/http';
import { getLeaveLiabilityReport } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const dailyRateParam = event.url.searchParams.get('defaultDailySalary');
	const currency = event.url.searchParams.get('currency') || 'KES';
	const defaultDailySalary = dailyRateParam ? Number(dailyRateParam) : 0;

	const res = await getLeaveLiabilityReport(auth.user, defaultDailySalary, currency);
	return fromEngineResult(res);
};
