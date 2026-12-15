import { building } from '$app/environment';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { pruneExpiredSessions } from './auth';
import { annualResetLogs, systemConfig } from './schema';
import {
	formatLocalDate,
	getSystemConfig,
	parseLocalDate,
	processMonthlyAccrual,
	processYearEndRollover,
	triggerDailyHeartbeat
} from './leave-engine';

const LAST_RUN_CONFIG_KEY = 'last_daily_automation_date';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // Check every 6 hours; executes at most once per calendar day for heartbeat
const STARTUP_DELAY_MS = 15_000;

export interface DailyAutomationResult {
	skipped: boolean;
	date: string;
	yearEndRollover: { ran: boolean; message?: string; processedCount?: number };
	monthlyAccrual: { ran: boolean; message?: string; processedCount?: number };
	dailyHeartbeat: { ran: boolean; message?: string; expiredBfwUpdated?: number; awayTodayCount?: number };
	prunedSessions?: number;
}

let activeRunPromise: Promise<DailyAutomationResult> | null = null;

declare global {
	var __agrileaveSchedulerStarted: boolean | undefined;
}

/**
 * Executes daily leave automation (Year-End Rollover on Jan 1+, Monthly Accrual, Easter BFW Expiry).
 * Idempotent and guarded to run at most once per calendar day unless `force` is true.
 */
export async function runDailyAutomation(options?: {
	force?: boolean;
	actorEmail?: string;
	now?: Date;
}): Promise<DailyAutomationResult> {
	if (activeRunPromise) return activeRunPromise;

	const exec = async (): Promise<DailyAutomationResult> => {
		const actorEmail = options?.actorEmail || 'system-scheduler';
		const today = parseLocalDate(options?.now ?? new Date())!;
		const todayStr = formatLocalDate(today);
		const cfgRes = await getSystemConfig();
		const cfg = (cfgRes.data as Record<string, string> | undefined) ?? {};
		const heartbeatAlreadyRanToday = !options?.force && cfg[LAST_RUN_CONFIG_KEY] === todayStr;

		const result: DailyAutomationResult = {
			skipped: false,
			date: todayStr,
			yearEndRollover: { ran: false },
			monthlyAccrual: { ran: false },
			dailyHeartbeat: { ran: false }
		};

		// 1. Automatic Year-End Rollover (runs in January of targetYear if sourceYear has not rolled over yet)
		if (today.getMonth() === 0 && cfg.auto_year_end_rollover !== 'false') {
			const targetYear = today.getFullYear();
			const sourceYear = targetYear - 1;
			const existing = await db
				.select({ id: annualResetLogs.id })
				.from(annualResetLogs)
				.where(eq(annualResetLogs.sourceYear, sourceYear))
				.limit(1);

			if (existing.length === 0) {
				const rolloverRes = await processYearEndRollover(actorEmail, targetYear);
				result.yearEndRollover = {
					ran: rolloverRes.success,
					message: rolloverRes.message || rolloverRes.error,
					processedCount: (rolloverRes.data as { processedCount?: number } | undefined)?.processedCount
				};
			}
		}

		// 2. Automatic Monthly Accrual (always check for due/unaccrued staff; idempotent and quiet when 0 due)
		if (cfg.auto_monthly_accrual !== 'false') {
			const accrualRes = await processMonthlyAccrual(actorEmail, today);
			result.monthlyAccrual = {
				ran: accrualRes.success,
				message: accrualRes.message || accrualRes.error,
				processedCount: (accrualRes.data as { processedCount?: number } | undefined)?.processedCount
			};
		}

		// 3. Automatic Daily Heartbeat (expires Easter Brought-Forward balances & logs today's absence digest once/day)
		let heartbeatSucceeded = false;
		if (!heartbeatAlreadyRanToday && cfg.auto_easter_expiry !== 'false') {
			const hbRes = await triggerDailyHeartbeat(actorEmail);
			const hbData = hbRes.data as { expiredBfwUpdated?: number; awayTodayCount?: number } | undefined;
			heartbeatSucceeded = Boolean(hbRes.success);
			result.dailyHeartbeat = {
				ran: hbRes.success,
				message: hbRes.message || hbRes.error,
				expiredBfwUpdated: hbData?.expiredBfwUpdated,
				awayTodayCount: hbData?.awayTodayCount
			};
		}

		// Record successful completion date when heartbeat succeeded
		if (!heartbeatAlreadyRanToday && heartbeatSucceeded) {
			await db
				.insert(systemConfig)
				.values({
					configKey: LAST_RUN_CONFIG_KEY,
					configValue: todayStr,
					updatedBy: actorEmail
				})
				.onDuplicateKeyUpdate({
					set: { configValue: todayStr, updatedBy: actorEmail }
				});
		}

		// 4. Prune expired sessions (best-effort; never breaks daily leave automation)
		try {
			result.prunedSessions = await pruneExpiredSessions();
		} catch (err) {
			console.error('[scheduler] pruneExpiredSessions failed:', err);
		}

		return result;
	};

	activeRunPromise = exec().finally(() => {
		activeRunPromise = null;
	});
	return activeRunPromise;
}

/**
 * Starts the in-process background scheduler once per server process.
 * Skipped during `vite build`, `svelte-check`, and unit tests.
 */
export function startAutomationScheduler(): void {
	if (building || process.env.NODE_ENV === 'test') return;
	if (globalThis.__agrileaveSchedulerStarted) return;
	globalThis.__agrileaveSchedulerStarted = true;

	const runSafe = async () => {
		try {
			const res = await runDailyAutomation({ actorEmail: 'system-scheduler' });
			const didWork =
				res.yearEndRollover.ran ||
				(res.monthlyAccrual.processedCount ?? 0) > 0 ||
				res.dailyHeartbeat.ran ||
				(res.prunedSessions ?? 0) > 0;
			if (!res.skipped && didWork) {
				console.info(
					`[scheduler] Daily automation completed for ${res.date}: rollover=${res.yearEndRollover.ran}, accrual=${res.monthlyAccrual.processedCount ?? 0}, easterExpired=${res.dailyHeartbeat.expiredBfwUpdated ?? 0}`
				);
			}
		} catch (err) {
			console.error('[scheduler] Daily automation failed:', err);
		}
	};

	const startupTimer = setTimeout(runSafe, STARTUP_DELAY_MS);
	startupTimer.unref?.();

	const intervalTimer = setInterval(runSafe, CHECK_INTERVAL_MS);
	intervalTimer.unref?.();
}
