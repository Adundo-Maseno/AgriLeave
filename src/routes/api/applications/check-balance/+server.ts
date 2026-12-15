import type { RequestHandler } from './$types';
import { fail, ok, readJsonBody, requireUser } from '$lib/server/http';
import {
	checkLeaveBalance,
	computeBusinessDays,
	getGazettedHolidays,
	usesCalendarDays
} from '$lib/server/leave-engine';

interface CheckBalanceBody {
	[key: string]: unknown;
	email?: string;
	leaveType?: string;
	leaveMode?: 'Daily' | 'Hourly';
	isHourly?: boolean;
	startDate?: string;
	endDate?: string;
	hours?: number | null;
	duration?: number;
	priorDuration?: number;
}

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const body = await readJsonBody<CheckBalanceBody>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const leaveType = (body.leaveType || 'Annual Leave').trim();
	const isHourly = Boolean(body.isHourly || body.leaveMode === 'Hourly');
	const targetEmail = auth.user.email;

	let duration = Number(body.duration || 0);
	let businessDays = 0;
	let calendarDays = 0;
	let holidaysExcluded: string[] = [];

	if (isHourly) {
		duration = Number(body.hours ?? body.duration ?? 0);
		const whpd = Number(auth.user.workingHoursPerDay || 8);
		businessDays = Number.isFinite(duration) && duration > 0 ? Math.round((duration / whpd) * 1000) / 1000 : 0;
		calendarDays = Number.isFinite(duration) && duration > 0 ? 1 : 0;
	} else if (!duration && body.startDate) {
		const holRes = await getGazettedHolidays();
		const customMap = new Map<string, string>();
		const holList = (holRes.data as Array<{ date: string; name: string; isCustom?: boolean }>) || [];
		for (const h of holList) {
			if (h.isCustom) customMap.set(h.date, h.name);
		}
		const calc = computeBusinessDays(body.startDate, body.endDate || body.startDate, customMap);
		const isCalendarLeave = usesCalendarDays(leaveType);
		businessDays = isCalendarLeave ? calc.calendarDays : calc.businessDays;
		calendarDays = calc.calendarDays;
		holidaysExcluded = isCalendarLeave ? [] : calc.holidaysExcluded;
		duration = businessDays;
	} else if (duration > 0) {
		businessDays = duration;
	}

	const priorDuration =
		body.priorDuration !== undefined && body.priorDuration !== null
			? Number(body.priorDuration)
			: NaN;

	if (Number.isFinite(priorDuration) && priorDuration > 0) {
		const delta = Math.round((businessDays - priorDuration) * 1000) / 1000;
		const restoreDays = delta < 0 ? Math.abs(delta) : 0;

		if (delta > 0) {
			const res = await checkLeaveBalance(
				targetEmail,
				leaveType,
				delta,
				false,
				undefined,
				body.startDate
			);
			if (!res.success) {
				return fail(res.error || 'Balance check failed', 400);
			}

			return ok({
				...(res.data as Record<string, unknown>),
				businessDays,
				calendarDays,
				holidaysExcluded,
				delta,
				restoreDays
			});
		}

		return ok({
			hasSufficientBalance: true,
			deductions: { annual: 0, broughtForward: 0, sick: 0, compensation: 0 },
			willBorrow: 0,
			projectedDeficit: 0,
			warning: null,
			businessDays,
			calendarDays,
			holidaysExcluded,
			delta,
			restoreDays
		});
	}

	const res = await checkLeaveBalance(
		targetEmail,
		leaveType,
		duration,
		isHourly,
		undefined,
		body.startDate
	);
	if (!res.success) {
		return fail(res.error || 'Balance check failed', 400);
	}

	return ok({
		...(res.data as Record<string, unknown>),
		businessDays,
		calendarDays,
		holidaysExcluded
	});
};
