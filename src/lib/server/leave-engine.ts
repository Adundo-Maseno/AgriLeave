import crypto from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db, withDbTransaction, type DbTransaction } from '$lib/server/db';
import {
	annualResetLogs,
	auditLogs,
	blackoutPeriods,
	compensationAwards,
	compensationClaims,
	gazettedHolidays,
	leaveApplications,
	sessions,
	staff as staffTable,
	systemConfig,
	type BlackoutPeriodSelect,
	type CompensationClaimSelect,
	type GazettedHolidaySelect,
	type LeaveApplicationSelect,
	type StaffSelect
} from '$lib/server/schema';
import {
	hashPassword,
	isAdminOrHR,
	isSuperAdminEmail,
	isSupervisorOrAbove,
	normalizeRole,
	verifyPassword,
	type SessionUser
} from '$lib/server/auth';
import {
	configureVacationResponder,
	disableVacationResponder,
	notifyApplicationApproved,
	notifyApplicationDeclined,
	notifyApplicationSubmitted,
	notifyHandoverNominated,
	notifyHandoverResponded,
	notifyHRDecision,
	notifyHREndorsementRequired,
	removeLeaveFromCalendar,
	syncLeaveToCalendar,
	type LeaveNotificationApplication
} from '$lib/server/integrations';

// =============================================
// CONSTANTS & TYPES
// =============================================

export const LEAVE_TYPES = {
	ANNUAL: 'Annual Leave',
	SICK: 'Sick Leave',
	COMPENSATION: 'Compensation Leave',
	MATERNITY: 'Maternity Leave',
	PATERNITY: 'Paternity Leave',
	COMPASSIONATE: 'Compassionate Leave',
	STUDY: 'Study Leave',
	UNPAID: 'Unpaid Leave'
} as const;

export const LEAVE_STATUS = {
	PENDING: 'Pending',
	APPROVED: 'Approved',
	DECLINED: 'Declined',
	CANCELLED: 'Cancelled'
} as const;

export const LEAVE_POLICY = {
	ANNUAL_ALLOCATION: 21,
	MONTHLY_ACCRUAL_RATE: 1.75,
	SICK_LEAVE: 7,
	MAX_CARRY_FORWARD: 21,
	WORKING_HOURS_PER_DAY: 8,
	MIN_LEAVE_DURATION: 0.5,
	MIN_LEAVE_HOURS: 1,
	MAX_LEAVE_HOURS: 8
} as const;

export function usesCalendarDays(leaveType: string): boolean {
	return leaveType === LEAVE_TYPES.MATERNITY || leaveType === LEAVE_TYPES.PATERNITY;
}

export function allowsBackdating(leaveType: string, user?: SessionUser | null): boolean {
	if (leaveType === LEAVE_TYPES.SICK || leaveType === LEAVE_TYPES.COMPASSIONATE) return true;
	return Boolean(user && isAdminOrHR(user));
}

export interface EngineResult<T = unknown> {
	success: boolean;
	data?: T;
	error?: string;
	message?: string;
}

export type StaffRow = StaffSelect;
export type LeaveApplicationRow = LeaveApplicationSelect;
export type HolidayRow = GazettedHolidaySelect;
export type BlackoutRow = BlackoutPeriodSelect;
export type CompensationClaimRow = CompensationClaimSelect;

type DbExecutor = typeof db | DbTransaction;

// =============================================
// DATE, HOLIDAY & JSON HELPERS
// =============================================

function parseJson<T>(val: unknown, fallback: T): T {
	if (val == null) return fallback;
	if (typeof val === 'string') {
		try {
			return JSON.parse(val) as T;
		} catch {
			return fallback;
		}
	}
	return val as T;
}

function round3(n: number): number {
	return Math.round(n * 1000) / 1000;
}

function round2(n: number): number {
	return Math.round(n * 100) / 100;
}

export function parseLocalDate(dateInput: unknown): Date | null {
	if (!dateInput) return null;
	if (dateInput instanceof Date) {
		if (isNaN(dateInput.getTime())) return null;
		return new Date(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate());
	}
	const str = String(dateInput).trim();
	const datePart = str.includes('T') ? str.split('T')[0] : str;
	const parts = datePart.split(/[-/]/);
	if (parts.length === 3 && parts[0].length === 4) {
		const y = Number(parts[0]);
		const m = Number(parts[1]) - 1;
		const d = Number(parts[2]);
		const dt = new Date(y, m, d);
		if (dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d) {
			return dt;
		}
		return null;
	}
	const parsed = new Date(str);
	if (isNaN(parsed.getTime())) return null;
	return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

export function formatLocalDate(dateInput: Date | string | null | undefined): string {
	const d = parseLocalDate(dateInput);
	if (!d) return '';
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

export function calculateEasterDate(year: number): Date {
	const a = year % 19;
	const b = Math.floor(year / 100);
	const c = year % 100;
	const d = Math.floor(b / 4);
	const e = b % 4;
	const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - d - g + 15) % 30;
	const i = Math.floor(c / 4);
	const k = c % 4;
	const l = (32 + 2 * e + 2 * i - h - k) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31);
	const day = ((h + l - 7 * m + 114) % 31) + 1;
	return new Date(year, month - 1, day);
}

function getKenyaFixedHolidayDetails(
	d: Date,
	customHolidayMap: Map<string, string>
): { name: string; isCustom?: boolean } | null {
	const year = d.getFullYear();
	const month = d.getMonth();
	const dateNum = d.getDate();

	const easter = calculateEasterDate(year);
	const goodFriday = new Date(year, easter.getMonth(), easter.getDate() - 2);
	const easterMonday = new Date(year, easter.getMonth(), easter.getDate() + 1);

	if (month === goodFriday.getMonth() && dateNum === goodFriday.getDate()) {
		return { name: 'Good Friday' };
	}
	if (month === easterMonday.getMonth() && dateNum === easterMonday.getDate()) {
		return { name: 'Easter Monday' };
	}

	const fixedHolidays = [
		{ month: 0, day: 1, name: "New Year's Day" },
		{ month: 4, day: 1, name: 'Labour Day' },
		{ month: 5, day: 1, name: 'Madaraka Day' },
		{ month: 9, day: 10, name: 'Utamaduni / Mazingira Day' },
		{ month: 9, day: 20, name: 'Mashujaa Day' },
		{ month: 11, day: 12, name: 'Jamhuri Day' },
		{ month: 11, day: 25, name: 'Christmas Day' },
		{ month: 11, day: 26, name: 'Boxing Day' }
	];

	for (const h of fixedHolidays) {
		if (month === h.month && dateNum === h.day) {
			return { name: h.name };
		}
		const hDate = new Date(year, h.month, h.day);
		if (hDate.getDay() === 0) {
			const carryDays = h.month === 11 && h.day === 25 ? 2 : 1;
			const obsDate = new Date(year, h.month, h.day + carryDays);
			if (month === obsDate.getMonth() && dateNum === obsDate.getDate()) {
				return { name: `${h.name} (Observed)` };
			}
		}
	}

	const iso = formatLocalDate(d);
	const customName = customHolidayMap.get(iso);
	if (customName) {
		return { name: customName, isCustom: true };
	}
	return null;
}

async function loadCustomHolidayMap(executor: DbExecutor = db): Promise<Map<string, string>> {
	const rows = await executor
		.select({ holidayDate: gazettedHolidays.holidayDate, name: gazettedHolidays.name })
		.from(gazettedHolidays);
	const map = new Map<string, string>();
	for (const r of rows) {
		map.set(formatLocalDate(r.holidayDate), r.name);
	}
	return map;
}

export function computeBusinessDays(
	startDate: string | Date,
	endDate: string | Date,
	customHolidayMap: Map<string, string>
): { businessDays: number; calendarDays: number; holidaysExcluded: string[] } {
	const start = parseLocalDate(startDate);
	const end = parseLocalDate(endDate);
	if (!start || !end || start > end) {
		return { businessDays: 0, calendarDays: 0, holidaysExcluded: [] };
	}

	let businessDays = 0;
	let calendarDays = 0;
	const holidaysExcluded: string[] = [];
	const cur = new Date(start.getTime());

	while (cur <= end) {
		calendarDays++;
		const dow = cur.getDay();
		const hol = getKenyaFixedHolidayDetails(cur, customHolidayMap);
		if (hol && dow !== 0 && dow !== 6) {
			holidaysExcluded.push(hol.name);
		}
		if (dow !== 0 && dow !== 6 && !hol) {
			businessDays++;
		}
		cur.setDate(cur.getDate() + 1);
	}

	return { businessDays, calendarDays, holidaysExcluded };
}

function getEasterExpiryDateForStaff(staff: StaffRow): Date {
	if (staff.bfwExpiryDate) {
		const parsed = parseLocalDate(staff.bfwExpiryDate);
		if (parsed) return parsed;
	}
	if (staff.bfwYearEarned) {
		return calculateEasterDate(Number(staff.bfwYearEarned) + 1);
	}
	if (staff.bfwYearExpires) {
		return calculateEasterDate(Number(staff.bfwYearExpires));
	}
	return calculateEasterDate(new Date().getFullYear());
}

function calculateNetAnnualPosition(staff: StaffRow): number {
	const accrued = Number(staff.accruedYearToDate || 0);
	const used = Number(staff.usedYearToDate || 0);
	const priorDeficit =
		staff.annualDeficitFromYear != null
			? Number(staff.annualDeficitInitialCarried || staff.annualDeficitAmount || 0)
			: 0;
	return round3(accrued - used + priorDeficit);
}

function calculateAvailableAnnual(staff: StaffRow): number {
	if (!staff.eligibleForLeave) return 0;
	return Math.max(0, calculateNetAnnualPosition(staff));
}

function calculateAvailableBroughtForward(
	staff: StaffRow,
	referenceDate?: string | Date
): {
	available: number;
	isExpired: boolean;
	expiryDate: string;
} {
	const easter = getEasterExpiryDateForStaff(staff);
	const today = parseLocalDate(new Date())!;
	const ref = referenceDate ? parseLocalDate(referenceDate) : null;
	const checkDate = ref && ref > today ? ref : today;
	const isExpired = Boolean(staff.bfwIsExpired) || checkDate > easter;
	const available = isExpired ? 0 : Math.max(0, Number(staff.bfwDays || 0));
	return {
		available: round3(available),
		isExpired,
		expiryDate: formatLocalDate(easter)
	};
}

async function getConfigMap(executor: DbExecutor = db): Promise<Record<string, string>> {
	const rows = await executor
		.select({ configKey: systemConfig.configKey, configValue: systemConfig.configValue })
		.from(systemConfig);

	const defaults: Record<string, string> = {
		annual_allocation: '21',
		monthly_accrual_rate: '1.75',
		sick_leave_allocation: '7',
		max_carry_forward: '21',
		feature_hourly_leave: 'true',
		feature_compensation_leave: 'true',
		feature_handover_tasks: 'true',
		feature_multi_tier_approval: 'true',
		feature_blackout_periods: 'true',
		feature_minimum_staffing: 'false',
		feature_calendar_sync: 'true',
		feature_vacation_responder: 'true',
		feature_ai_assistant: 'true',
		alert_applicant_status: 'true',
		alert_supervisor_submission: 'true',
		alert_hr_escalation: 'true',
		alert_handover_assignment: 'true',
		alert_easter_forfeiture: 'true'
	};

	for (const r of rows) {
		defaults[String(r.configKey)] = String(r.configValue);
	}
	return defaults;
}

function isFeatureEnabled(cfg: Record<string, string>, key: string): boolean {
	const v = cfg[key];
	if (v === undefined) return true;
	return v.toLowerCase() === 'true' || v === '1';
}

async function insertAuditLog(
	action: string,
	performedBy: string,
	details: Record<string, unknown>,
	executor: DbExecutor = db
): Promise<void> {
	await executor.insert(auditLogs).values({
		action,
		performedBy,
		detailsJson: details
	});
}

async function getHREmails(executor: DbExecutor = db): Promise<string[]> {
	const rows = await executor
		.select({ email: staffTable.email })
		.from(staffTable)
		.where(and(eq(staffTable.active, true), inArray(staffTable.role, ['admin', 'hr'])));
	return rows.map((r) => String(r.email));
}

const SELF_APPROVAL_ERROR =
	'Separation of duties: you cannot approve or decline your own request while another HR/Admin reviewer is active.';

async function hasOtherActiveHrOrAdmin(executor: DbExecutor, actorEmail: string): Promise<boolean> {
	const peers = await executor
		.select({ id: staffTable.id })
		.from(staffTable)
		.where(
			and(
				eq(staffTable.active, true),
				sql`LOWER(${staffTable.role}) IN ('hr', 'admin')`,
				sql`LOWER(${staffTable.email}) <> LOWER(${actorEmail})`
			)
		)
		.limit(1);
	return peers.length > 0;
}

export async function resolveEscalationSupervisor(
	executor: DbExecutor,
	applicantEmail: string
): Promise<{ email: string; name: string } | null> {
	const applicantLower = applicantEmail.toLowerCase().trim();

	// 1. Check system_config for configured escalation_supervisor_email
	const cfgRows = await executor
		.select({ configValue: systemConfig.configValue })
		.from(systemConfig)
		.where(eq(systemConfig.configKey, 'escalation_supervisor_email'))
		.limit(1);
	const configuredEmail = String(cfgRows[0]?.configValue || '').trim();
	if (configuredEmail && configuredEmail.toLowerCase() !== applicantLower) {
		const configuredStaff = await executor
			.select({ email: staffTable.email, name: staffTable.name })
			.from(staffTable)
			.where(
				and(
					eq(staffTable.active, true),
					sql`LOWER(${staffTable.email}) = LOWER(${configuredEmail})`
				)
			)
			.limit(1);
		if (configuredStaff[0]) {
			return {
				email: String(configuredStaff[0].email),
				name: String(configuredStaff[0].name)
			};
		}
	}

	// 2. Fallback: first active staff member with LOWER(role) IN ('hr', 'admin') whose email != applicantEmail
	const peerRows = await executor
		.select({ email: staffTable.email, name: staffTable.name })
		.from(staffTable)
		.where(
			and(
				eq(staffTable.active, true),
				sql`LOWER(${staffTable.role}) IN ('hr', 'admin')`,
				sql`LOWER(${staffTable.email}) <> LOWER(${applicantEmail})`
			)
		)
		.orderBy(asc(staffTable.id))
		.limit(1);
	if (peerRows[0]) {
		return {
			email: String(peerRows[0].email),
			name: String(peerRows[0].name)
		};
	}

	return null;
}

function toNotificationApp(row: LeaveApplicationRow): LeaveNotificationApplication {
	return {
		id: row.appId,
		email: row.email,
		name: row.name,
		department: row.department,
		leaveType: row.leaveType,
		leaveMode: row.leaveMode,
		startDate: formatLocalDate(row.startDate),
		endDate: formatLocalDate(row.endDate),
		hours: row.hours != null ? Number(row.hours) : null,
		duration: Number(row.duration),
		reason: row.reason,
		supervisorEmail: row.supervisorEmail,
		supervisorName: row.supervisorName,
		handoverEmail: row.handoverEmail,
		handoverName: row.handoverName,
		handoverNotes: row.handoverNotes,
		handoverStatus: row.handoverStatus,
		comment: row.comment,
		processedBy: row.processedBy,
		calendarEventId: row.calendarEventId
	};
}

function formatStaffBalances(staff: StaffRow, sickAllocation: number = LEAVE_POLICY.SICK_LEAVE) {
	const netAnnual = calculateNetAnnualPosition(staff);
	const availableAnnual = Math.max(0, netAnnual);
	const deficit = netAnnual < 0 ? round3(Math.abs(netAnnual)) : 0;
	const bfw = calculateAvailableBroughtForward(staff);
	const compBalance = round3(Math.max(0, Number(staff.compBalance || 0)));
	const sickUsed = round3(Number(staff.sickUsed || 0));
	const sickAvailable = round3(Math.max(0, sickAllocation - sickUsed));

	return {
		annual: {
			entitlement: round3(Number(staff.monthlyAccrualRate || 1.75) * 12),
			accrued: round3(Number(staff.accruedYearToDate || 0)),
			used: round3(Number(staff.usedYearToDate || 0)),
			available: round3(availableAnnual),
			netPosition: round3(netAnnual),
			deficit,
			monthlyRate: Number(staff.monthlyAccrualRate || 1.75),
			nextAccrualDate: staff.nextAccrualDate
		},
		broughtForward: {
			available: bfw.available,
			originalGrant: Number(staff.bfwOriginalGrant ?? staff.bfwDays ?? 0),
			expiryDate: bfw.expiryDate,
			isExpired: bfw.isExpired
		},
		compensation: {
			balance: compBalance,
			used: round3(Number(staff.compUsed || 0)),
			earnedYtd: round3(Number(staff.compEarnedYtd || 0))
		},
		sick: {
			allocation: sickAllocation,
			used: sickUsed,
			available: sickAvailable
		},
		totalAvailable: round3(availableAnnual + bfw.available + compBalance)
	};
}

function mapApplicationDto(row: LeaveApplicationRow) {
	return {
		id: row.appId,
		email: row.email,
		name: row.name,
		department: row.department,
		role: row.role,
		leaveType: row.leaveType,
		leaveMode: row.leaveMode,
		startDate: formatLocalDate(row.startDate),
		endDate: formatLocalDate(row.endDate),
		hours: row.hours != null ? Number(row.hours) : null,
		duration: Number(row.duration),
		calendarDays: Number(row.calendarDays),
		reason: row.reason,
		status: row.status,
		approvalStage: row.approvalStage,
		requiresDualApproval: Boolean(row.requiresDualApproval),
		dateApplied: row.dateApplied ? formatLocalDate(row.dateApplied) : null,
		processedDate: row.processedDate ? new Date(row.processedDate).toISOString() : null,
		processedBy: row.processedBy,
		comment: row.comment,
		supervisorName: row.supervisorName,
		supervisorEmail: row.supervisorEmail,
		supervisorApproval: parseJson(row.supervisorApprovalJson, null),
		hrApproval: parseJson(row.hrApprovalJson, null),
		deductions: {
			annual: Number(row.deductFromAnnual || 0),
			broughtForward: Number(row.deductFromBroughtForward || 0),
			sick: Number(row.deductFromSick || 0),
			compensation: Number(row.deductFromCompensation || 0)
		},
		handoverEmail: row.handoverEmail,
		handoverName: row.handoverName,
		handoverNotes: row.handoverNotes,
		handoverStatus: row.handoverStatus || 'None',
		handoverTasks: parseJson<unknown[]>(row.handoverTasksJson, []),
		attachmentUrl: row.attachmentUrl || row.attachment,
		metadata: parseJson<Record<string, unknown>>(row.metadataJson, {}),
		createdAt: new Date(row.createdAt).toISOString()
	};
}

// =============================================
// 1. BOOTSTRAP & DASHBOARD
// =============================================

const SUPER_ADMIN_LEAVE_INELIGIBLE_ERROR =
	'The System Super Admin account is for system management only and is not eligible for leave. Please use your personal staff account.';

export async function getBootstrapData(user: SessionUser) {
	const isSuper = isSuperAdminEmail(user.email);
	const hydratedUser: SessionUser = {
		...user,
		isSuperAdmin: isSuper,
		eligibleForLeave: isSuper ? false : Boolean(user.eligibleForLeave)
	};
	const [dashboard, holidaysRes, blackoutsRes, staffList] = await Promise.all([
		getDashboardData(hydratedUser),
		getGazettedHolidays(),
		getBlackoutPeriods(),
		db
			.select({
				email: staffTable.email,
				name: staffTable.name,
				role: staffTable.role,
				department: staffTable.department
			})
			.from(staffTable)
			.where(eq(staffTable.active, true))
			.orderBy(asc(staffTable.name))
	]);

	return {
		user: hydratedUser,
		dashboard: dashboard.data,
		holidays: holidaysRes.data,
		blackoutPeriods: blackoutsRes.data,
		colleagues: staffList.map((s) => ({
			email: String(s.email),
			name: String(s.name),
			role: String(s.role),
			department: String(s.department)
		}))
	};
}

export interface AbsenceDigestEntry {
	email: string;
	name: string;
	department: string;
	leaveType: string;
	startDate: string;
	endDate: string;
	handoverName: string | null;
}

async function getTodayAbsenceDigest(todayStr: string): Promise<AbsenceDigestEntry[]> {
	const rows = await db
		.select({
			email: leaveApplications.email,
			name: leaveApplications.name,
			department: leaveApplications.department,
			leaveType: leaveApplications.leaveType,
			startDate: leaveApplications.startDate,
			endDate: leaveApplications.endDate,
			handoverName: leaveApplications.handoverName
		})
		.from(leaveApplications)
		.where(
			and(
				eq(leaveApplications.status, 'Approved'),
				lte(leaveApplications.startDate, todayStr),
				gte(leaveApplications.endDate, todayStr)
			)
		)
		.orderBy(asc(leaveApplications.name));

	return rows.map((r) => ({
		email: String(r.email),
		name: String(r.name),
		department: String(r.department),
		leaveType: String(r.leaveType),
		startDate: formatLocalDate(r.startDate),
		endDate: formatLocalDate(r.endDate),
		handoverName: r.handoverName ? String(r.handoverName) : null
	}));
}

export async function getDashboardData(user: SessionUser): Promise<EngineResult> {
	const staffRows = await db
		.select()
		.from(staffTable)
		.where(and(eq(staffTable.id, user.id), eq(staffTable.active, true)))
		.limit(1);
	const staff = staffRows[0];
	if (!staff) return { success: false, error: 'Staff record not found' };

	const cfg = await getConfigMap();
	const sickAllocation = Number(cfg.sick_leave_allocation || LEAVE_POLICY.SICK_LEAVE);
	const balances = formatStaffBalances(staff, sickAllocation);

	const recentApps = await db
		.select()
		.from(leaveApplications)
		.where(sql`LOWER(${leaveApplications.email}) = LOWER(${user.email})`)
		.orderBy(desc(leaveApplications.createdAt))
		.limit(10);

	const upcomingHolidaysRes = await getGazettedHolidays();

	const pendingList = await getPendingApplications(user);
	const pendingApprovalsCount = Array.isArray(pendingList.data) ? pendingList.data.length : 0;

	const todayStr = formatLocalDate(new Date());
	const [handoverRequests, absenceDigest] = await Promise.all([
		getMyHandoverRequests(user),
		getTodayAbsenceDigest(todayStr)
	]);
	const holidayItems = Array.isArray(upcomingHolidaysRes.data)
		? (upcomingHolidaysRes.data as Array<{ date: string; [key: string]: unknown }>)
		: [];
	const upcomingOnlyHolidays = holidayItems
		.filter((h) => typeof h.date === 'string' && h.date >= todayStr)
		.sort((a, b) => a.date.localeCompare(b.date));
	const handoverItems = Array.isArray(handoverRequests.data)
		? (handoverRequests.data as Array<{ handoverStatus: string }>)
		: [];

	return {
		success: true,
		data: {
			user,
			balances,
			recentApplications: recentApps.map(mapApplicationDto),
			upcomingHolidays: upcomingOnlyHolidays.slice(0, 12),
			pendingApprovalsCount,
			pendingHandoversCount: handoverItems.filter((h) => h.handoverStatus === 'Pending').length,
			absenceDigest,
			config: cfg
		}
	};
}

// =============================================
// 2. BALANCE WATERFALL & LEAVE APPLICATION
// =============================================

export async function checkLeaveBalance(
	email: string,
	leaveType: string,
	duration: number,
	isHourly = false,
	dbOrTx: DbExecutor = db,
	referenceDate?: string | Date
): Promise<EngineResult> {
	if (!Number.isFinite(duration) || duration <= 0) {
		return { success: false, error: 'Leave duration must be greater than 0' };
	}

	const staffRows = await dbOrTx
		.select()
		.from(staffTable)
		.where(and(sql`LOWER(${staffTable.email}) = LOWER(${email})`, eq(staffTable.active, true)))
		.limit(1);
	const staff = staffRows[0];
	if (!staff) return { success: false, error: 'User not found' };
	if (isSuperAdminEmail(staff.email)) {
		return { success: false, error: SUPER_ADMIN_LEAVE_INELIGIBLE_ERROR };
	}
	if (!staff.eligibleForLeave) return { success: false, error: 'Staff is not eligible for leave' };

	const cfg = await getConfigMap(dbOrTx);
	const sickAllocation = Number(cfg.sick_leave_allocation || LEAVE_POLICY.SICK_LEAVE);

	const whpd = Number(staff.workingHoursPerDay || LEAVE_POLICY.WORKING_HOURS_PER_DAY);
	if (!Number.isFinite(whpd) || whpd <= 0) {
		return { success: false, error: 'Invalid working hours per day configuration' };
	}

	const effectiveDays = isHourly ? round3(duration / whpd) : round3(duration);

	if (!Number.isFinite(effectiveDays) || effectiveDays <= 0) {
		return { success: false, error: 'Leave duration must be greater than 0' };
	}

	const deductions = { annual: 0, broughtForward: 0, sick: 0, compensation: 0 };
	const availableAnnual = calculateAvailableAnnual(staff);
	const bfw = calculateAvailableBroughtForward(staff, referenceDate);
	const availableCompensation = round3(Math.max(0, Number(staff.compBalance || 0)));
	const sickAvailable = round3(Math.max(0, sickAllocation - Number(staff.sickUsed || 0)));

	if (leaveType === LEAVE_TYPES.SICK) {
		if (sickAvailable < effectiveDays) {
			return {
				success: false,
				error: `Insufficient sick leave balance. Available: ${sickAvailable.toFixed(3)} days`
			};
		}
		deductions.sick = effectiveDays;
	} else if (leaveType === LEAVE_TYPES.COMPENSATION) {
		if (!isFeatureEnabled(cfg, 'feature_compensation_leave')) {
			return { success: false, error: 'Compensation leave requests are currently disabled by policy' };
		}
		if (availableCompensation < effectiveDays) {
			return {
				success: false,
				error: `Insufficient compensation leave balance. Available: ${availableCompensation.toFixed(3)} days`
			};
		}
		deductions.compensation = effectiveDays;
	} else if (leaveType === LEAVE_TYPES.MATERNITY) {
		if (effectiveDays > 90) {
			return { success: false, error: 'Maternity leave cannot exceed 90 calendar days per occurrence' };
		}
	} else if (leaveType === LEAVE_TYPES.PATERNITY) {
		if (effectiveDays > 14) {
			return { success: false, error: 'Paternity leave cannot exceed 14 calendar days per occurrence' };
		}
	} else if (leaveType === LEAVE_TYPES.COMPASSIONATE) {
		if (effectiveDays > 5) {
			return { success: false, error: 'Compassionate leave cannot exceed 5 working days per occurrence' };
		}
	} else if (leaveType === LEAVE_TYPES.STUDY || leaveType === LEAVE_TYPES.UNPAID) {
		// Study leave and Unpaid leave do not deduct from paid leave pools
	} else {
		// 4-tier waterfall: Brought Forward (expiring at Easter) -> Compensation (TOIL) -> Annual -> Deficit (up to 6-month cap)
		let remaining = effectiveDays;

		if (bfw.available > 0) {
			const useBfw = round3(Math.min(bfw.available, remaining));
			deductions.broughtForward = useBfw;
			remaining = round3(remaining - useBfw);
		}

		if (remaining > 0 && availableCompensation > 0) {
			const useComp = round3(Math.min(availableCompensation, remaining));
			deductions.compensation = useComp;
			remaining = round3(remaining - useComp);
		}

		if (remaining > 0 && availableAnnual > 0) {
			const useAnnual = round3(Math.min(availableAnnual, remaining));
			deductions.annual = useAnnual;
			remaining = round3(remaining - useAnnual);
		}

		if (remaining > 0) {
			const currentNet = calculateNetAnnualPosition(staff);
			const monthlyRate = Number(staff.monthlyAccrualRate || LEAVE_POLICY.MONTHLY_ACCRUAL_RATE);
			const maxBorrow = round3(monthlyRate * 6);
			const projectedNet = round3(currentNet - deductions.annual - remaining);

			if (Math.abs(projectedNet) > maxBorrow) {
				const totalAvailable = round3(availableAnnual + bfw.available + availableCompensation);
				return {
					success: false,
					error: `Insufficient leave balance. Available: ${totalAvailable.toFixed(3)} days. Cannot borrow more than ${maxBorrow.toFixed(3)} days ahead (6 months).`
				};
			}

			deductions.annual = round3(deductions.annual + remaining);
			return {
				success: true,
				data: {
					hasSufficientBalance: true,
					deductions,
					willBorrow: remaining,
					projectedDeficit: Math.abs(projectedNet),
					monthsToRepay: Math.ceil(Math.abs(projectedNet) / monthlyRate),
					warning: `Borrowing ${remaining.toFixed(3)} days ahead of accrual; future monthly accruals will repay the deficit.`
				}
			};
		}
	}

	return {
		success: true,
		data: {
			hasSufficientBalance: true,
			deductions,
			willBorrow: 0,
			projectedDeficit: 0
		}
	};
}

export interface SubmitLeavePayload {
	leaveType: string;
	leaveMode?: 'Daily' | 'Hourly';
	startDate: string;
	endDate?: string;
	hourlyDate?: string;
	hours?: number;
	reason: string;
	handoverEmail?: string;
	handoverName?: string;
	handoverNotes?: string;
	handoverTasks?: Array<string | { id?: string; task?: string; title?: string; completed?: boolean }>;
	attachmentUrl?: string;
	attachmentName?: string;
}

export async function submitLeaveApplication(
	user: SessionUser,
	payload: SubmitLeavePayload
): Promise<EngineResult> {
	if (!payload.leaveType) return { success: false, error: 'Leave type is required' };
	if (!payload.reason || payload.reason.trim().length < 10) {
		return { success: false, error: 'Please provide a detailed reason (minimum 10 characters)' };
	}

	const isHourly = payload.leaveMode === 'Hourly';
	const startInput = isHourly ? payload.hourlyDate || payload.startDate : payload.startDate;
	const endInput = isHourly ? startInput : payload.endDate || payload.startDate;

	const start = parseLocalDate(startInput);
	const end = parseLocalDate(endInput);
	if (!start || !end) {
		return { success: false, error: 'Invalid leave date provided' };
	}

	const today = parseLocalDate(new Date())!;
	if (!allowsBackdating(payload.leaveType, user) && start < today) {
		return { success: false, error: 'Start date cannot be in the past' };
	}
	if (end < start) {
		return { success: false, error: 'End date must be after start date' };
	}

	let sanitizedAttachmentUrl: string | null = null;
	if (payload.attachmentUrl != null && String(payload.attachmentUrl).trim() !== '') {
		const rawUrl = String(payload.attachmentUrl).trim();
		const isValidUpload = rawUrl.startsWith('/api/uploads/') && !rawUrl.includes('..');
		const isValidHttps = rawUrl.startsWith('https://');
		if (!isValidUpload && !isValidHttps) {
			return {
				success: false,
				error: 'Invalid attachment URL. Only uploaded files (/api/uploads/...) or HTTPS URLs are permitted.'
			};
		}
		sanitizedAttachmentUrl = rawUrl;
	}

	const startStr = formatLocalDate(start);
	const endStr = formatLocalDate(end);

	const txResult = await withDbTransaction<
		EngineResult & { _notifyApp?: LeaveNotificationApplication; _cfg?: Record<string, string> }
	>(async (tx) => {
		const staffRows = await tx
			.select()
			.from(staffTable)
			.where(and(eq(staffTable.id, user.id), eq(staffTable.active, true)))
			.for('update');
		const staff = staffRows[0];
		if (!staff) return { success: false, error: 'User not found in system' };
		if (isSuperAdminEmail(staff.email)) {
			return { success: false, error: SUPER_ADMIN_LEAVE_INELIGIBLE_ERROR };
		}
		if (!staff.eligibleForLeave) return { success: false, error: 'You are not eligible for leave' };

		const cfg = await getConfigMap(tx);
		if (payload.leaveType === LEAVE_TYPES.COMPENSATION && !isFeatureEnabled(cfg, 'feature_compensation_leave')) {
			return { success: false, error: 'Compensation leave requests are currently disabled by policy' };
		}
		if (isHourly && !isFeatureEnabled(cfg, 'feature_hourly_leave')) {
			return { success: false, error: 'Hourly / partial-day leave requests are currently disabled by policy' };
		}

		const customHolidays = await loadCustomHolidayMap(tx);
		let duration = 0;
		let calendarDays = 0;
		let hours: number | null = null;
		let holidaysExcluded: string[] = [];

		if (isHourly) {
			const hrs = Number(payload.hours);
			if (!Number.isFinite(hrs) || hrs < LEAVE_POLICY.MIN_LEAVE_HOURS || hrs > LEAVE_POLICY.MAX_LEAVE_HOURS) {
				return {
					success: false,
					error: `Hours must be between ${LEAVE_POLICY.MIN_LEAVE_HOURS} and ${LEAVE_POLICY.MAX_LEAVE_HOURS}`
				};
			}
			const calc = computeBusinessDays(start, end, customHolidays);
			if (calc.businessDays < 1) {
				return {
					success: false,
					error: 'Hourly leave cannot be requested on weekends or public holidays'
				};
			}
			hours = hrs;
			const whpd = Number(staff.workingHoursPerDay || LEAVE_POLICY.WORKING_HOURS_PER_DAY);
			if (!Number.isFinite(whpd) || whpd <= 0) {
				return { success: false, error: 'Invalid working hours per day configuration' };
			}
			duration = round3(hrs / whpd);
		} else {
			const calc = computeBusinessDays(start, end, customHolidays);
			const isCalendarLeave = usesCalendarDays(payload.leaveType);
			duration = isCalendarLeave ? calc.calendarDays : calc.businessDays;
			calendarDays = calc.calendarDays;
			holidaysExcluded = isCalendarLeave ? [] : calc.holidaysExcluded;
			if (duration < LEAVE_POLICY.MIN_LEAVE_DURATION) {
				return {
					success: false,
					error: `Minimum leave duration is ${LEAVE_POLICY.MIN_LEAVE_DURATION} business days`
				};
			}
		}

		// Overlap check
		const overlaps = await tx
			.select({
				appId: leaveApplications.appId,
				status: leaveApplications.status,
				startDate: leaveApplications.startDate,
				endDate: leaveApplications.endDate
			})
			.from(leaveApplications)
			.where(
				and(
					sql`LOWER(${leaveApplications.email}) = LOWER(${staff.email})`,
					inArray(leaveApplications.status, ['Pending', 'Approved']),
					lte(leaveApplications.startDate, endStr),
					gte(leaveApplications.endDate, startStr)
				)
			)
			.for('update');
		if (overlaps.length > 0) {
			const ex = overlaps[0];
			return {
				success: false,
				error: `You already have an active (${ex.status}) leave application (${ex.appId}) from ${formatLocalDate(ex.startDate)} to ${formatLocalDate(ex.endDate)} that overlaps with these dates.`
			};
		}

		// Blackout period check
		const blackouts = await tx
			.select()
			.from(blackoutPeriods)
			.where(
				and(
					lte(blackoutPeriods.startDate, endStr),
					gte(blackoutPeriods.endDate, startStr),
					or(
						sql`LOWER(${blackoutPeriods.department}) = 'all'`,
						sql`LOWER(${blackoutPeriods.department}) = LOWER(${staff.department})`
					)
				)
			);
		if (
			blackouts.length > 0 &&
			isFeatureEnabled(cfg, 'feature_blackout_periods') &&
			!isAdminOrHR(user)
		) {
			const strict = blackouts.find((b) => b.severity === 'strict');
			if (strict) {
				return {
					success: false,
					error: `Leave blocked: Requested dates fall during a strict company blackout period: "${strict.name}" (${strict.reason || 'Operational peak period'})`
				};
			}
		}

		// Minimum staffing check
		let minimumStaffingNotice = false;
		if (isFeatureEnabled(cfg, 'feature_minimum_staffing') && staff.department && staff.department !== 'General') {
			const deptStaff = await tx
				.select({ cnt: sql<number>`COUNT(*)` })
				.from(staffTable)
				.where(and(eq(staffTable.active, true), sql`LOWER(${staffTable.department}) = LOWER(${staff.department})`));
			const totalDeptStaff = Number(deptStaff[0]?.cnt || 0);
			if (totalDeptStaff > 1) {
				const awayRows = await tx
					.select({ cnt: sql<number>`COUNT(DISTINCT LOWER(${leaveApplications.email}))` })
					.from(leaveApplications)
					.where(
						and(
							eq(leaveApplications.status, 'Approved'),
							sql`LOWER(${leaveApplications.department}) = LOWER(${staff.department})`,
							sql`LOWER(${leaveApplications.email}) <> LOWER(${staff.email})`,
							lte(leaveApplications.startDate, endStr),
							gte(leaveApplications.endDate, startStr)
						)
					);
				const awayCount = Number(awayRows[0]?.cnt || 0);
				const minReq = blackouts.find((b) => b.minimumStaffing)?.minimumStaffing ?? 2;
				if (totalDeptStaff - (awayCount + 1) < minReq) {
					minimumStaffingNotice = true;
				}
			}
		}

		// Balance check & 4-tier waterfall
		const balCheck = await checkLeaveBalance(
			staff.email,
			payload.leaveType,
			isHourly ? hours! : duration,
			isHourly,
			tx,
			startStr
		);
		if (!balCheck.success) {
			return balCheck;
		}
		const balData = balCheck.data as {
			deductions: { annual: number; broughtForward: number; sick: number; compensation: number };
			willBorrow: number;
			projectedDeficit: number;
		};

		// Supervisor routing, missing-supervisor escalation & self-supervision guard
		let supervisorEmail = (staff.supervisorEmail || '').trim();
		let supervisorName = (staff.supervisorName || '').trim();
		const sLower = supervisorEmail.toLowerCase();
		const isSelfSupervised =
			Boolean(sLower) &&
			(sLower === staff.email.toLowerCase().trim() || sLower === staff.name.toLowerCase().trim());

		if (!supervisorEmail || isSelfSupervised) {
			const escalated = await resolveEscalationSupervisor(tx, staff.email);
			supervisorEmail = escalated?.email || '';
			supervisorName = escalated?.name || '';
		} else if (!supervisorName) {
			const supRows = await tx
				.select({ name: staffTable.name })
				.from(staffTable)
				.where(sql`LOWER(${staffTable.email}) = LOWER(${supervisorEmail})`)
				.limit(1);
			supervisorName = supRows[0]?.name ? String(supRows[0].name) : '';
		}

		// Handover details
		const handoverEnabled = isFeatureEnabled(cfg, 'feature_handover_tasks');
		const handoverEmail = handoverEnabled ? (payload.handoverEmail || '').trim() : '';
		if (handoverEmail && handoverEmail.toLowerCase() === staff.email.toLowerCase().trim()) {
			return {
				success: false,
				error: 'You cannot nominate yourself as your own handover colleague'
			};
		}
		let handoverName = handoverEnabled ? (payload.handoverName || '').trim() : '';
		const handoverNotes = handoverEnabled ? (payload.handoverNotes || '').trim() : '';
		if (handoverEmail && !handoverName) {
			const hoRows = await tx
				.select({ name: staffTable.name })
				.from(staffTable)
				.where(sql`LOWER(${staffTable.email}) = LOWER(${handoverEmail})`)
				.limit(1);
			handoverName = hoRows[0]?.name ? String(hoRows[0].name) : handoverEmail;
		}

		const handoverTasks =
			handoverEnabled && Array.isArray(payload.handoverTasks)
				? payload.handoverTasks
						.map((t, idx) => {
							const text =
								typeof t === 'string' ? t.trim() : (t.task || t.title || '').trim();
							return {
								id: typeof t === 'object' && t?.id ? String(t.id) : `ht_${idx + 1}`,
								task: text,
								title: text,
								completed: typeof t === 'object' ? Boolean(t.completed) : false,
								completedAt: null
							};
						})
						.filter((t) => t.task.length > 0)
				: [];

		// Dual-tier approval routing
		const isSpecialized = (
			[LEAVE_TYPES.STUDY, LEAVE_TYPES.MATERNITY, LEAVE_TYPES.PATERNITY] as string[]
		).includes(payload.leaveType);
		const requiresDualApproval =
			isFeatureEnabled(cfg, 'feature_multi_tier_approval') && (duration > 5 || isSpecialized);
		const approvalStage = requiresDualApproval ? 'pending_supervisor' : 'pending_single';

		const appId = `APP-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
		const dateApplied = formatLocalDate(new Date());

		const metadata = {
			isHourly,
			holidaysExcluded,
			willCreateDeficit: balData.willBorrow > 0,
			deficitAmount: balData.projectedDeficit,
			blackoutNotice: blackouts.length > 0 ? blackouts.map((b) => b.name).join(', ') : null,
			minimumStaffingNotice
		};

		await tx.insert(leaveApplications).values({
			appId,
			staffId: staff.id,
			email: staff.email,
			name: staff.name,
			department: staff.department,
			role: staff.role,
			leaveType: payload.leaveType,
			leaveMode: isHourly ? 'Hourly' : 'Daily',
			startDate: startStr,
			endDate: endStr,
			hours: hours != null ? hours.toFixed(3) : null,
			duration: duration.toFixed(3),
			calendarDays: calendarDays.toFixed(3),
			reason: payload.reason.trim(),
			status: LEAVE_STATUS.PENDING,
			approvalStage,
			requiresDualApproval,
			dateApplied,
			supervisorName: supervisorName || null,
			supervisorEmail: supervisorEmail || null,
			workingHoursPerDay: String(staff.workingHoursPerDay || '8.000'),
			deductFromAnnual: balData.deductions.annual.toFixed(3),
			deductFromBroughtForward: balData.deductions.broughtForward.toFixed(3),
			deductFromSick: balData.deductions.sick.toFixed(3),
			deductFromCompensation: balData.deductions.compensation.toFixed(3),
			attachmentUrl: sanitizedAttachmentUrl,
			attachmentName: payload.attachmentName || null,
			handoverEmail: handoverEmail || null,
			handoverName: handoverName || null,
			handoverColleagueEmail: handoverEmail || null,
			handoverColleagueName: handoverName || null,
			handoverNotes: handoverNotes || null,
			handoverStatus: handoverEmail ? 'Pending' : 'None',
			handoverTasksJson: handoverTasks,
			metadataJson: metadata
		});

		await insertAuditLog(
			'SUBMIT_LEAVE_APPLICATION',
			staff.email,
			{
				applicationId: appId,
				leaveType: payload.leaveType,
				duration,
				deductions: balData.deductions,
				willCreateDeficit: balData.willBorrow > 0
			},
			tx
		);

		const notifyApp: LeaveNotificationApplication = {
			id: appId,
			email: staff.email,
			name: staff.name,
			department: staff.department,
			leaveType: payload.leaveType,
			leaveMode: isHourly ? 'Hourly' : 'Daily',
			startDate: startStr,
			endDate: endStr,
			hours,
			duration,
			reason: payload.reason.trim(),
			supervisorEmail: supervisorEmail || null,
			supervisorName: supervisorName || null,
			handoverEmail: handoverEmail || null,
			handoverName: handoverName || null,
			handoverNotes: handoverNotes || null
		};

		return {
			success: true,
			data: {
				applicationId: appId,
				id: appId,
				status: LEAVE_STATUS.PENDING,
				approvalStage,
				requiresDualApproval,
				duration,
				deductions: balData.deductions,
				willCreateDeficit: balData.willBorrow > 0,
				deficitAmount: balData.projectedDeficit
			},
			message:
				balData.willBorrow > 0
					? `Leave application submitted successfully. Note: This will create a deficit of ${balData.projectedDeficit.toFixed(3)} days.`
					: 'Leave application submitted successfully',
			_notifyApp: notifyApp,
			_cfg: cfg
		};
	});

	if (txResult.success && txResult._notifyApp) {
		const app = txResult._notifyApp;
		const cfg = txResult._cfg || {};
		if (app.supervisorEmail && isFeatureEnabled(cfg, 'alert_supervisor_submission')) {
			notifyApplicationSubmitted(app).catch(() => {});
		}
		if (app.handoverEmail && isFeatureEnabled(cfg, 'alert_handover_assignment')) {
			notifyHandoverNominated(app).catch(() => {});
		}
		delete txResult._notifyApp;
		delete txResult._cfg;
	}

	return txResult;
}

// =============================================
// 3. APPROVALS, BATCH DECISIONS, CANCEL & AMEND
// =============================================

async function isActiveActingSupervisorFor(
	tx: DbTransaction,
	primarySupervisorEmail: string | null,
	candidateEmail: string
): Promise<boolean> {
	if (!primarySupervisorEmail) return false;
	const rows = await tx
		.select({
			actingSupervisorActive: staffTable.actingSupervisorActive,
			actingSupervisorEmail: staffTable.actingSupervisorEmail,
			actingSupervisorStartDate: staffTable.actingSupervisorStartDate,
			actingSupervisorEndDate: staffTable.actingSupervisorEndDate
		})
		.from(staffTable)
		.where(and(sql`LOWER(${staffTable.email}) = LOWER(${primarySupervisorEmail})`, eq(staffTable.active, true)))
		.limit(1);
	const sup = rows[0];
	if (!sup || !sup.actingSupervisorActive || !sup.actingSupervisorEmail) return false;
	if (sup.actingSupervisorEmail.toLowerCase().trim() !== candidateEmail.toLowerCase().trim()) {
		return false;
	}
	const today = parseLocalDate(new Date())!;
	const s = parseLocalDate(sup.actingSupervisorStartDate);
	const e = parseLocalDate(sup.actingSupervisorEndDate);
	return Boolean(s && e && today >= s && today <= e);
}

async function applyStaffLeaveDeductions(
	tx: DbTransaction,
	app: LeaveApplicationRow
): Promise<void> {
	if (app.leaveType === LEAVE_TYPES.UNPAID) return;

	const staffRows = await tx
		.select()
		.from(staffTable)
		.where(sql`LOWER(${staffTable.email}) = LOWER(${app.email})`)
		.for('update');
	const staff = staffRows[0];
	if (!staff || !staff.eligibleForLeave) return;

	const dAnnual = Number(app.deductFromAnnual || 0);
	const dBfw = Number(app.deductFromBroughtForward || 0);
	const dSick = Number(app.deductFromSick || 0);
	const dComp = Number(app.deductFromCompensation || 0);

	const newUsedYtd = round3(Number(staff.usedYearToDate || 0) + dAnnual);
	const newBfw = round3(Math.max(0, Number(staff.bfwDays || 0) - dBfw));
	const newSickUsed = round3(Number(staff.sickUsed || 0) + dSick);
	const newCompBal = round3(Math.max(0, Number(staff.compBalance || 0) - dComp));
	const newCompUsed = round3(Number(staff.compUsed || 0) + dComp);

	const accrued = Number(staff.accruedYearToDate || 0);
	const priorDeficit =
		staff.annualDeficitFromYear != null
			? Number(staff.annualDeficitInitialCarried || staff.annualDeficitAmount || 0)
			: 0;
	const netAfter = round3(accrued - newUsedYtd + priorDeficit);
	const availableAfter = Math.max(0, netAfter);
	const deficitAfter = Math.min(0, netAfter);

	const yearKey = String(new Date().getFullYear());
	const history = parseJson<Record<string, Record<string, number>>>(staff.leaveHistoryJson, {});
	const cur = history[yearKey] || {
		annualUsed: 0,
		sickUsed: 0,
		broughtForwardUsed: 0,
		compensationUsed: 0,
		totalUsed: 0
	};
	cur.annualUsed = round3((cur.annualUsed || 0) + dAnnual);
	cur.sickUsed = round3((cur.sickUsed || 0) + dSick);
	cur.broughtForwardUsed = round3((cur.broughtForwardUsed || 0) + dBfw);
	cur.compensationUsed = round3((cur.compensationUsed || 0) + dComp);
	cur.totalUsed = round3(cur.annualUsed + cur.sickUsed + cur.broughtForwardUsed + cur.compensationUsed);
	history[yearKey] = cur;

	await tx
		.update(staffTable)
		.set({
			usedYearToDate: newUsedYtd.toFixed(3),
			availableBalance: availableAfter.toFixed(3),
			annualDeficitAmount: deficitAfter.toFixed(3),
			bfwDays: newBfw.toFixed(3),
			sickUsed: newSickUsed.toFixed(3),
			compBalance: newCompBal.toFixed(3),
			compUsed: newCompUsed.toFixed(3),
			leaveHistoryJson: history
		})
		.where(eq(staffTable.id, staff.id));
}

async function rollbackStaffLeaveDeductions(
	tx: DbTransaction,
	app: LeaveApplicationRow,
	refundLimit?: number
): Promise<void> {
	const staffRows = await tx
		.select()
		.from(staffTable)
		.where(sql`LOWER(${staffTable.email}) = LOWER(${app.email})`)
		.for('update');
	const staff = staffRows[0];
	if (!staff || !staff.eligibleForLeave) return;

	let rem = refundLimit !== undefined ? refundLimit : Number(app.duration || 0);
	const dAnnual = Math.min(rem, Number(app.deductFromAnnual || 0));
	rem = round3(rem - dAnnual);
	const dBfw = Math.min(rem, Number(app.deductFromBroughtForward || 0));
	rem = round3(rem - dBfw);
	const dComp = Math.min(rem, Number(app.deductFromCompensation || 0));
	rem = round3(rem - dComp);
	const dSick = Math.min(rem, Number(app.deductFromSick || 0));

	const easter = getEasterExpiryDateForStaff(staff);
	const today = parseLocalDate(new Date())!;
	const bfwExpired = Boolean(staff.bfwIsExpired) || today > easter;
	const actualRefundBfw = bfwExpired ? 0 : dBfw;

	const newUsedYtd = round3(Math.max(0, Number(staff.usedYearToDate || 0) - dAnnual));
	const newBfw = round3(Number(staff.bfwDays || 0) + actualRefundBfw);
	const newSickUsed = round3(Math.max(0, Number(staff.sickUsed || 0) - dSick));
	const newCompBal = round3(Number(staff.compBalance || 0) + dComp);
	const newCompUsed = round3(Math.max(0, Number(staff.compUsed || 0) - dComp));

	const accrued = Number(staff.accruedYearToDate || 0);
	const priorDeficit =
		staff.annualDeficitFromYear != null
			? Number(staff.annualDeficitInitialCarried || staff.annualDeficitAmount || 0)
			: 0;
	const netAfter = round3(accrued - newUsedYtd + priorDeficit);
	const availableAfter = Math.max(0, netAfter);
	const deficitAfter = Math.min(0, netAfter);

	const yearKey = String(new Date().getFullYear());
	const history = parseJson<Record<string, Record<string, number>>>(staff.leaveHistoryJson, {});
	if (history[yearKey]) {
		const cur = history[yearKey];
		cur.annualUsed = round3(Math.max(0, (cur.annualUsed || 0) - dAnnual));
		cur.sickUsed = round3(Math.max(0, (cur.sickUsed || 0) - dSick));
		cur.broughtForwardUsed = round3(Math.max(0, (cur.broughtForwardUsed || 0) - dBfw));
		cur.compensationUsed = round3(Math.max(0, (cur.compensationUsed || 0) - dComp));
		cur.totalUsed = round3(cur.annualUsed + cur.sickUsed + cur.broughtForwardUsed + cur.compensationUsed);
		history[yearKey] = cur;
	}

	await tx
		.update(staffTable)
		.set({
			usedYearToDate: newUsedYtd.toFixed(3),
			availableBalance: availableAfter.toFixed(3),
			annualDeficitAmount: deficitAfter.toFixed(3),
			bfwDays: newBfw.toFixed(3),
			sickUsed: newSickUsed.toFixed(3),
			compBalance: newCompBal.toFixed(3),
			compUsed: newCompUsed.toFixed(3),
			leaveHistoryJson: history
		})
		.where(eq(staffTable.id, staff.id));

	if (refundLimit !== undefined) {
		await tx
			.update(leaveApplications)
			.set({
				deductFromAnnual: round3(Number(app.deductFromAnnual || 0) - dAnnual).toFixed(3),
				deductFromBroughtForward: round3(Number(app.deductFromBroughtForward || 0) - dBfw).toFixed(3),
				deductFromCompensation: round3(Number(app.deductFromCompensation || 0) - dComp).toFixed(3),
				deductFromSick: round3(Number(app.deductFromSick || 0) - dSick).toFixed(3)
			})
			.where(eq(leaveApplications.id, app.id));
	}
}

export async function processApplicationDecision(
	user: SessionUser,
	appId: string,
	decision: 'approve' | 'decline',
	comment = ''
): Promise<EngineResult> {
	if (decision !== 'approve' && decision !== 'decline') {
		return { success: false, error: 'Decision must be approve or decline' };
	}

	interface PostCommitHook {
		stage1Only: boolean;
		newStatus: string;
		app: LeaveNotificationApplication;
		hrEmails: string[];
		cfg: Record<string, string>;
	}

	const txResult = await withDbTransaction<EngineResult & { _hook?: PostCommitHook }>(async (tx) => {
		const rows = await tx
			.select()
			.from(leaveApplications)
			.where(eq(leaveApplications.appId, appId))
			.for('update');
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };
		if (app.status !== LEAVE_STATUS.PENDING) {
			return { success: false, error: 'Application is not in pending status' };
		}

		const actorEmail = user.email.toLowerCase().trim();
		const applicantEmail = app.email.toLowerCase().trim();
		const isSelf = applicantEmail === actorEmail;
		const isPrimarySup =
			Boolean(app.supervisorEmail) &&
			app.supervisorEmail!.toLowerCase().trim() === actorEmail;
		const isHR = user.role === 'hr';
		const isActing = await isActiveActingSupervisorFor(tx, app.supervisorEmail, user.email);

		let isSoleAdminSelfFallback = false;
		if (isSelf) {
			if (await hasOtherActiveHrOrAdmin(tx, user.email)) {
				return { success: false, error: SELF_APPROVAL_ERROR };
			}
			if (isAdminOrHR(user)) {
				isSoleAdminSelfFallback = true;
			} else {
				return {
					success: false,
					error: 'You cannot approve or decline your own leave application'
				};
			}
		}

		const isStage2 = app.approvalStage === 'pending_hr';
		if (!isSoleAdminSelfFallback) {
			if (isStage2) {
				if (!isHR) {
					return {
						success: false,
						error: 'This application is awaiting final HR sign-off and can only be processed by HR'
					};
				}
			} else if (!isPrimarySup && !isActing) {
				return {
					success: false,
					error: 'Only the assigned supervisor (or active acting supervisor) can process this application'
				};
			}
		}

		if (decision === 'decline' && comment.trim().length < 5) {
			return {
				success: false,
				error: 'Please provide a brief reason (minimum 5 characters) when declining a leave application'
			};
		}

		const cfg = await getConfigMap(tx);
		const isSpecialized = (
			[LEAVE_TYPES.STUDY, LEAVE_TYPES.MATERNITY, LEAVE_TYPES.PATERNITY] as string[]
		).includes(app.leaveType);
		const requiresDual =
			isFeatureEnabled(cfg, 'feature_multi_tier_approval') &&
			(Boolean(app.requiresDualApproval) || Number(app.duration) > 5 || isSpecialized);

		const isSupOnly = (isPrimarySup || isActing) && !isHR && !isSoleAdminSelfFallback;
		const isStage1 = !app.approvalStage || app.approvalStage === 'pending_supervisor';
		const hrEmails = await getHREmails(tx);

		if (decision === 'approve' && requiresDual && isSupOnly && isStage1) {
			const supApproval = {
				approvedBy: user.email + (isActing ? ' (Acting Supervisor)' : ''),
				approvedAt: new Date().toISOString(),
				comment: comment || ''
			};
			const combinedComment = [
				app.comment,
				`Supervisor Approved: ${comment || 'Recommended for HR sign-off'}`
			]
				.filter(Boolean)
				.join(' | ');

			await tx
				.update(leaveApplications)
				.set({
					approvalStage: 'pending_hr',
					supervisorApprovalJson: supApproval,
					comment: combinedComment
				})
				.where(eq(leaveApplications.id, app.id));

			await insertAuditLog(
				'SUPERVISOR_ENDORSE_LEAVE',
				user.email,
				{ applicationId: appId, nextStage: 'pending_hr' },
				tx
			);

			return {
				success: true,
				data: {
					id: appId,
					applicationId: appId,
					status: LEAVE_STATUS.PENDING,
					approvalStage: 'pending_hr'
				},
				message: 'Application endorsed by supervisor. Forwarded to HR for final sign-off.',
				_hook: {
					stage1Only: true,
					newStatus: LEAVE_STATUS.PENDING,
					app: toNotificationApp(app),
					hrEmails,
					cfg
				}
			};
		}

		const newStatus = decision === 'approve' ? LEAVE_STATUS.APPROVED : LEAVE_STATUS.DECLINED;
		const newStage = newStatus === LEAVE_STATUS.APPROVED ? 'approved' : 'declined';
		const processedBy = user.email + (isActing ? ' (Acting Supervisor)' : '');
		const hrApproval =
			newStatus === LEAVE_STATUS.APPROVED && isHR
				? {
						approvedBy: user.email,
						approvedAt: new Date().toISOString(),
						comment: comment || ''
					}
				: parseJson<Record<string, unknown> | null>(app.hrApprovalJson, null);

		let appToDeduct = app;
		if (newStatus === LEAVE_STATUS.APPROVED) {
			// Lock staff row before re-checking balance & borrowing cap to prevent concurrent over-borrowing
			await tx
				.select({ id: staffTable.id })
				.from(staffTable)
				.where(sql`LOWER(${staffTable.email}) = LOWER(${app.email})`)
				.for('update');

			const isHourly = app.leaveMode === 'Hourly';
			const checkDuration = isHourly ? Number(app.hours || app.duration) : Number(app.duration);
			const balCheck = await checkLeaveBalance(
				app.email,
				app.leaveType,
				checkDuration,
				isHourly,
				tx,
				formatLocalDate(app.startDate)
			);
			if (!balCheck.success) {
				return balCheck;
			}
			const freshDeductions = (
				balCheck.data as {
					deductions: { annual: number; broughtForward: number; sick: number; compensation: number };
				}
			).deductions;
			appToDeduct = {
				...app,
				deductFromAnnual: freshDeductions.annual.toFixed(3),
				deductFromBroughtForward: freshDeductions.broughtForward.toFixed(3),
				deductFromSick: freshDeductions.sick.toFixed(3),
				deductFromCompensation: freshDeductions.compensation.toFixed(3)
			};
		}

		const trimmedComment = comment.trim();
		const finalComment =
			app.approvalStage === 'pending_hr' && app.comment
				? [app.comment, trimmedComment ? `HR ${newStatus}: ${trimmedComment}` : '']
						.filter(Boolean)
						.join(' | ')
				: trimmedComment || app.comment || '';

		await tx
			.update(leaveApplications)
			.set({
				status: newStatus,
				approvalStage: newStage,
				processedDate: new Date(),
				processedBy,
				comment: finalComment,
				hrApprovalJson: hrApproval,
				...(newStatus === LEAVE_STATUS.APPROVED
					? {
							deductFromAnnual: appToDeduct.deductFromAnnual,
							deductFromBroughtForward: appToDeduct.deductFromBroughtForward,
							deductFromSick: appToDeduct.deductFromSick,
							deductFromCompensation: appToDeduct.deductFromCompensation
						}
					: {})
			})
			.where(eq(leaveApplications.id, app.id));

		if (newStatus === LEAVE_STATUS.APPROVED) {
			await applyStaffLeaveDeductions(tx, appToDeduct);
		}

		await insertAuditLog(
			'PROCESS_APPLICATION',
			user.email,
			{
				applicationId: appId,
				decision,
				newStatus,
				applicant: app.email
			},
			tx
		);

		const notifyApp = toNotificationApp(app);
		notifyApp.processedBy = processedBy;
		notifyApp.comment = comment;

		return {
			success: true,
			data: {
				applicationId: appId,
				status: newStatus,
				approvalStage: newStage,
				processedBy
			},
			message: `Application ${decision}d successfully`,
			_hook: {
				stage1Only: false,
				newStatus,
				app: notifyApp,
				hrEmails,
				cfg
			}
		};
	});

	if (txResult.success && txResult._hook) {
		const hook = txResult._hook;
		const cfg = hook.cfg || {};
		delete txResult._hook;

		if (hook.stage1Only) {
			if (isFeatureEnabled(cfg, 'alert_hr_escalation')) {
				notifyHREndorsementRequired(hook.app, hook.hrEmails).catch(() => {});
			}
		} else {
			if (hook.newStatus === LEAVE_STATUS.APPROVED) {
				if (isFeatureEnabled(cfg, 'feature_calendar_sync')) {
					syncLeaveToCalendar(hook.app)
						.then((eventId) => {
							if (eventId) {
								db.update(leaveApplications)
									.set({ calendarEventId: eventId })
									.where(eq(leaveApplications.appId, hook.app.id))
									.catch(() => {});
							}
						})
						.catch(() => {});
				}

				if (isFeatureEnabled(cfg, 'feature_vacation_responder')) {
					configureVacationResponder(hook.app)
						.then((res) => {
							if (res.success) {
								db.update(leaveApplications)
									.set({ vacationResponderConfigured: true })
									.where(eq(leaveApplications.appId, hook.app.id))
									.catch(() => {});
							}
						})
						.catch(() => {});
				}

				if (isFeatureEnabled(cfg, 'alert_applicant_status')) {
					notifyApplicationApproved(hook.app).catch(() => {});
				}
			} else {
				if (isFeatureEnabled(cfg, 'alert_applicant_status')) {
					notifyApplicationDeclined(hook.app).catch(() => {});
				}
			}
			if (isFeatureEnabled(cfg, 'alert_hr_escalation')) {
				notifyHRDecision(hook.app, hook.newStatus, hook.hrEmails).catch(() => {});
			}
		}
	}

	return txResult;
}

export async function batchProcessDecisions(
	user: SessionUser,
	items: Array<{ appId: string; decision: 'approve' | 'decline'; comment?: string }>
): Promise<EngineResult> {
	if (!Array.isArray(items) || items.length === 0) {
		return { success: false, error: 'No items provided for batch processing' };
	}

	const results: Array<{ appId: string; success: boolean; status?: string; error?: string }> = [];
	for (const item of items) {
		const res = await processApplicationDecision(user, item.appId, item.decision, item.comment || '');
		results.push({
			appId: item.appId,
			success: res.success,
			status: (res.data as { status?: string } | undefined)?.status,
			error: res.error
		});
	}

	const succeeded = results.filter((r) => r.success).length;
	const failed = items.length - succeeded;
	if (succeeded === 0) {
		const firstError = results.find((r) => r.error)?.error;
		return {
			success: false,
			error: firstError
				? `All ${items.length} application(s) failed to process. First error: ${firstError}`
				: `All ${items.length} application(s) failed to process`,
			data: { results, total: items.length, succeeded, processed: succeeded, failed },
			message: `Processed ${succeeded} of ${items.length} applications`
		};
	}
	return {
		success: true,
		data: { results, total: items.length, succeeded, processed: succeeded, failed },
		message: `Processed ${succeeded} of ${items.length} applications`
	};
}

export async function cancelApplication(
	user: SessionUser,
	appId: string,
	reason = ''
): Promise<EngineResult> {
	const txResult = await withDbTransaction<
		EngineResult & { _wasApproved?: boolean; _app?: LeaveNotificationApplication; _cfg?: Record<string, string> }
	>(async (tx) => {
		const rows = await tx
			.select()
			.from(leaveApplications)
			.where(eq(leaveApplications.appId, appId))
			.for('update');
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };

		const isOwner = app.email.toLowerCase() === user.email.toLowerCase();
		if (!isOwner && !isAdminOrHR(user)) {
			return { success: false, error: 'You are not authorised to cancel this application' };
		}

		if (app.status !== LEAVE_STATUS.PENDING && app.status !== LEAVE_STATUS.APPROVED) {
			return {
				success: false,
				error: `Cannot cancel a ${app.status} application. Only Pending or Approved applications can be cancelled.`
			};
		}

		const wasApproved = app.status === LEAVE_STATUS.APPROVED;
		if (wasApproved) {
			const leaveEnd = parseLocalDate(app.endDate || app.startDate);
			const today = parseLocalDate(new Date())!;
			if (leaveEnd && today > leaveEnd) {
				return {
					success: false,
					error: 'Approved leave cannot be cancelled after the leave end date has passed'
				};
			}
		}

		const cancelReason =
			reason || (wasApproved ? 'Approved leave cancelled & balance restored' : 'Cancelled by applicant');

		await tx
			.update(leaveApplications)
			.set({
				status: 'Cancelled',
				approvalStage: 'cancelled',
				cancelledDate: new Date(),
				cancelledBy: user.email,
				cancelReason,
				comment: cancelReason
			})
			.where(eq(leaveApplications.id, app.id));

		if (wasApproved) {
			await rollbackStaffLeaveDeductions(tx, app);
		}

		await insertAuditLog(
			'CANCEL_APPLICATION',
			user.email,
			{ applicationId: appId, applicant: app.email, wasApproved, reason: cancelReason },
			tx
		);

		const cfg = await getConfigMap(tx);

		return {
			success: true,
			data: {
				applicationId: appId,
				status: LEAVE_STATUS.CANCELLED,
				wasApproved,
				balanceRestored: wasApproved
			},
			message: wasApproved
				? 'Approved application cancelled and leave balances restored successfully'
				: 'Application cancelled successfully',
			_wasApproved: wasApproved,
			_app: toNotificationApp(app),
			_cfg: cfg
		};
	});

	if (txResult.success && txResult._wasApproved && txResult._app) {
		const cfg = txResult._cfg || {};
		if (isFeatureEnabled(cfg, 'feature_calendar_sync')) {
			removeLeaveFromCalendar(txResult._app.calendarEventId).catch(() => {});
		}
		if (isFeatureEnabled(cfg, 'feature_vacation_responder')) {
			disableVacationResponder(txResult._app.email).catch(() => {});
		}
	}
	delete txResult._wasApproved;
	delete txResult._app;
	delete txResult._cfg;

	return txResult;
}

export async function amendLeaveDates(
	user: SessionUser,
	appId: string,
	newStartDate: string,
	newEndDate: string,
	reason = ''
): Promise<EngineResult> {
	const start = parseLocalDate(newStartDate);
	const end = parseLocalDate(newEndDate);
	if (!start || !end || start > end) {
		return { success: false, error: 'Invalid amendment date range' };
	}
	const startStr = formatLocalDate(start);
	const endStr = formatLocalDate(end);

	return withDbTransaction<EngineResult>(async (tx) => {
		const rows = await tx
			.select()
			.from(leaveApplications)
			.where(eq(leaveApplications.appId, appId))
			.for('update');
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };
		if (app.status !== LEAVE_STATUS.APPROVED) {
			return { success: false, error: 'Only Approved leave applications can be amended' };
		}

		const existingEnd = parseLocalDate(app.endDate || app.startDate);
		const today = parseLocalDate(new Date())!;
		if (existingEnd && today > existingEnd) {
			return {
				success: false,
				error: 'Approved leave cannot be amended after the leave end date has passed'
			};
		}

		const isOwner = app.email.toLowerCase() === user.email.toLowerCase();
		const isSup =
			Boolean(app.supervisorEmail) &&
			app.supervisorEmail!.toLowerCase() === user.email.toLowerCase();
		const isActing = await isActiveActingSupervisorFor(tx, app.supervisorEmail, user.email);
		if (!isOwner && !isSup && !isActing && !isAdminOrHR(user)) {
			return { success: false, error: 'You are not authorized to amend this application' };
		}

		// Lock staff row before overlap/balance checks
		const staffRows = await tx
			.select()
			.from(staffTable)
			.where(sql`LOWER(${staffTable.email}) = LOWER(${app.email})`)
			.for('update');
		const staff = staffRows[0];
		if (!staff) return { success: false, error: 'Staff record not found' };

		const cfg = await getConfigMap(tx);
		if (!allowsBackdating(app.leaveType, user) && start < today) {
			return { success: false, error: 'Amended start date cannot be in the past' };
		}

		const overlaps = await tx
			.select({
				appId: leaveApplications.appId,
				status: leaveApplications.status,
				startDate: leaveApplications.startDate,
				endDate: leaveApplications.endDate
			})
			.from(leaveApplications)
			.where(
				and(
					ne(leaveApplications.appId, appId),
					sql`LOWER(${leaveApplications.email}) = LOWER(${app.email})`,
					inArray(leaveApplications.status, ['Pending', 'Approved']),
					lte(leaveApplications.startDate, endStr),
					gte(leaveApplications.endDate, startStr)
				)
			)
			.for('update');
		if (overlaps.length > 0) {
			const ex = overlaps[0];
			return {
				success: false,
				error: `Amended dates overlap with existing ${ex.status} application (${ex.appId}) from ${formatLocalDate(ex.startDate)} to ${formatLocalDate(ex.endDate)}`
			};
		}

		const blackouts = await tx
			.select()
			.from(blackoutPeriods)
			.where(
				and(
					lte(blackoutPeriods.startDate, endStr),
					gte(blackoutPeriods.endDate, startStr),
					or(
						sql`LOWER(${blackoutPeriods.department}) = 'all'`,
						sql`LOWER(${blackoutPeriods.department}) = LOWER(${staff.department})`
					)
				)
			);
		if (
			blackouts.length > 0 &&
			isFeatureEnabled(cfg, 'feature_blackout_periods') &&
			!isAdminOrHR(user)
		) {
			const strict = blackouts.find((b) => b.severity === 'strict');
			if (strict) {
				return {
					success: false,
					error: `Amendment blocked: Requested dates fall during a strict company blackout period: "${strict.name}" (${strict.reason || 'Operational peak period'})`
				};
			}
		}

		const customHolidays = await loadCustomHolidayMap(tx);
		const isHourly = app.leaveMode === 'Hourly';
		const calc = computeBusinessDays(start, end, customHolidays);
		let newDuration = Number(app.duration);
		let newCalendarDays = Number(app.calendarDays || 0);

		if (isHourly) {
			if (calc.businessDays < 1) {
				return { success: false, error: 'Hourly leave cannot be amended onto weekends or public holidays' };
			}
		} else {
			const isCalendarLeave = usesCalendarDays(app.leaveType);
			newDuration = isCalendarLeave ? calc.calendarDays : calc.businessDays;
			newCalendarDays = calc.calendarDays;
			if (newDuration < LEAVE_POLICY.MIN_LEAVE_DURATION) {
				return { success: false, error: 'Amended date range has no working business days' };
			}
		}

		if (app.leaveType === LEAVE_TYPES.MATERNITY && newDuration > 90) {
			return { success: false, error: 'Maternity leave cannot exceed 90 calendar days per occurrence' };
		}
		if (app.leaveType === LEAVE_TYPES.PATERNITY && newDuration > 14) {
			return { success: false, error: 'Paternity leave cannot exceed 14 calendar days per occurrence' };
		}
		if (app.leaveType === LEAVE_TYPES.COMPASSIONATE && newDuration > 5) {
			return { success: false, error: 'Compassionate leave cannot exceed 5 working days per occurrence' };
		}

		const requiresDual =
			isFeatureEnabled(cfg, 'feature_multi_tier_approval') &&
			!app.requiresDualApproval &&
			newDuration > 5;
		if (requiresDual && !isAdminOrHR(user)) {
			return {
				success: false,
				error: 'Amendments extending leave beyond 5 business days require HR/Admin approval'
			};
		}

		const oldDuration = Number(app.duration);
		const diff = round3(newDuration - oldDuration);

		if (diff > 0) {
			const balCheck = await checkLeaveBalance(app.email, app.leaveType, diff, false, tx, startStr);
			if (!balCheck.success) return balCheck;
			const extra = (balCheck.data as { deductions: { annual: number; broughtForward: number; sick: number; compensation: number } }).deductions;

			const deltaApp = {
				...app,
				deductFromAnnual: extra.annual.toFixed(3),
				deductFromBroughtForward: extra.broughtForward.toFixed(3),
				deductFromSick: extra.sick.toFixed(3),
				deductFromCompensation: extra.compensation.toFixed(3)
			} as LeaveApplicationRow;

			await applyStaffLeaveDeductions(tx, deltaApp);

			await tx
				.update(leaveApplications)
				.set({
					deductFromAnnual: round3(Number(app.deductFromAnnual || 0) + extra.annual).toFixed(3),
					deductFromBroughtForward: round3(Number(app.deductFromBroughtForward || 0) + extra.broughtForward).toFixed(3),
					deductFromSick: round3(Number(app.deductFromSick || 0) + extra.sick).toFixed(3),
					deductFromCompensation: round3(Number(app.deductFromCompensation || 0) + extra.compensation).toFixed(3)
				})
				.where(eq(leaveApplications.id, app.id));
		} else if (diff < 0) {
			await rollbackStaffLeaveDeductions(tx, app, Math.abs(diff));
		}

		const metadata = parseJson<Record<string, unknown>>(app.metadataJson, {});
		const amendments = Array.isArray(metadata.amendments) ? metadata.amendments : [];
		amendments.push({
			amendedAt: new Date().toISOString(),
			amendedBy: user.email,
			oldStartDate: formatLocalDate(app.startDate),
			oldEndDate: formatLocalDate(app.endDate),
			oldDuration,
			newStartDate: startStr,
			newEndDate: endStr,
			newDuration,
			dayDifference: diff,
			reason: reason || 'Leave dates amended'
		});
		metadata.amendments = amendments;

		await tx
			.update(leaveApplications)
			.set({
				startDate: startStr,
				endDate: endStr,
				duration: newDuration.toFixed(3),
				calendarDays: newCalendarDays.toFixed(3),
				...(requiresDual ? { requiresDualApproval: true } : {}),
				metadataJson: metadata
			})
			.where(eq(leaveApplications.id, app.id));

		await insertAuditLog(
			'AMEND_LEAVE_DATES',
			user.email,
			{ applicationId: appId, oldDuration, newDuration, newStartDate: startStr, newEndDate: endStr },
			tx
		);

		return {
			success: true,
			data: {
				applicationId: appId,
				startDate: startStr,
				endDate: endStr,
				duration: newDuration,
				dayDifference: diff
			},
			message: 'Leave dates amended successfully'
		};
	});
}

// =============================================
// 4. QUERIES & CLASH CHECK
// =============================================

async function getActiveDelegatedSupervisorEmails(
	executor: DbExecutor,
	actorEmail: string
): Promise<string[]> {
	const today = parseLocalDate(new Date())!;
	const delegatedSupervisors = await executor
		.select({
			email: staffTable.email,
			actingSupervisorStartDate: staffTable.actingSupervisorStartDate,
			actingSupervisorEndDate: staffTable.actingSupervisorEndDate
		})
		.from(staffTable)
		.where(
			and(
				eq(staffTable.active, true),
				eq(staffTable.actingSupervisorActive, true),
				sql`LOWER(${staffTable.actingSupervisorEmail}) = LOWER(${actorEmail})`
			)
		);

	return delegatedSupervisors
		.filter((s) => {
			const start = parseLocalDate(s.actingSupervisorStartDate);
			const end = parseLocalDate(s.actingSupervisorEndDate);
			return Boolean(start && end && today >= start && today <= end);
		})
		.map((s) => String(s.email).toLowerCase().trim());
}

export async function getPendingApplications(user: SessionUser): Promise<EngineResult> {
	const actorEmail = user.email.toLowerCase().trim();
	const delegatedEmails = await getActiveDelegatedSupervisorEmails(db, user.email);
	const isSup = isSupervisorOrAbove(user);
	const isHR = user.role === 'hr';

	const allowedSupervisorEmails = new Set<string>(delegatedEmails);
	if (isSup) {
		allowedSupervisorEmails.add(actorEmail);
	}

	if (!isHR && allowedSupervisorEmails.size === 0) {
		return { success: true, data: [] };
	}

	const soleAdminSelfFallback =
		isAdminOrHR(user) && !(await hasOtherActiveHrOrAdmin(db, user.email));

	const rows = await db
		.select()
		.from(leaveApplications)
		.where(eq(leaveApplications.status, 'Pending'))
		.orderBy(asc(leaveApplications.createdAt));

	const visible = rows.filter((app) => {
		const appEmail = String(app.email || '').toLowerCase().trim();
		if (appEmail === actorEmail) {
			return soleAdminSelfFallback;
		}
		const stage = app.approvalStage;
		if (stage === 'pending_hr') {
			return isHR;
		}
		const isSupStage = !stage || stage === 'pending_single' || stage === 'pending_supervisor';
		if (!isSupStage) return false;
		const supEmail = String(app.supervisorEmail || '').toLowerCase().trim();
		return Boolean(supEmail && allowedSupervisorEmails.has(supEmail));
	});

	return { success: true, data: visible.map(mapApplicationDto) };
}

export async function getMyApplications(
	user: SessionUser,
	filters: { status?: string; leaveType?: string } = {}
): Promise<EngineResult> {
	const conditions = [sql`LOWER(${leaveApplications.email}) = LOWER(${user.email})`];
	if (filters.status) conditions.push(eq(leaveApplications.status, filters.status));
	if (filters.leaveType) conditions.push(eq(leaveApplications.leaveType, filters.leaveType));

	const rows = await db
		.select()
		.from(leaveApplications)
		.where(and(...conditions))
		.orderBy(desc(leaveApplications.createdAt));
	return { success: true, data: rows.map(mapApplicationDto) };
}

export interface ApplicationListFilters {
	status?: string;
	department?: string;
	email?: string;
	year?: number;
	limit?: number;
}

function isSessionUserArg(val: unknown): val is SessionUser {
	return (
		Boolean(val) &&
		typeof val === 'object' &&
		'id' in (val as Record<string, unknown>) &&
		'role' in (val as Record<string, unknown>)
	);
}

export async function getAllApplications(filters?: ApplicationListFilters): Promise<EngineResult>;
export async function getAllApplications(
	user: SessionUser,
	filters?: ApplicationListFilters
): Promise<EngineResult>;
export async function getAllApplications(
	userOrFilters?: SessionUser | ApplicationListFilters,
	maybeFilters?: ApplicationListFilters
): Promise<EngineResult> {
	const filters: ApplicationListFilters = isSessionUserArg(userOrFilters)
		? (maybeFilters ?? {})
		: (userOrFilters ?? {});
	const conditions = [];
	if (filters.status) conditions.push(eq(leaveApplications.status, filters.status));
	if (filters.department) {
		conditions.push(sql`LOWER(${leaveApplications.department}) = LOWER(${filters.department})`);
	}
	if (filters.email) {
		conditions.push(sql`LOWER(${leaveApplications.email}) = LOWER(${filters.email})`);
	}

	const yearNum = filters.year != null ? Number(filters.year) : NaN;
	const hasValidYear = Number.isInteger(yearNum) && yearNum >= 1000 && yearNum <= 9999;
	if (hasValidYear) {
		const yearStart = `${yearNum}-01-01`;
		const yearEnd = `${yearNum}-12-31`;
		conditions.push(
			or(
				and(gte(leaveApplications.startDate, yearStart), lte(leaveApplications.startDate, yearEnd)),
				and(
					isNull(leaveApplications.startDate),
					gte(leaveApplications.dateApplied, yearStart),
					lte(leaveApplications.dateApplied, yearEnd)
				)
			)!
		);
	}

	const defaultLimit = hasValidYear ? 1000 : 200;
	const parsedLimit = Number(filters.limit ?? defaultLimit);
	const limit = Number.isFinite(parsedLimit)
		? Math.min(Math.max(Math.floor(parsedLimit), 1), 5000)
		: defaultLimit;
	const rows = await db
		.select()
		.from(leaveApplications)
		.where(conditions.length > 0 ? and(...conditions) : undefined)
		.orderBy(desc(leaveApplications.createdAt))
		.limit(limit);
	return { success: true, data: rows.map(mapApplicationDto) };
}

export async function checkTeamLeaveClashes(
	department: string,
	startDate: string,
	endDate: string,
	excludeAppId?: string
): Promise<EngineResult> {
	if (!startDate || !endDate) return { success: true, data: { clashes: [], clashCount: 0 } };

	const conditions = [
		sql`LOWER(${leaveApplications.department}) = LOWER(${department})`,
		inArray(leaveApplications.status, ['Pending', 'Approved']),
		lte(leaveApplications.startDate, endDate),
		gte(leaveApplications.endDate, startDate)
	];
	if (excludeAppId) {
		conditions.push(ne(leaveApplications.appId, excludeAppId));
	}

	const rows = await db
		.select()
		.from(leaveApplications)
		.where(and(...conditions))
		.orderBy(asc(leaveApplications.startDate));

	const clashes = rows.map((r) => ({
		id: r.appId,
		name: r.name,
		email: r.email,
		department: r.department,
		leaveType: r.leaveType,
		startDate: formatLocalDate(r.startDate),
		endDate: formatLocalDate(r.endDate),
		duration: Number(r.duration),
		status: r.status
	}));

	return {
		success: true,
		data: {
			clashes,
			clashCount: clashes.length
		}
	};
}

// =============================================
// 5. HANDOVER REQUESTS & TASKS
// =============================================

export async function getMyHandoverRequests(user: SessionUser): Promise<EngineResult> {
	const rows = await db
		.select()
		.from(leaveApplications)
		.where(
			and(
				sql`LOWER(${leaveApplications.handoverEmail}) = LOWER(${user.email})`,
				inArray(leaveApplications.status, ['Pending', 'Approved'])
			)
		)
		.orderBy(asc(leaveApplications.startDate));

	return {
		success: true,
		data: rows.map((r) => ({
			id: r.appId,
			applicationId: r.appId,
			name: r.name,
			email: r.email,
			applicantName: r.name,
			applicantEmail: r.email,
			department: r.department,
			leaveType: r.leaveType,
			startDate: formatLocalDate(r.startDate),
			endDate: formatLocalDate(r.endDate),
			duration: Number(r.duration),
			status: r.status,
			handoverStatus: r.handoverStatus || 'Pending',
			handoverNotes: r.handoverNotes || '',
			handoverTasks: parseJson<unknown[]>(r.handoverTasksJson, [])
		}))
	};
}

export async function respondToHandover(
	user: SessionUser,
	appId: string,
	decision: 'accept' | 'decline',
	notes = ''
): Promise<EngineResult> {
	const accepted = decision === 'accept';
	const newHandoverStatus = accepted ? 'Accepted' : 'Declined';

	const txResult = await withDbTransaction<
		EngineResult & { _app?: LeaveNotificationApplication; _cfg?: Record<string, string> }
	>(async (tx) => {
		const cfg = await getConfigMap(tx);
		if (!isFeatureEnabled(cfg, 'feature_handover_tasks')) {
			return { success: false, error: 'Handover tasks are currently disabled by policy' };
		}

		const rows = await tx
			.select()
			.from(leaveApplications)
			.where(eq(leaveApplications.appId, appId))
			.for('update');
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };

		const isDesignated =
			Boolean(app.handoverEmail) &&
			app.handoverEmail!.toLowerCase().trim() === user.email.toLowerCase().trim();
		if (!isDesignated && !isAdminOrHR(user)) {
			return { success: false, error: 'You are not the designated handover colleague for this application' };
		}

		const metadata = parseJson<Record<string, unknown>>(app.metadataJson, {});
		metadata.handoverResponse = {
			decision: newHandoverStatus,
			respondedBy: user.email,
			timestamp: new Date().toISOString(),
			notes: notes.trim()
		};

		await tx
			.update(leaveApplications)
			.set({ handoverStatus: newHandoverStatus, metadataJson: metadata })
			.where(eq(leaveApplications.id, app.id));

		await insertAuditLog(
			'HANDOVER_RESPONSE',
			user.email,
			{ applicationId: appId, decision: newHandoverStatus, notes: notes.trim() },
			tx
		);

		return {
			success: true,
			data: { applicationId: appId, handoverStatus: newHandoverStatus },
			message: accepted ? 'Handover coverage accepted successfully' : 'Handover coverage declined',
			_app: toNotificationApp(app),
			_cfg: cfg
		};
	});

	if (txResult.success && txResult._app) {
		const cfg = txResult._cfg || {};
		if (isFeatureEnabled(cfg, 'alert_handover_assignment')) {
			notifyHandoverResponded(txResult._app, accepted, notes).catch(() => {});
		}
		delete txResult._app;
		delete txResult._cfg;
	}

	return txResult;
}

export async function toggleHandoverTask(
	user: SessionUser,
	appId: string,
	taskId: string,
	completed: boolean
): Promise<EngineResult> {
	return withDbTransaction<EngineResult>(async (tx) => {
		const cfg = await getConfigMap(tx);
		if (!isFeatureEnabled(cfg, 'feature_handover_tasks')) {
			return { success: false, error: 'Handover tasks are currently disabled by policy' };
		}

		const rows = await tx
			.select()
			.from(leaveApplications)
			.where(eq(leaveApplications.appId, appId))
			.for('update');
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };

		const isApplicant = app.email.toLowerCase() === user.email.toLowerCase();
		const isHandover =
			Boolean(app.handoverEmail) && app.handoverEmail!.toLowerCase() === user.email.toLowerCase();
		if (!isApplicant && !isHandover && !isAdminOrHR(user)) {
			return { success: false, error: 'Not authorized to update tasks for this application' };
		}

		const tasks = parseJson<
			Array<{ id: string; task: string; title?: string; completed: boolean; completedAt?: string | null; completedBy?: string | null }>
		>(app.handoverTasksJson, []);
		const target = tasks.find((t) => t.id === taskId);
		if (!target) return { success: false, error: 'Task not found' };

		target.completed = Boolean(completed);
		target.completedAt = target.completed ? new Date().toISOString() : null;
		target.completedBy = target.completed ? user.email : null;

		await tx
			.update(leaveApplications)
			.set({ handoverTasksJson: tasks })
			.where(eq(leaveApplications.id, app.id));

		return {
			success: true,
			data: { taskId, completed: target.completed, tasks, handoverTasks: tasks },
			message: 'Task status updated'
		};
	});
}

// =============================================
// 6. COMPENSATION (TOIL) CLAIMS & AWARDS
// =============================================

export async function submitCompensationClaim(
	user: SessionUser,
	payload: { dateWorked: string; hoursWorked: number; reason: string; location?: string }
): Promise<EngineResult> {
	const cfg = await getConfigMap();
	if (!isFeatureEnabled(cfg, 'feature_compensation_leave')) {
		return { success: false, error: 'Compensation leave / TOIL claims are currently disabled by policy' };
	}

	if (isSuperAdminEmail(user.email)) {
		return { success: false, error: SUPER_ADMIN_LEAVE_INELIGIBLE_ERROR };
	}
	const staffRows = await db
		.select({ eligibleForLeave: staffTable.eligibleForLeave, active: staffTable.active })
		.from(staffTable)
		.where(and(eq(staffTable.id, user.id), eq(staffTable.active, true)))
		.limit(1);
	if (staffRows[0] && !staffRows[0].eligibleForLeave) {
		return { success: false, error: 'You are not eligible for leave or TOIL accrual' };
	}
	if (!staffRows[0] && user.eligibleForLeave === false) {
		return { success: false, error: 'You are not eligible for leave or TOIL accrual' };
	}

	const worked = parseLocalDate(payload.dateWorked);
	const today = parseLocalDate(new Date())!;
	if (!worked) return { success: false, error: 'Valid date worked is required' };
	if (worked > today) return { success: false, error: 'Date worked cannot be in the future' };

	const hours = Number(payload.hoursWorked);
	if (isNaN(hours) || hours <= 0) return { success: false, error: 'Hours worked must be greater than 0' };
	if (!payload.reason || !payload.reason.trim()) {
		return { success: false, error: 'Reason for overtime/weekend duty is required' };
	}

	const daysEarned = hours >= 8 ? 1.0 : hours >= 4 ? 0.5 : round2(hours / 8);
	let supervisorEmail = user.supervisorEmail || '';
	if (
		supervisorEmail &&
		(supervisorEmail.toLowerCase().trim() === user.email.toLowerCase().trim() ||
			supervisorEmail.toLowerCase().trim() === user.name.toLowerCase().trim())
	) {
		const escalated = await resolveEscalationSupervisor(db, user.email);
		supervisorEmail = escalated?.email || '';
	}

	const claimId = `TOIL-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
	await db.insert(compensationClaims).values({
		claimId,
		staffId: user.id,
		email: user.email,
		name: user.name,
		department: user.department,
		dateWorked: formatLocalDate(worked),
		hoursWorked: hours.toFixed(3),
		daysEarned: daysEarned.toFixed(3),
		reason: payload.reason.trim(),
		location: payload.location?.trim() || null,
		supervisorEmail: supervisorEmail || null,
		status: 'Pending'
	});

	await insertAuditLog('SUBMIT_COMPENSATION_CLAIM', user.email, {
		claimId,
		dateWorked: formatLocalDate(worked),
		hoursWorked: hours,
		daysEarned
	});

	return {
		success: true,
		data: { claimId, daysEarned, status: LEAVE_STATUS.PENDING },
		message: `Compensation leave claim for ${daysEarned} day(s) submitted successfully`
	};
}

export async function getCompensationClaims(
	user: SessionUser,
	scope: 'mine' | 'pending' | 'all' = 'mine'
): Promise<EngineResult> {
	let rows: CompensationClaimRow[];
	if (scope === 'all' && isAdminOrHR(user)) {
		rows = await db
			.select()
			.from(compensationClaims)
			.orderBy(desc(compensationClaims.dateSubmitted));
	} else if (scope === 'pending') {
		const actorEmail = user.email.toLowerCase().trim();
		const delegatedEmails = await getActiveDelegatedSupervisorEmails(db, user.email);
		const allowedSupervisorEmails = new Set<string>(delegatedEmails);
		if (isSupervisorOrAbove(user)) {
			allowedSupervisorEmails.add(actorEmail);
		}
		if (allowedSupervisorEmails.size === 0) {
			rows = [];
		} else {
			const soleAdminSelfFallback =
				isAdminOrHR(user) && !(await hasOtherActiveHrOrAdmin(db, user.email));
			const pendingRows = await db
				.select()
				.from(compensationClaims)
				.where(eq(compensationClaims.status, 'Pending'))
				.orderBy(asc(compensationClaims.dateSubmitted));
			rows = pendingRows.filter((c) => {
				const claimEmail = String(c.email || '').toLowerCase().trim();
				if (claimEmail === actorEmail) {
					return soleAdminSelfFallback;
				}
				const supEmail = String(c.supervisorEmail || '').toLowerCase().trim();
				return Boolean(supEmail && allowedSupervisorEmails.has(supEmail));
			});
		}
	} else {
		rows = await db
			.select()
			.from(compensationClaims)
			.where(sql`LOWER(${compensationClaims.email}) = LOWER(${user.email})`)
			.orderBy(desc(compensationClaims.dateSubmitted));
	}

	return {
		success: true,
		data: rows.map((r) => {
			const submittedDate = r.dateSubmitted ? new Date(r.dateSubmitted) : null;
			const processedDate = r.processedDate ? new Date(r.processedDate) : null;
			return {
				id: r.claimId,
				claimId: r.claimId,
				email: r.email,
				name: r.name,
				department: r.department,
				dateWorked: formatLocalDate(r.dateWorked),
				hoursWorked: Number(r.hoursWorked),
				daysEarned: Number(r.daysEarned),
				reason: r.reason,
				location: r.location,
				supervisorEmail: r.supervisorEmail,
				status: r.status,
				dateSubmitted:
					submittedDate && !Number.isNaN(submittedDate.getTime())
						? submittedDate.toISOString()
						: new Date().toISOString(),
				processedDate:
					processedDate && !Number.isNaN(processedDate.getTime())
						? processedDate.toISOString()
						: null,
				processedBy: r.processedBy,
				comment: r.comment
			};
		})
	};
}

async function applyCompensationDeficitOffset(
	tx: DbTransaction,
	staff: StaffRow,
	daysToAdd: number,
	note: string
): Promise<{ offset: number; newCompBalance: number }> {
	let compBal = round3(Number(staff.compBalance || 0) + daysToAdd);
	let compUsed = round3(Number(staff.compUsed || 0));
	let usedYtd = round3(Number(staff.usedYearToDate || 0));
	let priorCarried = Number(staff.annualDeficitInitialCarried || 0);
	let fromYear = staff.annualDeficitFromYear;

	const netBefore = round3(Number(staff.accruedYearToDate || 0) - usedYtd + (fromYear ? priorCarried : 0));
	let offset = 0;

	if (netBefore < 0 && compBal > 0) {
		offset = round3(Math.min(compBal, Math.abs(netBefore)));
		compBal = round3(compBal - offset);
		compUsed = round3(compUsed + offset);

		let rem = offset;
		if (fromYear && priorCarried < 0) {
			const coverPrior = round3(Math.min(rem, Math.abs(priorCarried)));
			priorCarried = round3(priorCarried + coverPrior);
			rem = round3(rem - coverPrior);
			if (Math.abs(priorCarried) < 0.001) {
				priorCarried = 0;
				fromYear = null;
			}
		}
		if (rem > 0) {
			usedYtd = round3(Math.max(0, usedYtd - rem));
		}

		const netAfter = round3(Number(staff.accruedYearToDate || 0) - usedYtd + (fromYear ? priorCarried : 0));
		const history = parseJson<unknown[]>(staff.annualDeficitRecoveryJson, []);
		history.push({
			date: formatLocalDate(new Date()),
			amount: offset,
			remainingDeficit: Math.min(0, netAfter),
			source: 'CompensationLeave',
			note
		});

		await tx
			.update(staffTable)
			.set({
				compBalance: compBal.toFixed(3),
				compUsed: compUsed.toFixed(3),
				compEarnedYtd: round3(Number(staff.compEarnedYtd || 0) + daysToAdd).toFixed(3),
				compLastCredited: new Date(),
				usedYearToDate: usedYtd.toFixed(3),
				availableBalance: Math.max(0, netAfter).toFixed(3),
				annualDeficitAmount: Math.min(0, netAfter).toFixed(3),
				annualDeficitInitialCarried: priorCarried.toFixed(3),
				annualDeficitFromYear: fromYear,
				annualDeficitRecoveryJson: history
			})
			.where(eq(staffTable.id, staff.id));
	} else {
		await tx
			.update(staffTable)
			.set({
				compBalance: compBal.toFixed(3),
				compEarnedYtd: round3(Number(staff.compEarnedYtd || 0) + daysToAdd).toFixed(3),
				compLastCredited: new Date()
			})
			.where(eq(staffTable.id, staff.id));
	}

	return { offset, newCompBalance: compBal };
}

export async function processCompensationClaim(
	user: SessionUser,
	claimId: string,
	decision: 'approve' | 'decline',
	comment = ''
): Promise<EngineResult> {
	return withDbTransaction<EngineResult>(async (tx) => {
		const cfg = await getConfigMap(tx);
		if (!isFeatureEnabled(cfg, 'feature_compensation_leave')) {
			return { success: false, error: 'Compensation leave / TOIL claims are currently disabled by policy' };
		}

		const rows = await tx
			.select()
			.from(compensationClaims)
			.where(eq(compensationClaims.claimId, claimId))
			.for('update');
		const claim = rows[0];
		if (!claim) return { success: false, error: 'Compensation claim not found' };
		if (claim.status !== LEAVE_STATUS.PENDING) {
			return { success: false, error: 'Claim is already processed' };
		}

		const actorEmail = user.email.toLowerCase().trim();
		const claimEmail = claim.email.toLowerCase().trim();
		const isSelf = claimEmail === actorEmail;
		const isSup =
			Boolean(claim.supervisorEmail) &&
			claim.supervisorEmail!.toLowerCase().trim() === actorEmail;
		const isActing = await isActiveActingSupervisorFor(tx, claim.supervisorEmail, user.email);

		if (isSelf) {
			if (await hasOtherActiveHrOrAdmin(tx, user.email)) {
				return { success: false, error: SELF_APPROVAL_ERROR };
			}
			if (!isAdminOrHR(user)) {
				return {
					success: false,
					error: 'You cannot approve or decline your own compensation claim'
				};
			}
		} else if (!isSup && !isActing) {
			return {
				success: false,
				error: 'Only the assigned supervisor (or active acting supervisor) can process this compensation claim'
			};
		}

		const approved = decision === 'approve';
		const newStatus = approved ? LEAVE_STATUS.APPROVED : LEAVE_STATUS.DECLINED;

		await tx
			.update(compensationClaims)
			.set({
				status: newStatus,
				processedDate: new Date(),
				processedBy: user.email,
				comment: comment || ''
			})
			.where(eq(compensationClaims.id, claim.id));

		let deficitOffset = 0;
		if (approved) {
			const staffRows = await tx
				.select()
				.from(staffTable)
				.where(sql`LOWER(${staffTable.email}) = LOWER(${claim.email})`)
				.for('update');
			const staff = staffRows[0];
			if (staff) {
				const offsetRes = await applyCompensationDeficitOffset(
					tx,
					staff,
					Number(claim.daysEarned),
					`TOIL claim ${claim.claimId} applied to annual deficit`
				);
				deficitOffset = offsetRes.offset;

				await tx.insert(compensationAwards).values({
					awardId: `AWD-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
					staffId: staff.id,
					email: staff.email,
					claimId: claim.claimId,
					awardDate: formatLocalDate(new Date()),
					workDate: formatLocalDate(claim.dateWorked),
					hoursWorked: String(claim.hoursWorked),
					days: String(claim.daysEarned),
					reason: claim.reason,
					location: claim.location,
					awardedBy: user.email
				});
			}
		}

		await insertAuditLog(
			'PROCESS_COMPENSATION_CLAIM',
			user.email,
			{ claimId, decision, applicant: claim.email, daysEarned: claim.daysEarned, deficitOffset },
			tx
		);

		return {
			success: true,
			data: { claimId, status: newStatus, daysEarned: Number(claim.daysEarned), deficitOffset },
			message: `Claim ${decision}d successfully`
		};
	});
}

export async function awardCompensationLeave(
	user: SessionUser,
	payload: { email: string; days: number; reason: string; workDate?: string; hoursWorked?: number; location?: string }
): Promise<EngineResult> {
	if (!isAdminOrHR(user) && !isSupervisorOrAbove(user)) {
		return { success: false, error: 'Insufficient permissions' };
	}
	const cfg = await getConfigMap();
	if (!isFeatureEnabled(cfg, 'feature_compensation_leave')) {
		return { success: false, error: 'Compensation leave / TOIL is currently disabled by policy' };
	}
	const days = round3(Number(payload.days));
	if (!Number.isFinite(days) || days <= 0) return { success: false, error: 'Days must be greater than 0' };

	return withDbTransaction<EngineResult>(async (tx) => {
		const staffRows = await tx
			.select()
			.from(staffTable)
			.where(and(sql`LOWER(${staffTable.email}) = LOWER(${payload.email})`, eq(staffTable.active, true)))
			.for('update');
		const staff = staffRows[0];
		if (!staff) return { success: false, error: 'Staff member not found' };

		const awardId = `AWD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
		const res = await applyCompensationDeficitOffset(
			tx,
			staff,
			days,
			`Compensation award ${awardId}: ${payload.reason}`
		);

		await tx.insert(compensationAwards).values({
			awardId,
			staffId: staff.id,
			email: staff.email,
			awardDate: formatLocalDate(new Date()),
			workDate: payload.workDate ? formatLocalDate(payload.workDate) : null,
			hoursWorked: payload.hoursWorked != null ? Number(payload.hoursWorked).toFixed(3) : null,
			days: days.toFixed(3),
			reason: payload.reason,
			location: payload.location || null,
			awardedBy: user.email
		});

		await insertAuditLog(
			'AWARD_COMPENSATION_LEAVE',
			user.email,
			{ awardId, recipient: staff.email, days, deficitOffset: res.offset },
			tx
		);

		return {
			success: true,
			data: { awardId, days, newBalance: res.newCompBalance, deficitOffset: res.offset },
			message: `Awarded ${days} compensation day(s) to ${staff.name}`
		};
	});
}

export async function adjustCompensationLeave(
	user: SessionUser,
	payload: { email: string; newBalance: number; reason: string }
): Promise<EngineResult> {
	if (!isAdminOrHR(user)) {
		return { success: false, error: 'Only HR or Admin can manually adjust compensation balances' };
	}
	const targetBal = round3(Number(payload.newBalance));
	if (isNaN(targetBal) || targetBal < 0) {
		return { success: false, error: 'Balance cannot be negative' };
	}

	return withDbTransaction<EngineResult>(async (tx) => {
		const staffRows = await tx
			.select()
			.from(staffTable)
			.where(sql`LOWER(${staffTable.email}) = LOWER(${payload.email})`)
			.for('update');
		const staff = staffRows[0];
		if (!staff) return { success: false, error: 'Staff member not found' };

		await tx
			.update(staffTable)
			.set({ compBalance: targetBal.toFixed(3) })
			.where(eq(staffTable.id, staff.id));
		await insertAuditLog(
			'ADJUST_COMPENSATION_LEAVE',
			user.email,
			{ target: staff.email, oldBalance: staff.compBalance, newBalance: targetBal, reason: payload.reason },
			tx
		);

		return {
			success: true,
			data: { email: staff.email, newBalance: targetBal },
			message: 'Compensation balance adjusted'
		};
	});
}

// =============================================
// 7. STAFF MANAGEMENT & ACTING SUPERVISOR
// =============================================

export async function getAllStaff(includeInactive = false): Promise<EngineResult> {
	const rows = await db
		.select()
		.from(staffTable)
		.where(includeInactive ? undefined : eq(staffTable.active, true))
		.orderBy(asc(staffTable.name));
	const cfg = await getConfigMap();
	const sickAllocation = Number(cfg.sick_leave_allocation || LEAVE_POLICY.SICK_LEAVE);

	return {
		success: true,
		data: rows.map((s) => ({
			id: Number(s.id),
			email: s.email,
			name: s.name,
			role: normalizeRole(s.role),
			department: s.department,
			supervisorEmail: s.supervisorEmail,
			supervisorName: s.supervisorName,
			workingHoursPerDay: Number(s.workingHoursPerDay),
			joinDate: s.joinDate ? formatLocalDate(s.joinDate) : null,
			eligibleForLeave: isSuperAdminEmail(s.email) ? false : Boolean(s.eligibleForLeave),
			isSuperAdmin: isSuperAdminEmail(s.email),
			active: Boolean(s.active),
			balances: formatStaffBalances(s, sickAllocation)
		}))
	};
}

export async function createStaff(
	actor: SessionUser,
	payload: {
		email: string;
		name: string;
		role?: string;
		department?: string;
		supervisorEmail?: string;
		supervisorName?: string;
		workingHoursPerDay?: number;
		joinDate?: string;
		eligibleForLeave?: boolean;
		monthlyAccrualRate?: number;
		initialPassword?: string;
	}
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };
	const email = (payload.email || '').trim().toLowerCase();
	const name = (payload.name || '').trim();
	if (!email || !name) return { success: false, error: 'Email and name are required' };

	const existing = await db
		.select({ id: staffTable.id })
		.from(staffTable)
		.where(sql`LOWER(${staffTable.email}) = ${email}`)
		.limit(1);
	if (existing.length > 0) return { success: false, error: 'A staff member with this email already exists' };

	const defaultPw =
		payload.initialPassword || process.env.DEFAULT_IMPORTED_USER_PASSWORD || 'AgriLeave@2026!ChangeMe';
	const pwHash = await hashPassword(defaultPw);
	const today = new Date();
	const nextAccrual = formatLocalDate(new Date(today.getFullYear(), today.getMonth(), 1));
	const sickReset = `${today.getFullYear() + 1}-01-01`;
	const eligibleForLeave = isSuperAdminEmail(email)
		? false
		: payload.eligibleForLeave !== undefined
			? Boolean(payload.eligibleForLeave)
			: true;

	const insertRes = await db.insert(staffTable).values({
		email,
		name,
		role: normalizeRole(payload.role),
		department: payload.department || 'General',
		supervisorEmail: payload.supervisorEmail || null,
		supervisorName: payload.supervisorName || null,
		workingHoursPerDay: Number(payload.workingHoursPerDay || 8).toFixed(3),
		joinDate: payload.joinDate ? formatLocalDate(payload.joinDate) : formatLocalDate(today),
		eligibleForLeave,
		active: true,
		passwordHash: pwHash,
		mustChangePassword: true,
		monthlyAccrualRate: Number(payload.monthlyAccrualRate || 1.75).toFixed(3),
		nextAccrualDate: nextAccrual,
		sickResetDate: sickReset
	});
	const res = Array.isArray(insertRes) ? insertRes[0] : (insertRes as { insertId?: number } | undefined);

	await insertAuditLog('CREATE_STAFF', actor.email, { email, name, role: normalizeRole(payload.role) });
	return { success: true, data: { id: res?.insertId, email, name }, message: 'Staff member created' };
}

export async function updateStaff(
	actor: SessionUser,
	targetEmail: string,
	payload: {
		name?: string;
		role?: string;
		department?: string;
		supervisorEmail?: string | null;
		supervisorName?: string | null;
		workingHoursPerDay?: number;
		joinDate?: string | null;
		eligibleForLeave?: boolean;
		active?: boolean;
		monthlyAccrualRate?: number;
		accruedYearToDate?: number;
		usedYearToDate?: number;
		bfwDays?: number;
		bfwExpiryDate?: string | null;
		sickUsed?: number;
		compBalance?: number;
		annualDeficitAmount?: number;
		balanceAdjustmentReason?: string;
	}
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };

	if (payload.workingHoursPerDay !== undefined) {
		const whpd = Number(payload.workingHoursPerDay);
		if (!Number.isFinite(whpd) || whpd <= 0 || whpd > 24) {
			return { success: false, error: 'Working hours per day must be a finite number between 0 and 24' };
		}
	}
	if (payload.monthlyAccrualRate !== undefined) {
		const mar = Number(payload.monthlyAccrualRate);
		if (!Number.isFinite(mar) || mar < 0 || mar > 10) {
			return { success: false, error: 'Monthly accrual rate must be a finite non-negative number' };
		}
	}

	const nonNegFields: Array<[string, number | undefined]> = [
		['Accrued YTD', payload.accruedYearToDate],
		['Used YTD', payload.usedYearToDate],
		['Brought Forward (BFW)', payload.bfwDays],
		['Sick Used', payload.sickUsed],
		['TOIL Balance', payload.compBalance]
	];
	for (const [label, val] of nonNegFields) {
		if (val !== undefined && (!Number.isFinite(Number(val)) || Number(val) < 0 || Number(val) > 365)) {
			return { success: false, error: `${label} must be a valid number between 0 and 365` };
		}
	}
	if (payload.annualDeficitAmount !== undefined) {
		const def = Number(payload.annualDeficitAmount);
		if (!Number.isFinite(def) || def > 0 || def < -60) {
			return { success: false, error: 'Annual deficit must be 0 or a negative number (down to -60 days)' };
		}
	}

	const rows = await db
		.select()
		.from(staffTable)
		.where(sql`LOWER(${staffTable.email}) = LOWER(${targetEmail})`)
		.limit(1);
	const staff = rows[0];
	if (!staff) return { success: false, error: 'Staff member not found' };

	if (payload.active === false && actor.email.toLowerCase() === staff.email.toLowerCase()) {
		return { success: false, error: 'You cannot deactivate your own account' };
	}

	const curAccrued = round3(Number(staff.accruedYearToDate || 0));
	const curUsed = round3(Number(staff.usedYearToDate || 0));
	const curBfw = round3(Number(staff.bfwDays || 0));
	const curBfwExpiry = staff.bfwExpiryDate ? formatLocalDate(staff.bfwExpiryDate) : null;
	const curSickUsed = round3(Number(staff.sickUsed || 0));
	const curComp = round3(Number(staff.compBalance || 0));
	const curPriorDeficit =
		staff.annualDeficitFromYear != null
			? round3(Number(staff.annualDeficitInitialCarried || staff.annualDeficitAmount || 0))
			: 0;

	const nextAccrued = payload.accruedYearToDate !== undefined ? round3(Number(payload.accruedYearToDate)) : curAccrued;
	const nextUsed = payload.usedYearToDate !== undefined ? round3(Number(payload.usedYearToDate)) : curUsed;
	const nextBfw = payload.bfwDays !== undefined ? round3(Number(payload.bfwDays)) : curBfw;
	const nextBfwExpiry =
		payload.bfwExpiryDate !== undefined
			? payload.bfwExpiryDate
				? formatLocalDate(payload.bfwExpiryDate)
				: null
			: curBfwExpiry;
	const nextSickUsed = payload.sickUsed !== undefined ? round3(Number(payload.sickUsed)) : curSickUsed;
	const nextComp = payload.compBalance !== undefined ? round3(Number(payload.compBalance)) : curComp;
	const nextPriorDeficit =
		payload.annualDeficitAmount !== undefined ? round3(Number(payload.annualDeficitAmount)) : curPriorDeficit;

	const balancesChanged =
		nextAccrued !== curAccrued ||
		nextUsed !== curUsed ||
		nextBfw !== curBfw ||
		nextBfwExpiry !== curBfwExpiry ||
		nextSickUsed !== curSickUsed ||
		nextComp !== curComp ||
		nextPriorDeficit !== curPriorDeficit;

	const reason = (payload.balanceAdjustmentReason || '').trim();
	if (balancesChanged && reason.length < 5) {
		return {
			success: false,
			error: 'Please provide a calibration reason (minimum 5 characters) when modifying leave balances'
		};
	}

	const isTargetSuperAdmin = isSuperAdminEmail(staff.email);
	if (isTargetSuperAdmin && payload.eligibleForLeave === true) {
		return {
			success: false,
			error: 'The System Super Admin account cannot be marked eligible for leave'
		};
	}

	const nextEligible = isTargetSuperAdmin
		? false
		: payload.eligibleForLeave !== undefined
			? payload.eligibleForLeave
			: staff.eligibleForLeave;
	const netAnnualAfter = round3(nextAccrued - nextUsed + nextPriorDeficit);
	const availableAfter = nextEligible ? Math.max(0, netAnnualAfter) : 0;
	const deficitAfter = Math.min(0, netAnnualAfter);

	const nextJoinDate =
		payload.joinDate !== undefined
			? payload.joinDate
				? formatLocalDate(payload.joinDate)
				: null
			: staff.joinDate;

	const nextBfwIsExpired =
		nextBfw > 0 && nextBfwExpiry
			? parseLocalDate(nextBfwExpiry)! < parseLocalDate(new Date())!
			: nextBfw > 0
				? false
				: staff.bfwIsExpired;

	await db
		.update(staffTable)
		.set({
			name: payload.name?.trim() || staff.name,
			role: payload.role ? normalizeRole(payload.role) : staff.role,
			department: payload.department ?? staff.department,
			supervisorEmail: payload.supervisorEmail !== undefined ? payload.supervisorEmail : staff.supervisorEmail,
			supervisorName: payload.supervisorName !== undefined ? payload.supervisorName : staff.supervisorName,
			workingHoursPerDay:
				payload.workingHoursPerDay !== undefined
					? Number(payload.workingHoursPerDay).toFixed(3)
					: staff.workingHoursPerDay,
			joinDate: nextJoinDate,
			eligibleForLeave: nextEligible,
			active: payload.active !== undefined ? payload.active : staff.active,
			monthlyAccrualRate:
				payload.monthlyAccrualRate !== undefined
					? Number(payload.monthlyAccrualRate).toFixed(3)
					: staff.monthlyAccrualRate,
			...(balancesChanged
				? {
						accruedYearToDate: nextAccrued.toFixed(3),
						usedYearToDate: nextUsed.toFixed(3),
						availableBalance: availableAfter.toFixed(3),
						annualDeficitAmount: deficitAfter.toFixed(3),
						annualDeficitInitialCarried: nextPriorDeficit.toFixed(3),
						annualDeficitFromYear:
							nextPriorDeficit < 0
								? staff.annualDeficitFromYear ?? new Date().getFullYear() - 1
								: null,
						bfwDays: nextBfw.toFixed(3),
						bfwExpiryDate: nextBfwExpiry,
						bfwIsExpired: nextBfwIsExpired,
						sickUsed: nextSickUsed.toFixed(3),
						compBalance: nextComp.toFixed(3)
					}
				: {})
		})
		.where(eq(staffTable.id, staff.id));

	if (balancesChanged) {
		await insertAuditLog('CALIBRATE_STAFF_BALANCES', actor.email, {
			targetEmail: staff.email,
			reason,
			before: {
				accruedYearToDate: curAccrued,
				usedYearToDate: curUsed,
				bfwDays: curBfw,
				bfwExpiryDate: curBfwExpiry,
				sickUsed: curSickUsed,
				compBalance: curComp,
				annualDeficit: curPriorDeficit
			},
			after: {
				accruedYearToDate: nextAccrued,
				usedYearToDate: nextUsed,
				availableBalance: availableAfter,
				bfwDays: nextBfw,
				bfwExpiryDate: nextBfwExpiry,
				sickUsed: nextSickUsed,
				compBalance: nextComp,
				annualDeficit: nextPriorDeficit
			}
		});
	}

	await insertAuditLog('UPDATE_STAFF', actor.email, {
		targetEmail: staff.email,
		balancesCalibrated: balancesChanged,
		reason: balancesChanged ? reason : undefined
	});
	return {
		success: true,
		data: { email: staff.email, balancesCalibrated: balancesChanged },
		message: balancesChanged ? 'Staff profile and balances updated' : 'Staff record updated'
	};
}

export async function deactivateStaff(actor: SessionUser, targetEmail: string): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };
	if (actor.email.toLowerCase() === targetEmail.toLowerCase()) {
		return { success: false, error: 'You cannot deactivate your own account' };
	}
	if (isSuperAdminEmail(targetEmail)) {
		return { success: false, error: 'The System Super Admin account cannot be deactivated' };
	}

	const [res] = await db
		.update(staffTable)
		.set({ active: false, deactivatedAt: new Date(), deactivatedBy: actor.email })
		.where(sql`LOWER(${staffTable.email}) = LOWER(${targetEmail})`);
	if (res.affectedRows === 0) {
		return { success: false, error: 'Staff member not found' };
	}

	await insertAuditLog('DEACTIVATE_STAFF', actor.email, { targetEmail });
	return { success: true, data: { email: targetEmail }, message: 'Staff member deactivated' };
}

export async function deleteStaff(actor: SessionUser, targetEmail: string): Promise<EngineResult> {
	if (normalizeRole(actor.role) !== 'admin') {
		return { success: false, error: 'Only System Administrators can permanently delete a staff account' };
	}
	const normalizedTarget = (targetEmail || '').trim().toLowerCase();
	if (!normalizedTarget) {
		return { success: false, error: 'Target staff email is required' };
	}
	if (actor.email.trim().toLowerCase() === normalizedTarget) {
		return { success: false, error: 'You cannot delete your own account' };
	}
	if (isSuperAdminEmail(normalizedTarget)) {
		return { success: false, error: 'The System Super Admin account cannot be deleted' };
	}

	return withDbTransaction<EngineResult>(async (tx) => {
		const rows = await tx
			.select()
			.from(staffTable)
			.where(sql`LOWER(${staffTable.email}) = LOWER(${normalizedTarget})`)
			.for('update');
		const target = rows[0];
		if (!target) {
			return { success: false, error: 'Staff member not found' };
		}

		// Preserve historical leave & TOIL records for audit/reports by unlinking staff_id
		await tx
			.update(leaveApplications)
			.set({ staffId: null })
			.where(eq(leaveApplications.staffId, target.id));
		await tx
			.update(compensationClaims)
			.set({ staffId: null })
			.where(eq(compensationClaims.staffId, target.id));
		await tx
			.update(compensationAwards)
			.set({ staffId: null })
			.where(eq(compensationAwards.staffId, target.id));

		// Clear any acting-supervisor delegation pointing to the deleted staff member
		await tx
			.update(staffTable)
			.set({
				actingSupervisorActive: false,
				actingSupervisorEmail: null,
				actingSupervisorName: null,
				actingSupervisorStartDate: null,
				actingSupervisorEndDate: null
			})
			.where(sql`LOWER(${staffTable.actingSupervisorEmail}) = LOWER(${target.email})`);

		// Revoke active sessions and delete the staff record
		await tx.delete(sessions).where(eq(sessions.staffId, target.id));
		await tx.delete(staffTable).where(eq(staffTable.id, target.id));

		await insertAuditLog(
			'DELETE_STAFF',
			actor.email,
			{
				targetEmail: target.email,
				targetName: target.name,
				targetRole: target.role,
				department: target.department
			},
			tx
		);

		return {
			success: true,
			data: { email: target.email, name: target.name },
			message: `Staff account for ${target.name} permanently deleted. Historical leave and TOIL records were preserved.`
		};
	});
}

export async function resetStaffPassword(
	actor: SessionUser,
	targetEmail: string,
	temporaryPassword?: string
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };

	const normalizedEmail = (targetEmail || '').trim().toLowerCase();
	if (!normalizedEmail) {
		return { success: false, error: 'Target staff email is required' };
	}

	const rows = await db
		.select()
		.from(staffTable)
		.where(sql`LOWER(${staffTable.email}) = LOWER(${normalizedEmail})`)
		.limit(1);
	const target = rows[0];
	if (!target) {
		return { success: false, error: 'Staff member not found' };
	}

	if (normalizeRole(target.role) === 'admin' && normalizeRole(actor.role) !== 'admin') {
		return {
			success: false,
			error: "Only System Administrators can reset another Administrator's password"
		};
	}

	let tempPw: string;
	const customProvided = typeof temporaryPassword === 'string' && temporaryPassword.length > 0;
	if (customProvided) {
		if (temporaryPassword.length < 8) {
			return { success: false, error: 'Temporary password must be at least 8 characters long' };
		}
		if (temporaryPassword.length > 72 || Buffer.byteLength(temporaryPassword, 'utf8') > 72) {
			return { success: false, error: 'Temporary password must be 72 bytes or fewer' };
		}
		tempPw = temporaryPassword;
	} else {
		tempPw = `Agri-${crypto.randomBytes(4).toString('hex')}!9`;
	}

	const passwordHash = await hashPassword(tempPw);
	await withDbTransaction(async (tx) => {
		await tx
			.update(staffTable)
			.set({ passwordHash, mustChangePassword: true })
			.where(eq(staffTable.id, target.id));
		await tx.delete(sessions).where(eq(sessions.staffId, target.id));
		await insertAuditLog(
			'RESET_STAFF_PASSWORD',
			actor.email,
			{
				targetEmail: target.email,
				targetStaffId: Number(target.id),
				customPasswordProvided: customProvided
			},
			tx
		);
	});

	return {
		success: true,
		data: { email: target.email, temporaryPassword: tempPw },
		message: `Temporary password generated for ${target.email}. Active sessions have been revoked.`
	};
}

export async function reconcileStaffBalances(
	actor: SessionUser,
	targetEmail?: string
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };

	const result = await withDbTransaction(async (tx) => {
		const rows = targetEmail
			? await tx
					.select()
					.from(staffTable)
					.where(sql`LOWER(${staffTable.email}) = LOWER(${targetEmail})`)
					.for('update')
			: await tx.select().from(staffTable).for('update');

		if (targetEmail && rows.length === 0) {
			return { notFound: true as const, processedCount: 0, updatedCount: 0 };
		}

		let processedCount = 0;
		let updatedCount = 0;

		for (const staff of rows) {
			const accrued = Number(staff.accruedYearToDate || 0);
			const used = Number(staff.usedYearToDate || 0);
			const priorDeficit =
				staff.annualDeficitFromYear != null
					? Number(staff.annualDeficitInitialCarried || staff.annualDeficitAmount || 0)
					: 0;
			const net = round3(accrued - used + priorDeficit);
			const availableAfter = staff.eligibleForLeave ? Math.max(0, net) : 0;
			const deficitAfter = Math.min(0, net);

			const prevAvailable = round3(Number(staff.availableBalance || 0));
			const prevDeficit = round3(Number(staff.annualDeficitAmount || 0));

			if (prevAvailable !== availableAfter || prevDeficit !== deficitAfter) {
				await tx
					.update(staffTable)
					.set({
						availableBalance: availableAfter.toFixed(3),
						annualDeficitAmount: deficitAfter.toFixed(3)
					})
					.where(eq(staffTable.id, staff.id));
				updatedCount++;
			}
			processedCount++;
		}

		return { notFound: false as const, processedCount, updatedCount };
	});

	if (result.notFound) {
		return { success: false, error: 'Staff member not found' };
	}

	await insertAuditLog('RECONCILE_STAFF_BALANCES', actor.email, {
		targetEmail: targetEmail || 'ALL',
		processedCount: result.processedCount,
		updatedCount: result.updatedCount
	});

	return {
		success: true,
		data: {
			processedCount: result.processedCount,
			updatedCount: result.updatedCount
		},
		message: `Reconciled ${result.processedCount} staff record(s); updated ${result.updatedCount}.`
	};
}

export async function getActingSupervisorStatus(user: SessionUser): Promise<EngineResult> {
	const rows = await db.select().from(staffTable).where(eq(staffTable.id, user.id)).limit(1);
	const staff = rows[0];
	if (!staff) return { success: false, error: 'Staff not found' };

	return {
		success: true,
		data: {
			active: Boolean(staff.actingSupervisorActive),
			actingEmail: staff.actingSupervisorEmail,
			actingName: staff.actingSupervisorName,
			startDate: staff.actingSupervisorStartDate ? formatLocalDate(staff.actingSupervisorStartDate) : null,
			endDate: staff.actingSupervisorEndDate ? formatLocalDate(staff.actingSupervisorEndDate) : null,
			notes: staff.actingSupervisorNotes
		}
	};
}

export async function setActingSupervisor(
	user: SessionUser,
	payload: { active: boolean; actingEmail?: string; startDate?: string; endDate?: string; notes?: string }
): Promise<EngineResult> {
	if (!isSupervisorOrAbove(user)) {
		return { success: false, error: 'Only supervisors, HR, or Admins can delegate acting authority' };
	}

	if (!payload.active) {
		await db
			.update(staffTable)
			.set({
				actingSupervisorActive: false,
				actingSupervisorEmail: null,
				actingSupervisorName: null,
				actingSupervisorStartDate: null,
				actingSupervisorEndDate: null,
				actingSupervisorNotes: null
			})
			.where(eq(staffTable.id, user.id));
		await insertAuditLog('CLEAR_ACTING_SUPERVISOR', user.email, {});
		return { success: true, data: { active: false }, message: 'Acting supervisor delegation cleared' };
	}

	const actingEmail = (payload.actingEmail || '').trim().toLowerCase();
	if (!actingEmail) return { success: false, error: 'Acting supervisor email is required' };
	if (actingEmail === user.email.toLowerCase()) {
		return { success: false, error: 'You cannot delegate acting supervisor authority to yourself' };
	}

	const s = parseLocalDate(payload.startDate);
	const e = parseLocalDate(payload.endDate);
	if (!s || !e || e < s) {
		return { success: false, error: 'Valid startDate and endDate are required' };
	}

	const delegateRows = await db
		.select({ name: staffTable.name, email: staffTable.email })
		.from(staffTable)
		.where(and(sql`LOWER(${staffTable.email}) = LOWER(${actingEmail})`, eq(staffTable.active, true)))
		.limit(1);
	const delegate = delegateRows[0];
	if (!delegate) return { success: false, error: 'Selected acting supervisor not found or inactive' };

	await db
		.update(staffTable)
		.set({
			actingSupervisorActive: true,
			actingSupervisorEmail: delegate.email,
			actingSupervisorName: delegate.name,
			actingSupervisorStartDate: formatLocalDate(s),
			actingSupervisorEndDate: formatLocalDate(e),
			actingSupervisorNotes: payload.notes || null
		})
		.where(eq(staffTable.id, user.id));

	await insertAuditLog('SET_ACTING_SUPERVISOR', user.email, {
		actingEmail: delegate.email,
		startDate: formatLocalDate(s),
		endDate: formatLocalDate(e)
	});

	return {
		success: true,
		data: {
			active: true,
			actingEmail: delegate.email,
			actingName: delegate.name,
			startDate: formatLocalDate(s),
			endDate: formatLocalDate(e)
		},
		message: `Acting supervisor delegated to ${delegate.name}`
	};
}

// =============================================
// 8. HOLIDAYS, BLACKOUTS & RECALIBRATION
// =============================================

export async function getGazettedHolidays(): Promise<EngineResult> {
	const customRows = await db
		.select()
		.from(gazettedHolidays)
		.orderBy(asc(gazettedHolidays.holidayDate));
	const year = new Date().getFullYear();
	const easter = calculateEasterDate(year);
	const goodFriday = new Date(year, easter.getMonth(), easter.getDate() - 2);
	const easterMonday = new Date(year, easter.getMonth(), easter.getDate() + 1);

	const fixedStatutoryDefs = [
		{ id: '0101', name: "New Year's Day", month: 0, day: 1 },
		{ id: '0501', name: 'Labour Day', month: 4, day: 1 },
		{ id: '0601', name: 'Madaraka Day', month: 5, day: 1 },
		{ id: '1010', name: 'Utamaduni / Mazingira Day', month: 9, day: 10 },
		{ id: '1020', name: 'Mashujaa Day', month: 9, day: 20 },
		{ id: '1212', name: 'Jamhuri Day', month: 11, day: 12 },
		{ id: '1225', name: 'Christmas Day', month: 11, day: 25 },
		{ id: '1226', name: 'Boxing Day', month: 11, day: 26 }
	];

	const statutory: Array<{ id: string; name: string; date: string; isCustom: boolean }> = [
		{ id: `STAT-${year}-GF`, name: 'Good Friday', date: formatLocalDate(goodFriday), isCustom: false },
		{ id: `STAT-${year}-EM`, name: 'Easter Monday', date: formatLocalDate(easterMonday), isCustom: false }
	];

	for (const def of fixedStatutoryDefs) {
		const dt = new Date(year, def.month, def.day);
		statutory.push({
			id: `STAT-${year}-${def.id}`,
			name: def.name,
			date: formatLocalDate(dt),
			isCustom: false
		});
		// Kenya Public Holidays Act: if a fixed holiday falls on Sunday, the following weekday is observed
		if (dt.getDay() === 0) {
			const carryDays = def.month === 11 && def.day === 25 ? 2 : 1;
			const obsDate = new Date(year, def.month, def.day + carryDays);
			statutory.push({
				id: `STAT-${year}-${def.id}-OBS`,
				name: `${def.name} (Observed)`,
				date: formatLocalDate(obsDate),
				isCustom: false
			});
		}
	}

	const custom = customRows.map((h) => ({
		id: h.holidayId,
		name: h.name,
		date: formatLocalDate(h.holidayDate),
		description: h.description,
		isCustom: true,
		addedBy: h.addedBy
	}));

	const combined = [...statutory, ...custom].sort((a, b) => a.date.localeCompare(b.date));
	return { success: true, data: combined };
}

export async function addGazettedHoliday(
	actor: SessionUser,
	payload: { name: string; date: string; description?: string; isRecurring?: boolean }
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) {
		return { success: false, error: 'Only HR or System Administrators can gazette public holidays' };
	}
	const name = (payload.name || '').trim();
	const date = formatLocalDate(payload.date);
	if (!name) return { success: false, error: 'Holiday name is required' };
	if (!date) return { success: false, error: 'Valid holiday date (YYYY-MM-DD) is required' };

	const existing = await db
		.select({ name: gazettedHolidays.name })
		.from(gazettedHolidays)
		.where(eq(gazettedHolidays.holidayDate, date))
		.limit(1);
	if (existing.length > 0) {
		return { success: false, error: `A public holiday is already registered for ${date}: "${existing[0].name}"` };
	}

	const isRecurring = Boolean(payload.isRecurring);
	const holidayId = `HOL-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
	await db.insert(gazettedHolidays).values({
		holidayId,
		name,
		holidayDate: date,
		description: payload.description?.trim() || null,
		isRecurring,
		addedBy: actor.email
	});

	await insertAuditLog('ADD_GAZETTED_HOLIDAY', actor.email, { holidayId, name, date, isRecurring });
	return {
		success: true,
		data: { id: holidayId, name, date, description: payload.description || null, isRecurring, isCustom: true },
		message: 'Gazetted public holiday added successfully'
	};
}

export async function deleteGazettedHoliday(actor: SessionUser, holidayId: string): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) {
		return { success: false, error: 'Only HR or System Administrators can delete public holidays' };
	}
	const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(holidayId);
	const whereClause = isIsoDate
		? or(eq(gazettedHolidays.holidayId, holidayId), eq(gazettedHolidays.holidayDate, holidayId))
		: eq(gazettedHolidays.holidayId, holidayId);
	const [res] = await db.delete(gazettedHolidays).where(whereClause);
	if (res.affectedRows === 0) {
		return { success: false, error: 'Holiday not found' };
	}
	await insertAuditLog('DELETE_GAZETTED_HOLIDAY', actor.email, { holidayId });
	return { success: true, data: { id: holidayId }, message: 'Gazetted public holiday removed' };
}

export async function recalibrateOverlappingLeaves(
	actor: SessionUser,
	holidayDate?: string
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) {
		return { success: false, error: 'Only HR or System Administrators can recalibrate leave applications' };
	}

	return withDbTransaction<EngineResult>(async (tx) => {
		const customHolidays = await loadCustomHolidayMap(tx);
		const apps = await tx
			.select()
			.from(leaveApplications)
			.where(
				and(
					ne(leaveApplications.leaveMode, 'Hourly'),
					inArray(leaveApplications.status, ['Pending', 'Approved']),
					sql`${leaveApplications.leaveType} NOT IN ('Maternity Leave', 'Paternity Leave', 'Compassionate Leave', 'Study Leave')`
				)
			)
			.for('update');

		const filterDate = holidayDate ? parseLocalDate(holidayDate) : null;
		let totalDaysRefunded = 0;
		const affected: Array<{ id: string; email: string; oldDuration: number; newDuration: number; refunded: number }> = [];

		for (const app of apps) {
			const s = parseLocalDate(app.startDate);
			const e = parseLocalDate(app.endDate);
			if (!s || !e) continue;
			if (filterDate && (filterDate < s || filterDate > e)) continue;

			const calc = computeBusinessDays(s, e, customHolidays);
			const oldDuration = Number(app.duration);
			if (calc.businessDays < oldDuration) {
				const diff = round3(oldDuration - calc.businessDays);
				totalDaysRefunded = round3(totalDaysRefunded + diff);

				await tx
					.update(leaveApplications)
					.set({ duration: calc.businessDays.toFixed(3) })
					.where(eq(leaveApplications.id, app.id));

				if (app.status === LEAVE_STATUS.APPROVED) {
					await rollbackStaffLeaveDeductions(tx, app, diff);
				}

				affected.push({
					id: app.appId,
					email: app.email,
					oldDuration,
					newDuration: calc.businessDays,
					refunded: diff
				});
			}
		}

		await insertAuditLog(
			'RECALIBRATE_HOLIDAY_LEAVES',
			actor.email,
			{ holidayDate: holidayDate || 'ALL', affectedCount: affected.length, totalDaysRefunded },
			tx
		);

		const affectedCount = affected.length;
		return {
			success: true,
			data: { affectedCount, updatedCount: affectedCount, totalDaysRefunded, affected },
			message: `Recalibrated ${affectedCount} application(s), refunding ${totalDaysRefunded} day(s)`
		};
	});
}

export async function getBlackoutPeriods(): Promise<EngineResult> {
	const rows = await db.select().from(blackoutPeriods).orderBy(asc(blackoutPeriods.startDate));
	return {
		success: true,
		data: rows.map((b) => ({
			id: b.periodId,
			name: b.name,
			department: b.department,
			startDate: formatLocalDate(b.startDate),
			endDate: formatLocalDate(b.endDate),
			severity: b.severity,
			reason: b.reason,
			minimumStaffing: Number(b.minimumStaffing || 2)
		}))
	};
}

export async function saveBlackoutPeriod(
	actor: SessionUser,
	payload: {
		id?: string;
		name: string;
		department?: string;
		startDate: string;
		endDate: string;
		severity?: 'strict' | 'warning';
		reason?: string;
		minimumStaffing?: number;
	}
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR required' };
	if (!payload.name || !payload.startDate || !payload.endDate) {
		return { success: false, error: 'Name, startDate, and endDate are required' };
	}

	const startStr = formatLocalDate(payload.startDate);
	const endStr = formatLocalDate(payload.endDate);
	if (!startStr || !endStr) {
		return { success: false, error: 'Valid startDate and endDate (YYYY-MM-DD) are required' };
	}
	if (endStr < startStr) {
		return { success: false, error: 'End date must be on or after start date' };
	}

	const periodId = payload.id || `BLK-${Date.now()}`;
	const severity = payload.severity === 'strict' ? 'strict' : 'warning';
	const minStaff = Number(payload.minimumStaffing || 2);

	await db
		.insert(blackoutPeriods)
		.values({
			periodId,
			name: payload.name.trim(),
			department: payload.department || 'All',
			startDate: startStr,
			endDate: endStr,
			severity,
			reason: payload.reason || null,
			minimumStaffing: minStaff,
			updatedBy: actor.email
		})
		.onDuplicateKeyUpdate({
			set: {
				name: payload.name.trim(),
				department: payload.department || 'All',
				startDate: startStr,
				endDate: endStr,
				severity,
				reason: payload.reason || null,
				minimumStaffing: minStaff,
				updatedBy: actor.email
			}
		});

	await insertAuditLog('SAVE_BLACKOUT_PERIOD', actor.email, { periodId, name: payload.name });
	return { success: true, data: { id: periodId }, message: 'Blackout period saved successfully' };
}

export async function deleteBlackoutPeriod(actor: SessionUser, periodId: string): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR required' };
	await db.delete(blackoutPeriods).where(eq(blackoutPeriods.periodId, periodId));
	await insertAuditLog('DELETE_BLACKOUT_PERIOD', actor.email, { periodId });
	return { success: true, data: { id: periodId }, message: 'Blackout period deleted successfully' };
}

// =============================================
// 9. ACCRUAL, YEAR-END ROLLOVER, HR & ADMIN
// =============================================

export async function processMonthlyAccrual(
	actorEmail: string,
	nowOverride?: Date
): Promise<EngineResult> {
	return withDbTransaction<EngineResult>(async (tx) => {
		const now = nowOverride ? new Date(nowOverride.getTime()) : new Date();
		const firstOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
		const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
		const firstStr = formatLocalDate(firstOfCurrentMonth);
		const nextStr = formatLocalDate(nextMonth);

		const rawStaffList = await tx
			.select()
			.from(staffTable)
			.where(and(eq(staffTable.active, true), eq(staffTable.eligibleForLeave, true)))
			.for('update');
		const staffList = rawStaffList.filter((s) => !isSuperAdminEmail(s.email));

		if (now.getMonth() === 0) {
			const targetYear = now.getFullYear();
			const sourceYear = targetYear - 1;
			const existingRollover = await tx
				.select({ id: annualResetLogs.id })
				.from(annualResetLogs)
				.where(eq(annualResetLogs.sourceYear, sourceYear))
				.limit(1);

			if (existingRollover.length === 0) {
				const hasPriorYearState = staffList.some((staff) => {
					const lastAccrual = parseLocalDate(staff.lastAccrualDate);
					if (lastAccrual != null && lastAccrual < firstOfCurrentMonth) return true;
					if (lastAccrual == null && Number(staff.accruedYearToDate || 0) > 0) return true;
					return false;
				});

				if (hasPriorYearState) {
					return {
						success: false,
						error: `Year-End Rollover for ${sourceYear} must be completed before running January ${targetYear} monthly accrual.`
					};
				}
			}
		}

		let processedCount = 0;
		let totalAccrued = 0;
		let deficitRecovered = 0;

		for (const staff of staffList) {
			const lastAccrual = parseLocalDate(staff.lastAccrualDate);
			if (lastAccrual && lastAccrual >= firstOfCurrentMonth) continue;

			const joinDate = parseLocalDate(staff.joinDate);
			const neverAccruedYet =
				!lastAccrual &&
				Number(staff.accruedYearToDate || 0) === 0 &&
				Number(staff.totalAccruedSinceJoin || 0) === 0 &&
				(!joinDate || joinDate <= now);

			const nextAccrual = parseLocalDate(staff.nextAccrualDate);
			if (nextAccrual && now < nextAccrual && !neverAccruedYet) continue;

			const rate = Number(staff.monthlyAccrualRate || LEAVE_POLICY.MONTHLY_ACCRUAL_RATE);
			const netBefore = calculateNetAnnualPosition(staff);
			const newAccruedYtd = round3(Number(staff.accruedYearToDate || 0) + rate);
			const newTotalSinceJoin = round3(Number(staff.totalAccruedSinceJoin || 0) + rate);

			const priorDeficit =
				staff.annualDeficitFromYear != null
					? Number(staff.annualDeficitInitialCarried || staff.annualDeficitAmount || 0)
					: 0;
			const netAfter = round3(newAccruedYtd - Number(staff.usedYearToDate || 0) + priorDeficit);
			const availableAfter = Math.max(0, netAfter);
			const deficitAfter = Math.min(0, netAfter);

			const recoveryHistory = parseJson<unknown[]>(staff.annualDeficitRecoveryJson, []);
			if (netBefore < 0) {
				const rec = round3(Math.min(Math.abs(netBefore), rate));
				deficitRecovered = round3(deficitRecovered + rec);
				recoveryHistory.push({
					date: formatLocalDate(now),
					amount: rec,
					remainingDeficit: deficitAfter,
					note: 'Monthly accrual applied to deficit'
				});
			}

			await tx
				.update(staffTable)
				.set({
					accruedYearToDate: newAccruedYtd.toFixed(3),
					totalAccruedSinceJoin: newTotalSinceJoin.toFixed(3),
					availableBalance: availableAfter.toFixed(3),
					annualDeficitAmount: deficitAfter.toFixed(3),
					annualDeficitRecoveryJson: recoveryHistory,
					lastAccrualDate: firstStr,
					nextAccrualDate: nextStr
				})
				.where(eq(staffTable.id, staff.id));

			totalAccrued = round3(totalAccrued + rate);
			processedCount++;
		}

		if (processedCount > 0 || !['system-scheduler', 'cron-job'].includes(actorEmail)) {
			await insertAuditLog(
				'MONTHLY_ACCRUAL_PROCESSING',
				actorEmail,
				{ processedCount, totalAccrued, deficitRecovered },
				tx
			);
		}

		return {
			success: true,
			data: { processedCount, totalAccrued, deficitRecovered },
			message: `Processed monthly accrual for ${processedCount} staff member(s)`
		};
	});
}

export async function processYearEndRollover(
	actorEmail: string,
	targetYear: number
): Promise<EngineResult> {
	const sourceYear = targetYear - 1;
	const easter = calculateEasterDate(targetYear);
	const easterStr = formatLocalDate(easter);

	return withDbTransaction<EngineResult>(async (tx) => {
		const existing = await tx
			.select({ id: annualResetLogs.id })
			.from(annualResetLogs)
			.where(eq(annualResetLogs.sourceYear, sourceYear))
			.limit(1);
		if (existing.length > 0) {
			return { success: false, error: `Year-end rollover for ${sourceYear} has already been processed` };
		}

		const cfg = await getConfigMap(tx);
		const maxCarry = Number(cfg.max_carry_forward || LEAVE_POLICY.MAX_CARRY_FORWARD);

		const rawStaffList = await tx
			.select()
			.from(staffTable)
			.where(and(eq(staffTable.active, true), eq(staffTable.eligibleForLeave, true)))
			.for('update');
		const staffList = rawStaffList.filter((s) => !isSuperAdminEmail(s.email));

		let processedCount = 0;
		let totalCarriedForward = 0;
		let totalCompCarried = 0;
		let totalAnnualDeficit = 0;
		const carryLog: unknown[] = [];
		const deficitLog: unknown[] = [];

		for (const staff of staffList) {
			const net = calculateNetAnnualPosition(staff);
			let bfwDays = 0;
			let deficitCarried = 0;
			let deficitFromYear: number | null = null;

			if (net > 0) {
				bfwDays = round3(Math.min(net, maxCarry));
				totalCarriedForward = round3(totalCarriedForward + bfwDays);
				carryLog.push({ email: staff.email, name: staff.name, carriedForward: bfwDays });
			} else if (net < 0) {
				deficitCarried = round3(net);
				deficitFromYear = sourceYear;
				totalAnnualDeficit = round3(totalAnnualDeficit + Math.abs(net));
				deficitLog.push({ email: staff.email, name: staff.name, deficit: deficitCarried });
			}

			const compBal = round3(Number(staff.compBalance || 0));
			totalCompCarried = round3(totalCompCarried + compBal);

			await tx
				.update(staffTable)
				.set({
					accruedYearToDate: '0.000',
					usedYearToDate: '0.000',
					availableBalance: '0.000',
					annualDeficitAmount: deficitCarried.toFixed(3),
					annualDeficitInitialCarried: deficitCarried.toFixed(3),
					annualDeficitFromYear: deficitFromYear,
					bfwDays: bfwDays.toFixed(3),
					bfwOriginalGrant: bfwDays.toFixed(3),
					bfwExpiryDate: easterStr,
					bfwYearEarned: sourceYear,
					bfwYearExpires: targetYear,
					bfwIsExpired: false,
					sickUsed: '0.000',
					sickResetDate: `${targetYear + 1}-01-01`,
					nextAccrualDate: `${targetYear}-01-01`
				})
				.where(eq(staffTable.id, staff.id));
			processedCount++;
		}

		await tx.insert(annualResetLogs).values({
			sourceYear,
			targetYear,
			easterDate: easterStr,
			performedBy: actorEmail,
			processedCount,
			totalCarriedForward: totalCarriedForward.toFixed(3),
			totalCompensationCarried: totalCompCarried.toFixed(3),
			totalAnnualDeficit: totalAnnualDeficit.toFixed(3),
			carryForwardLogJson: carryLog,
			annualDeficitLogJson: deficitLog
		});

		await insertAuditLog(
			'YEAR_END_ROLLOVER',
			actorEmail,
			{ sourceYear, targetYear, processedCount, totalCarriedForward, totalAnnualDeficit },
			tx
		);

		return {
			success: true,
			data: {
				sourceYear,
				targetYear,
				easterDate: easterStr,
				processedCount,
				totalCarriedForward,
				totalAnnualDeficit
			},
			message: `Year-end rollover (${sourceYear} -> ${targetYear}) completed for ${processedCount} staff`
		};
	});
}

export async function triggerDailyHeartbeat(actorEmail = 'system'): Promise<EngineResult> {
	const today = parseLocalDate(new Date())!;
	const todayStr = formatLocalDate(today);

	const expiredBfwUpdated = await withDbTransaction(async (tx) => {
		const activeStaff = await tx
			.select()
			.from(staffTable)
			.where(and(eq(staffTable.active, true), eq(staffTable.bfwIsExpired, false)))
			.for('update');

		let updatedCount = 0;
		for (const staff of activeStaff) {
			if (Number(staff.bfwDays || 0) <= 0) continue;
			const easter = getEasterExpiryDateForStaff(staff);
			if (today > easter) {
				await tx
					.update(staffTable)
					.set({ bfwIsExpired: true, bfwDays: '0.000' })
					.where(eq(staffTable.id, staff.id));
				updatedCount++;
			}
		}
		return updatedCount;
	});

	const absenceDigest = await getTodayAbsenceDigest(todayStr);
	const message = `Daily heartbeat completed for ${todayStr}: ${absenceDigest.length} staff away today, ${expiredBfwUpdated} expired BFW balance(s) updated.`;

	await insertAuditLog('DAILY_HEARTBEAT', actorEmail, {
		date: todayStr,
		awayTodayCount: absenceDigest.length,
		expiredBfwUpdated
	});

	return {
		success: true,
		data: {
			date: todayStr,
			awayTodayCount: absenceDigest.length,
			expiredBfwUpdated,
			message
		},
		message
	};
}

export async function getHRDashboard(user: SessionUser): Promise<EngineResult> {
	if (!isAdminOrHR(user)) return { success: false, error: 'HR or Admin access required' };

	const [tier2Pending, approvedUpcoming, activeStaffCountRows] = await Promise.all([
		db
			.select()
			.from(leaveApplications)
			.where(and(eq(leaveApplications.status, 'Pending'), eq(leaveApplications.approvalStage, 'pending_hr')))
			.orderBy(asc(leaveApplications.createdAt)),
		db
			.select()
			.from(leaveApplications)
			.where(and(eq(leaveApplications.status, 'Approved'), sql`${leaveApplications.endDate} >= CURDATE()`))
			.orderBy(asc(leaveApplications.startDate)),
		db
			.select({ cnt: sql<number>`COUNT(*)` })
			.from(staffTable)
			.where(eq(staffTable.active, true))
	]);

	return {
		success: true,
		data: {
			tier2Queue: tier2Pending.map(mapApplicationDto),
			upcomingApproved: approvedUpcoming.map(mapApplicationDto),
			activeStaffCount: Number(activeStaffCountRows[0]?.cnt || 0)
		}
	};
}

export async function getLeaveLiabilityReport(
	user: SessionUser,
	defaultDailySalary = 0,
	currency = 'KES'
): Promise<EngineResult> {
	if (!isAdminOrHR(user)) return { success: false, error: 'HR or Admin access required' };

	const rawLiabilityStaff = await db
		.select()
		.from(staffTable)
		.where(and(eq(staffTable.active, true), eq(staffTable.eligibleForLeave, true)))
		.orderBy(asc(staffTable.department), asc(staffTable.name));
	const staffList = rawLiabilityStaff.filter((s) => !isSuperAdminEmail(s.email));

	let totalLiabilityDays = 0;
	let totalCarriedForwardDays = 0;
	let totalAccruedDays = 0;
	let totalEstimatedValue = 0;
	const deptMap: Record<
		string,
		{ department: string; staffCount: number; liabilityDays: number; carriedForwardDays: number; estimatedValue: number }
	> = {};

	const staffRecords = staffList.map((s) => {
		const meta = parseJson<Record<string, unknown>>(s.metadataJson, {});
		const annualAvail = calculateAvailableAnnual(s);
		const bfw = calculateAvailableBroughtForward(s);
		const comp = round3(Math.max(0, Number(s.compBalance || 0)));
		const remaining = round2(annualAvail + bfw.available + comp);
		const dailyRate = Number(meta.dailyRate ?? defaultDailySalary ?? 0);
		const estValue = round2(remaining * dailyRate);

		totalLiabilityDays = round2(totalLiabilityDays + remaining);
		totalCarriedForwardDays = round2(totalCarriedForwardDays + bfw.available);
		totalAccruedDays = round2(totalAccruedDays + Number(s.accruedYearToDate || 0));
		totalEstimatedValue = round2(totalEstimatedValue + estValue);

		const dept = s.department || 'General';
		if (!deptMap[dept]) {
			deptMap[dept] = {
				department: dept,
				staffCount: 0,
				liabilityDays: 0,
				carriedForwardDays: 0,
				estimatedValue: 0
			};
		}
		deptMap[dept].staffCount++;
		deptMap[dept].liabilityDays = round2(deptMap[dept].liabilityDays + remaining);
		deptMap[dept].carriedForwardDays = round2(deptMap[dept].carriedForwardDays + bfw.available);
		deptMap[dept].estimatedValue = round2(deptMap[dept].estimatedValue + estValue);

		return {
			email: s.email,
			name: s.name,
			department: dept,
			entitlement: round2(Number(s.monthlyAccrualRate || 1.75) * 12),
			accruedThisYear: round2(Number(s.accruedYearToDate || 0)),
			carriedForwardDays: round2(bfw.available),
			compensationDays: round2(comp),
			daysTaken: round2(Number(s.usedYearToDate || 0)),
			remainingLiabilityDays: remaining,
			dailyRate,
			estimatedLiabilityValue: estValue
		};
	});

	return {
		success: true,
		data: {
			generatedAt: new Date().toISOString(),
			year: new Date().getFullYear(),
			currency,
			activeStaffCount: staffList.length,
			totalLiabilityDays,
			totalCarriedForwardDays,
			totalAccruedDays,
			totalEstimatedValue,
			departmentalSummary: Object.values(deptMap),
			staffRecords
		}
	};
}

export async function getAuditLogs(limit = 100): Promise<EngineResult> {
	const parsedLimit = Number(limit);
	const safeLimit = Number.isFinite(parsedLimit)
		? Math.min(Math.max(Math.floor(parsedLimit), 1), 500)
		: 100;
	const rows = await db
		.select({
			id: auditLogs.id,
			action: auditLogs.action,
			performedBy: auditLogs.performedBy,
			detailsJson: auditLogs.detailsJson,
			createdAt: auditLogs.createdAt
		})
		.from(auditLogs)
		.orderBy(desc(auditLogs.createdAt))
		.limit(safeLimit);
	return {
		success: true,
		data: rows.map((r) => ({
			id: Number(r.id),
			action: String(r.action),
			performedBy: r.performedBy ? String(r.performedBy) : null,
			details: parseJson(r.detailsJson, {}),
			createdAt: new Date(r.createdAt).toISOString()
		}))
	};
}

export async function getSystemConfig(): Promise<EngineResult> {
	const cfg = await getConfigMap();
	return { success: true, data: cfg };
}

export async function saveSystemConfig(
	actor: SessionUser,
	updates: Record<string, string | number | boolean>
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR required' };

	await withDbTransaction(async (tx) => {
		for (const [key, val] of Object.entries(updates)) {
			await tx
				.insert(systemConfig)
				.values({
					configKey: key,
					configValue: String(val),
					updatedBy: actor.email
				})
				.onDuplicateKeyUpdate({
					set: {
						configValue: String(val),
						updatedBy: actor.email
					}
				});
		}
		await insertAuditLog('UPDATE_SYSTEM_CONFIG', actor.email, { keys: Object.keys(updates) }, tx);
	});

	return { success: true, data: await getConfigMap(), message: 'System configuration saved' };
}

export interface ExportApplicationsFilters {
	status?: string;
	department?: string;
	year?: number;
}

export async function exportApplicationsCsv(filters?: ExportApplicationsFilters): Promise<string>;
export async function exportApplicationsCsv(
	user: SessionUser,
	filters?: ExportApplicationsFilters
): Promise<string>;
export async function exportApplicationsCsv(
	userOrFilters?: SessionUser | ExportApplicationsFilters,
	maybeFilters?: ExportApplicationsFilters
): Promise<string> {
	const filters: ExportApplicationsFilters = isSessionUserArg(userOrFilters)
		? (maybeFilters ?? {})
		: (userOrFilters ?? {});
	const res = await getAllApplications({ ...filters, limit: 5000 });
	const apps = (res.data || []) as ReturnType<typeof mapApplicationDto>[];

	const csvEscape = (val: unknown) => {
		let s = val == null ? '' : String(val);
		if (/^[=+\-@\t\r]/.test(s)) {
			s = `'${s}`;
		}
		if (/[",\n\r]/.test(s)) {
			return `"${s.replace(/"/g, '""')}"`;
		}
		return s;
	};

	const headers = [
		'App ID',
		'Name',
		'Email',
		'Department',
		'Leave Type',
		'Mode',
		'Start Date',
		'End Date',
		'Duration',
		'Status',
		'Approval Stage',
		'Date Applied',
		'Processed By',
		'Reason'
	];

	const lines = [headers.map(csvEscape).join(',')];
	for (const a of apps) {
		lines.push(
			[
				a.id,
				a.name,
				a.email,
				a.department,
				a.leaveType,
				a.leaveMode,
				a.startDate,
				a.endDate,
				a.duration,
				a.status,
				a.approvalStage || '',
				a.dateApplied || '',
				a.processedBy || '',
				a.reason
			]
				.map(csvEscape)
				.join(',')
		);
	}
	return lines.join('\r\n');
}

export type WallchartDayStatus =
	| 'weekend'
	| 'holiday'
	| 'leave'
	| 'pending'
	| 'handover'
	| 'working';

export interface WallchartDayCell {
	day: number;
	date: string;
	status: WallchartDayStatus;
	detail: string;
	code?: string;
	appId?: string;
}

export interface WallchartStaffRow {
	email: string;
	name: string;
	department: string;
	role: string;
	days: WallchartDayCell[];
}

export interface WallchartDeptOverlap {
	day: number;
	date: string;
	conflicts: { department: string; count: number }[];
}

export async function getTeamAvailability(
	user: SessionUser,
	params?: {
		year?: number;
		month?: number;
		department?: string;
		scope?: 'supervisor' | 'hr';
	}
): Promise<EngineResult> {
	const now = new Date();
	const rawYear = Number(params?.year);
	const rawMonth = Number(params?.month);
	const year = Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2100 ? rawYear : now.getFullYear();
	const month = Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : now.getMonth() + 1;
	const deptFilter = (params?.department || 'all').trim();

	const isHRScope = isAdminOrHR(user) && params?.scope !== 'supervisor';
	const scope: 'supervisor' | 'hr' = isHRScope ? 'hr' : 'supervisor';

	const daysInMonth = new Date(year, month, 0).getDate();
	const monthStartStr = `${year}-${String(month).padStart(2, '0')}-01`;
	const monthEndStr = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

	const [allActiveStaff, customHolidayMap, monthApps] = await Promise.all([
		db.select().from(staffTable).where(eq(staffTable.active, true)).orderBy(asc(staffTable.name)),
		loadCustomHolidayMap(),
		db
			.select()
			.from(leaveApplications)
			.where(
				and(
					inArray(leaveApplications.status, [LEAVE_STATUS.APPROVED, LEAVE_STATUS.PENDING]),
					lte(leaveApplications.startDate, monthEndStr),
					gte(leaveApplications.endDate, monthStartStr)
				)
			)
	]);

	// Determine authorized staff in scope
	const todayStr = formatLocalDate(now);
	const userEmailLower = user.email.toLowerCase();
	const userNameLower = user.name.toLowerCase();

	const delegatedSupervisorEmails = new Set<string>();
	if (!isHRScope) {
		for (const s of allActiveStaff) {
			if (
				s.actingSupervisorActive &&
				s.actingSupervisorEmail &&
				s.actingSupervisorEmail.toLowerCase() === userEmailLower
			) {
				const startOk = !s.actingSupervisorStartDate || todayStr >= s.actingSupervisorStartDate;
				const endOk = !s.actingSupervisorEndDate || todayStr <= s.actingSupervisorEndDate;
				if (startOk && endOk) {
					delegatedSupervisorEmails.add(s.email.toLowerCase());
				}
			}
		}
	}

	const scopedAllDeptStaff = isHRScope
		? allActiveStaff
		: allActiveStaff.filter((s) => {
				const supEmail = (s.supervisorEmail || '').toLowerCase();
				const supName = (s.supervisorName || '').toLowerCase();
				return (
					supEmail === userEmailLower ||
					supName === userNameLower ||
					delegatedSupervisorEmails.has(supEmail) ||
					s.email.toLowerCase() === userEmailLower
				);
			});

	const departments = Array.from(
		new Set(scopedAllDeptStaff.map((s) => (s.department || '').trim()).filter(Boolean))
	).sort((a, b) => a.localeCompare(b));

	const visibleStaff =
		deptFilter && deptFilter.toLowerCase() !== 'all'
			? scopedAllDeptStaff.filter((s) => (s.department || '').toLowerCase() === deptFilter.toLowerCase())
			: scopedAllDeptStaff;

	// Precompute holidays for each day in month
	const holidays: { day: number; date: string; name: string }[] = [];
	const holidayByDay = new Map<number, string>();
	for (let d = 1; d <= daysInMonth; d++) {
		const dt = new Date(year, month - 1, d);
		const info = getKenyaFixedHolidayDetails(dt, customHolidayMap);
		if (info) {
			const dateStr = formatLocalDate(dt);
			holidays.push({ day: d, date: dateStr, name: info.name });
			holidayByDay.set(d, info.name);
		}
	}

	// Index applications by applicant email and handover email
	const appsByEmail = new Map<string, typeof monthApps>();
	const approvedHandoverByEmail = new Map<string, typeof monthApps>();
	for (const app of monthApps) {
		const em = (app.email || '').toLowerCase();
		const list = appsByEmail.get(em) || [];
		list.push(app);
		appsByEmail.set(em, list);

		if (app.status === LEAVE_STATUS.APPROVED && app.handoverEmail) {
			const hoEm = app.handoverEmail.toLowerCase();
			const hoList = approvedHandoverByEmail.get(hoEm) || [];
			hoList.push(app);
			approvedHandoverByEmail.set(hoEm, hoList);
		}
	}

	// Per-day department away counter for overlap alerts
	const awayCountByDayDept = new Map<number, Map<string, number>>();
	const matrix: WallchartStaffRow[] = [];

	for (const staff of visibleStaff) {
		const em = staff.email.toLowerCase();
		const staffApps = appsByEmail.get(em) || [];
		const staffHandovers = approvedHandoverByEmail.get(em) || [];
		const days: WallchartDayCell[] = [];

		for (let d = 1; d <= daysInMonth; d++) {
			const dt = new Date(year, month - 1, d);
			const dow = dt.getDay();
			const dateStr = formatLocalDate(dt);

			if (dow === 0 || dow === 6) {
				days.push({ day: d, date: dateStr, status: 'weekend', detail: dow === 0 ? 'Sunday' : 'Saturday' });
				continue;
			}

			const holidayName = holidayByDay.get(d);
			if (holidayName) {
				days.push({ day: d, date: dateStr, status: 'holiday', detail: holidayName });
				continue;
			}

			const matchingApproved = staffApps.find(
				(a) => a.status === LEAVE_STATUS.APPROVED && a.startDate <= dateStr && a.endDate >= dateStr
			);
			const matchingPending = !matchingApproved
				? staffApps.find(
						(a) => a.status === LEAVE_STATUS.PENDING && a.startDate <= dateStr && a.endDate >= dateStr
					)
				: undefined;
			const activeLeave = matchingApproved || matchingPending;

			if (activeLeave) {
				const isApproved = activeLeave.status === LEAVE_STATUS.APPROVED;
				const lt = activeLeave.leaveType || 'Annual Leave';
				days.push({
					day: d,
					date: dateStr,
					status: isApproved ? 'leave' : 'pending',
					detail: lt,
					code: lt.slice(0, 2).toUpperCase(),
					appId: activeLeave.appId
				});
				const deptKey = staff.department || 'Unassigned';
				const dayMap = awayCountByDayDept.get(d) || new Map<string, number>();
				dayMap.set(deptKey, (dayMap.get(deptKey) || 0) + 1);
				awayCountByDayDept.set(d, dayMap);
				continue;
			}

			const covering = staffHandovers.find((a) => a.startDate <= dateStr && a.endDate >= dateStr);
			if (covering) {
				days.push({
					day: d,
					date: dateStr,
					status: 'handover',
					detail: `Covering for ${covering.name} (${covering.leaveType})`,
					appId: covering.appId
				});
				continue;
			}

			days.push({ day: d, date: dateStr, status: 'working', detail: 'Available' });
		}

		matrix.push({
			email: staff.email,
			name: staff.name,
			department: staff.department,
			role: staff.role,
			days
		});
	}

	const deptOverlaps: WallchartDeptOverlap[] = [];
	for (let d = 1; d <= daysInMonth; d++) {
		const dayMap = awayCountByDayDept.get(d);
		if (!dayMap) continue;
		const conflicts: { department: string; count: number }[] = [];
		for (const [department, count] of dayMap.entries()) {
			if (count >= 2) conflicts.push({ department, count });
		}
		if (conflicts.length > 0) {
			conflicts.sort((a, b) => b.count - a.count);
			deptOverlaps.push({
				day: d,
				date: `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
				conflicts
			});
		}
	}

	return {
		success: true,
		data: {
			year,
			month,
			daysInMonth,
			scope,
			departments,
			holidays,
			matrix,
			deptOverlaps,
			totalStaff: matrix.length
		}
	};
}

export const CLEAR_DATA_CONFIRMATION_PHRASE = 'CLEAR ALL DATA';

/**
 * Super-Admin-only transactional data wipe.
 * Clears all transactional & staff data while preserving:
 *   - The Super Admin account (with leave/deficit/BFW/TOIL/sick counters reset to a clean baseline)
 *   - The Super Admin's active session(s)
 *   - `system_config` (governance flags & settings)
 *   - `gazetted_holidays` (custom Kenya public holidays)
 * Requires:
 *   1. Active Super Admin role/account
 *   2. Exact confirmation phrase: "CLEAR ALL DATA"
 *   3. Verified current password of the Super Admin
 */
export async function clearSystemData(
	actor: SessionUser,
	payload: { confirmationPhrase?: string; currentPassword?: string }
): Promise<EngineResult> {
	if (normalizeRole(actor.role) !== 'admin') {
		return { success: false, error: 'Super Administrator access is required to clear system data' };
	}

	const phrase = (payload.confirmationPhrase || '').trim();
	if (phrase !== CLEAR_DATA_CONFIRMATION_PHRASE) {
		return {
			success: false,
			error: `Confirmation phrase must match "${CLEAR_DATA_CONFIRMATION_PHRASE}" exactly`
		};
	}

	const currentPassword = String(payload.currentPassword || '');
	if (!currentPassword) {
		return { success: false, error: 'Your current Super Admin password is required to authorize this action' };
	}

	const configuredSuperEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() || '';

	return withDbTransaction<EngineResult>(async (tx) => {
		let superAdmin: StaffRow | undefined;

		if (configuredSuperEmail) {
			if (actor.email.toLowerCase() !== configuredSuperEmail) {
				return {
					success: false,
					error: 'Only the configured Super Admin account can perform a system data reset'
				};
			}
			const rows = await tx
				.select()
				.from(staffTable)
				.where(and(sql`LOWER(${staffTable.email}) = ${configuredSuperEmail}`, eq(staffTable.active, true)))
				.limit(1)
				.for('update');
			superAdmin = rows[0];
		} else {
			const admins = await tx
				.select()
				.from(staffTable)
				.where(and(sql`LOWER(${staffTable.role}) = 'admin'`, eq(staffTable.active, true)))
				.orderBy(asc(staffTable.id))
				.limit(1)
				.for('update');
			const primaryAdmin = admins[0];
			if (!primaryAdmin || primaryAdmin.email.toLowerCase() !== actor.email.toLowerCase()) {
				return {
					success: false,
					error: 'Only the primary Super Admin account can perform a system data reset'
				};
			}
			superAdmin = primaryAdmin;
		}

		if (!superAdmin) {
			return { success: false, error: 'Super Admin account not found or inactive' };
		}

		if (!superAdmin.passwordHash) {
			return {
				success: false,
				error: 'Super Admin account has no local password set; set a password before authorizing a system reset'
			};
		}

		const passwordValid = await verifyPassword(currentPassword, superAdmin.passwordHash);
		if (!passwordValid) {
			return { success: false, error: 'Current Super Admin password is incorrect' };
		}

		const countRows = (res: unknown): number => {
			if (Array.isArray(res) && res[0] && typeof (res[0] as { affectedRows?: number }).affectedRows === 'number') {
				return Number((res[0] as { affectedRows: number }).affectedRows);
			}
			if (res && typeof (res as { affectedRows?: number }).affectedRows === 'number') {
				return Number((res as { affectedRows: number }).affectedRows);
			}
			return 0;
		};

		const deletedApplications = countRows(await tx.delete(leaveApplications));
		const deletedAwards = countRows(await tx.delete(compensationAwards));
		const deletedClaims = countRows(await tx.delete(compensationClaims));
		const deletedBlackouts = countRows(await tx.delete(blackoutPeriods));
		const deletedResetLogs = countRows(await tx.delete(annualResetLogs));
		const deletedAuditLogs = countRows(await tx.delete(auditLogs));
		const deletedSessions = countRows(await tx.delete(sessions).where(ne(sessions.staffId, superAdmin.id)));
		const deletedStaff = countRows(await tx.delete(staffTable).where(ne(staffTable.id, superAdmin.id)));

		const now = new Date();
		const firstOfCurrentMonth = formatLocalDate(new Date(now.getFullYear(), now.getMonth(), 1));
		const nextYearJan1 = `${now.getFullYear() + 1}-01-01`;

		await tx
			.update(staffTable)
			.set({
				role: 'admin',
				active: true,
				supervisorEmail: null,
				supervisorName: null,
				accruedYearToDate: '0.000',
				usedYearToDate: '0.000',
				availableBalance: '0.000',
				totalAccruedSinceJoin: '0.000',
				lastAccrualDate: null,
				nextAccrualDate: firstOfCurrentMonth,
				annualDeficitAmount: '0.000',
				annualDeficitInitialCarried: '0.000',
				annualDeficitFromYear: null,
				annualDeficitRecoveryJson: [],
				bfwDays: '0.000',
				bfwOriginalGrant: '0.000',
				bfwExpiryDate: null,
				bfwYearEarned: null,
				bfwYearExpires: null,
				bfwIsExpired: false,
				bfwNote: null,
				compBalance: '0.000',
				compUsed: '0.000',
				compEarnedYtd: '0.000',
				compLastCredited: null,
				sickUsed: '0.000',
				sickResetDate: nextYearJan1,
				actingSupervisorActive: false,
				actingSupervisorEmail: null,
				actingSupervisorName: null,
				actingSupervisorStartDate: null,
				actingSupervisorEndDate: null,
				actingSupervisorNotes: null,
				leaveHistoryJson: {}
			})
			.where(eq(staffTable.id, superAdmin.id));

		const summary = {
			preservedSuperAdmin: superAdmin.email,
			preservedTables: ['system_config', 'gazetted_holidays'],
			deleted: {
				staff: deletedStaff,
				sessions: deletedSessions,
				leaveApplications: deletedApplications,
				compensationClaims: deletedClaims,
				compensationAwards: deletedAwards,
				blackoutPeriods: deletedBlackouts,
				annualResetLogs: deletedResetLogs,
				auditLogs: deletedAuditLogs
			}
		};

		await insertAuditLog('CLEAR_SYSTEM_DATA', superAdmin.email, summary, tx);

		return {
			success: true,
			data: summary,
			message: `Cleared ${deletedStaff} staff account(s), ${deletedApplications} leave application(s), and all transactional records. Preserved Super Admin (${superAdmin.email}), system configuration, and custom holidays.`
		};
	});
}
