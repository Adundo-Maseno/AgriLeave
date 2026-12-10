import crypto from 'node:crypto';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { query, queryOne, withTransaction } from '$lib/server/db';
import { hashPassword, isAdminOrHR, isSupervisorOrAbove, normalizeRole, type SessionUser } from '$lib/server/auth';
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
	STUDY: 'Study Leave'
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

export interface EngineResult<T = unknown> {
	success: boolean;
	data?: T;
	error?: string;
	message?: string;
}

export interface StaffRow extends RowDataPacket {
	id: number;
	email: string;
	name: string;
	role: string;
	department: string;
	supervisor_email: string | null;
	supervisor_name: string | null;
	working_hours_per_day: number;
	join_date: string | null;
	eligible_for_leave: number;
	active: number;
	must_change_password: number;
	monthly_accrual_rate: number;
	accrued_year_to_date: number;
	used_year_to_date: number;
	available_balance: number;
	total_accrued_since_join: number;
	last_accrual_date: string | null;
	next_accrual_date: string | null;
	annual_deficit_amount: number;
	annual_deficit_initial_carried: number;
	annual_deficit_from_year: number | null;
	annual_deficit_recovery_json: string | unknown[] | null;
	bfw_days: number;
	bfw_original_grant: number | null;
	bfw_expiry_date: string | null;
	bfw_year_earned: number | null;
	bfw_year_expires: number | null;
	bfw_is_expired: number;
	bfw_note: string | null;
	comp_balance: number;
	comp_used: number;
	comp_earned_ytd: number;
	comp_last_credited: Date | string | null;
	sick_used: number;
	sick_reset_date: string | null;
	acting_supervisor_active: number;
	acting_supervisor_email: string | null;
	acting_supervisor_name: string | null;
	acting_supervisor_start_date: string | null;
	acting_supervisor_end_date: string | null;
	acting_supervisor_notes: string | null;
	leave_history_json: string | Record<string, unknown> | null;
	metadata_json: string | Record<string, unknown> | null;
}

export interface LeaveApplicationRow extends RowDataPacket {
	id: number;
	app_id: string;
	staff_id: number | null;
	email: string;
	name: string;
	department: string;
	role: string;
	leave_type: string;
	leave_mode: string;
	start_date: string;
	end_date: string;
	hours: number | null;
	duration: number;
	calendar_days: number;
	reason: string;
	status: string;
	approval_stage: string | null;
	requires_dual_approval: number;
	date_applied: string | null;
	processed_date: Date | string | null;
	processed_by: string | null;
	comment: string | null;
	supervisor_name: string | null;
	supervisor_email: string | null;
	supervisor_approval_json: string | Record<string, unknown> | null;
	hr_approval_json: string | Record<string, unknown> | null;
	working_hours_per_day: number;
	deduct_from_annual: number;
	deduct_from_brought_forward: number;
	deduct_from_sick: number;
	deduct_from_compensation: number;
	original_bfw_grant: number | null;
	bfw_expiry_date: string | null;
	bfw_year_earned: number | null;
	bfw_year_expires: number | null;
	cancelled_date: Date | string | null;
	cancelled_by: string | null;
	cancel_reason: string | null;
	attachment: string | null;
	attachment_url: string | null;
	attachment_file_id: string | null;
	attachment_file_name: string | null;
	attachment_name: string | null;
	handover_email: string | null;
	handover_name: string | null;
	handover_colleague_email: string | null;
	handover_colleague_name: string | null;
	handover_notes: string | null;
	handover_status: string | null;
	handover_tasks_json: string | unknown[] | null;
	vacation_responder_configured: number;
	calendar_event_id: string | null;
	metadata_json: string | Record<string, unknown> | null;
	created_at: Date | string;
}

export interface HolidayRow extends RowDataPacket {
	id: number;
	holiday_id: string;
	name: string;
	holiday_date: string;
	description: string | null;
	is_recurring: number;
	added_by: string | null;
	added_at: Date | string;
}

export interface BlackoutRow extends RowDataPacket {
	id: number;
	period_id: string;
	name: string;
	department: string;
	start_date: string;
	end_date: string;
	severity: string;
	reason: string | null;
	minimum_staffing: number;
	updated_by: string | null;
}

export interface CompensationClaimRow extends RowDataPacket {
	id: number;
	claim_id: string;
	staff_id: number | null;
	email: string;
	name: string;
	department: string;
	date_worked: string;
	hours_worked: number;
	days_earned: number;
	reason: string;
	location: string | null;
	supervisor_email: string | null;
	status: string;
	date_submitted: Date | string;
	processed_date: Date | string | null;
	processed_by: string | null;
	comment: string | null;
}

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

async function loadCustomHolidayMap(conn?: PoolConnection): Promise<Map<string, string>> {
	const rows = conn
		? ((await conn.execute<HolidayRow[]>('SELECT holiday_date, name FROM gazetted_holidays'))[0] as HolidayRow[])
		: await query<HolidayRow>('SELECT holiday_date, name FROM gazetted_holidays');
	const map = new Map<string, string>();
	for (const r of rows) {
		map.set(formatLocalDate(r.holiday_date), r.name);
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
	if (staff.bfw_year_earned) {
		return calculateEasterDate(Number(staff.bfw_year_earned) + 1);
	}
	if (staff.bfw_year_expires) {
		return calculateEasterDate(Number(staff.bfw_year_expires));
	}
	if (staff.bfw_expiry_date) {
		const parsed = parseLocalDate(staff.bfw_expiry_date);
		if (parsed) return parsed;
	}
	return calculateEasterDate(new Date().getFullYear());
}

function calculateNetAnnualPosition(staff: StaffRow): number {
	const accrued = Number(staff.accrued_year_to_date || 0);
	const used = Number(staff.used_year_to_date || 0);
	const priorDeficit =
		staff.annual_deficit_from_year != null
			? Number(staff.annual_deficit_initial_carried || staff.annual_deficit_amount || 0)
			: 0;
	return round3(accrued - used + priorDeficit);
}

function calculateAvailableAnnual(staff: StaffRow): number {
	if (!staff.eligible_for_leave) return 0;
	return Math.max(0, calculateNetAnnualPosition(staff));
}

function calculateAvailableBroughtForward(staff: StaffRow): {
	available: number;
	isExpired: boolean;
	expiryDate: string;
} {
	const easter = getEasterExpiryDateForStaff(staff);
	const today = parseLocalDate(new Date())!;
	const isExpired = Boolean(staff.bfw_is_expired) || today > easter;
	const available = isExpired ? 0 : Math.max(0, Number(staff.bfw_days || 0));
	return {
		available: round3(available),
		isExpired,
		expiryDate: formatLocalDate(easter)
	};
}

async function getConfigMap(conn?: PoolConnection): Promise<Record<string, string>> {
	const rows = conn
		? ((await conn.execute<RowDataPacket[]>('SELECT config_key, config_value FROM system_config'))[0] as RowDataPacket[])
		: await query<RowDataPacket>('SELECT config_key, config_value FROM system_config');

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
		feature_vacation_responder: 'true'
	};

	for (const r of rows) {
		defaults[String(r.config_key)] = String(r.config_value);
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
	conn?: PoolConnection
): Promise<void> {
	const sql = `INSERT INTO audit_logs (action, performed_by, details_json) VALUES (?, ?, ?)`;
	const params = [action, performedBy, JSON.stringify(details)];
	if (conn) {
		await conn.execute(sql, params);
	} else {
		await query(sql, params);
	}
}

async function getHREmails(conn?: PoolConnection): Promise<string[]> {
	const rows = conn
		? ((await conn.execute<RowDataPacket[]>(
				`SELECT email FROM staff WHERE active = 1 AND role IN ('admin', 'hr')`
			))[0] as RowDataPacket[])
		: await query<RowDataPacket>(
				`SELECT email FROM staff WHERE active = 1 AND role IN ('admin', 'hr')`
			);
	return rows.map((r) => String(r.email));
}

function toNotificationApp(row: LeaveApplicationRow): LeaveNotificationApplication {
	return {
		id: row.app_id,
		email: row.email,
		name: row.name,
		department: row.department,
		leaveType: row.leave_type,
		leaveMode: row.leave_mode,
		startDate: formatLocalDate(row.start_date),
		endDate: formatLocalDate(row.end_date),
		hours: row.hours != null ? Number(row.hours) : null,
		duration: Number(row.duration),
		reason: row.reason,
		supervisorEmail: row.supervisor_email,
		supervisorName: row.supervisor_name,
		handoverEmail: row.handover_email,
		handoverName: row.handover_name,
		handoverNotes: row.handover_notes,
		handoverStatus: row.handover_status,
		comment: row.comment,
		processedBy: row.processed_by,
		calendarEventId: row.calendar_event_id
	};
}

function formatStaffBalances(staff: StaffRow, sickAllocation: number = LEAVE_POLICY.SICK_LEAVE) {
	const netAnnual = calculateNetAnnualPosition(staff);
	const availableAnnual = Math.max(0, netAnnual);
	const deficit = netAnnual < 0 ? round3(Math.abs(netAnnual)) : 0;
	const bfw = calculateAvailableBroughtForward(staff);
	const compBalance = round3(Math.max(0, Number(staff.comp_balance || 0)));
	const sickUsed = round3(Number(staff.sick_used || 0));
	const sickAvailable = round3(Math.max(0, sickAllocation - sickUsed));

	return {
		annual: {
			entitlement: round3(Number(staff.monthly_accrual_rate || 1.75) * 12),
			accrued: round3(Number(staff.accrued_year_to_date || 0)),
			used: round3(Number(staff.used_year_to_date || 0)),
			available: round3(availableAnnual),
			netPosition: round3(netAnnual),
			deficit,
			monthlyRate: Number(staff.monthly_accrual_rate || 1.75),
			nextAccrualDate: staff.next_accrual_date
		},
		broughtForward: {
			available: bfw.available,
			originalGrant: Number(staff.bfw_original_grant ?? staff.bfw_days ?? 0),
			expiryDate: bfw.expiryDate,
			isExpired: bfw.isExpired
		},
		compensation: {
			balance: compBalance,
			used: round3(Number(staff.comp_used || 0)),
			earnedYtd: round3(Number(staff.comp_earned_ytd || 0))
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
		id: row.app_id,
		email: row.email,
		name: row.name,
		department: row.department,
		role: row.role,
		leaveType: row.leave_type,
		leaveMode: row.leave_mode,
		startDate: formatLocalDate(row.start_date),
		endDate: formatLocalDate(row.end_date),
		hours: row.hours != null ? Number(row.hours) : null,
		duration: Number(row.duration),
		calendarDays: Number(row.calendar_days),
		reason: row.reason,
		status: row.status,
		approvalStage: row.approval_stage,
		requiresDualApproval: Boolean(row.requires_dual_approval),
		dateApplied: row.date_applied ? formatLocalDate(row.date_applied) : null,
		processedDate: row.processed_date ? new Date(row.processed_date).toISOString() : null,
		processedBy: row.processed_by,
		comment: row.comment,
		supervisorName: row.supervisor_name,
		supervisorEmail: row.supervisor_email,
		supervisorApproval: parseJson(row.supervisor_approval_json, null),
		hrApproval: parseJson(row.hr_approval_json, null),
		deductions: {
			annual: Number(row.deduct_from_annual || 0),
			broughtForward: Number(row.deduct_from_brought_forward || 0),
			sick: Number(row.deduct_from_sick || 0),
			compensation: Number(row.deduct_from_compensation || 0)
		},
		handoverEmail: row.handover_email,
		handoverName: row.handover_name,
		handoverNotes: row.handover_notes,
		handoverStatus: row.handover_status || 'None',
		handoverTasks: parseJson<unknown[]>(row.handover_tasks_json, []),
		attachmentUrl: row.attachment_url || row.attachment,
		metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
		createdAt: new Date(row.created_at).toISOString()
	};
}

// =============================================
// 1. BOOTSTRAP & DASHBOARD
// =============================================

export async function getBootstrapData(user: SessionUser) {
	const [dashboard, holidaysRes, blackoutsRes, staffList] = await Promise.all([
		getDashboardData(user),
		getGazettedHolidays(),
		getBlackoutPeriods(),
		query<RowDataPacket>(
			`SELECT email, name, role, department FROM staff WHERE active = 1 ORDER BY name ASC`
		)
	]);

	return {
		user,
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

export async function getDashboardData(user: SessionUser): Promise<EngineResult> {
	const staff = await queryOne<StaffRow>(
		`SELECT * FROM staff WHERE id = ? AND active = 1 LIMIT 1`,
		[user.id]
	);
	if (!staff) return { success: false, error: 'Staff record not found' };

	const cfg = await getConfigMap();
	const sickAllocation = Number(cfg.sick_leave_allocation || LEAVE_POLICY.SICK_LEAVE);
	const balances = formatStaffBalances(staff, sickAllocation);

	const recentApps = await query<LeaveApplicationRow>(
		`SELECT * FROM leave_applications WHERE LOWER(email) = LOWER(?) ORDER BY created_at DESC LIMIT 10`,
		[user.email]
	);

	const upcomingHolidaysRes = await getGazettedHolidays();

	let pendingApprovalsCount = 0;
	if (isSupervisorOrAbove(user)) {
		const pendingList = await getPendingApplications(user);
		pendingApprovalsCount = Array.isArray(pendingList.data) ? pendingList.data.length : 0;
	}

	const handoverRequests = await getMyHandoverRequests(user);
	const holidayItems = Array.isArray(upcomingHolidaysRes.data) ? upcomingHolidaysRes.data : [];
	const handoverItems = Array.isArray(handoverRequests.data)
		? (handoverRequests.data as Array<{ handoverStatus: string }>)
		: [];

	return {
		success: true,
		data: {
			user,
			balances,
			recentApplications: recentApps.map(mapApplicationDto),
			upcomingHolidays: holidayItems.slice(0, 8),
			pendingApprovalsCount,
			pendingHandoversCount: handoverItems.filter((h) => h.handoverStatus === 'Pending').length,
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
	isHourly = false
): Promise<EngineResult> {
	const staff = await queryOne<StaffRow>(
		`SELECT * FROM staff WHERE LOWER(email) = LOWER(?) AND active = 1 LIMIT 1`,
		[email]
	);
	if (!staff) return { success: false, error: 'User not found' };
	if (!staff.eligible_for_leave) return { success: false, error: 'Staff is not eligible for leave' };

	const cfg = await getConfigMap();
	const sickAllocation = Number(cfg.sick_leave_allocation || LEAVE_POLICY.SICK_LEAVE);

	const effectiveDays = isHourly
		? round3(duration / Number(staff.working_hours_per_day || LEAVE_POLICY.WORKING_HOURS_PER_DAY))
		: round3(duration);

	if (effectiveDays <= 0) {
		return { success: false, error: 'Leave duration must be greater than 0' };
	}

	const deductions = { annual: 0, broughtForward: 0, sick: 0, compensation: 0 };
	const availableAnnual = calculateAvailableAnnual(staff);
	const bfw = calculateAvailableBroughtForward(staff);
	const availableCompensation = round3(Math.max(0, Number(staff.comp_balance || 0)));
	const sickAvailable = round3(Math.max(0, sickAllocation - Number(staff.sick_used || 0)));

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
			return { success: false, error: 'Maternity leave cannot exceed 90 days per occurrence' };
		}
	} else if (leaveType === LEAVE_TYPES.PATERNITY) {
		if (effectiveDays > 14) {
			return { success: false, error: 'Paternity leave cannot exceed 14 days per occurrence' };
		}
	} else if (leaveType === LEAVE_TYPES.COMPASSIONATE) {
		if (effectiveDays > 5) {
			return { success: false, error: 'Compassionate leave cannot exceed 5 working days per occurrence' };
		}
	} else if (leaveType === LEAVE_TYPES.STUDY) {
		// Study leave does not deduct annual pool
	} else {
		// 4-tier waterfall: Compensation -> Brought Forward -> Annual -> Deficit (up to 6-month cap)
		let remaining = effectiveDays;

		if (availableCompensation > 0) {
			const useComp = round3(Math.min(availableCompensation, remaining));
			deductions.compensation = useComp;
			remaining = round3(remaining - useComp);
		}

		if (remaining > 0 && bfw.available > 0) {
			const useBfw = round3(Math.min(bfw.available, remaining));
			deductions.broughtForward = useBfw;
			remaining = round3(remaining - useBfw);
		}

		if (remaining > 0 && availableAnnual > 0) {
			const useAnnual = round3(Math.min(availableAnnual, remaining));
			deductions.annual = useAnnual;
			remaining = round3(remaining - useAnnual);
		}

		if (remaining > 0) {
			const currentNet = calculateNetAnnualPosition(staff);
			const monthlyRate = Number(staff.monthly_accrual_rate || LEAVE_POLICY.MONTHLY_ACCRUAL_RATE);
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
	const isSick = payload.leaveType === LEAVE_TYPES.SICK;
	if (!isSick && start < today) {
		return { success: false, error: 'Start date cannot be in the past' };
	}
	if (end < start) {
		return { success: false, error: 'End date must be after start date' };
	}

	const startStr = formatLocalDate(start);
	const endStr = formatLocalDate(end);

	const txResult = await withTransaction<EngineResult & { _notifyApp?: LeaveNotificationApplication }>(async (conn) => {
		const [staffRows] = await conn.execute<StaffRow[]>(
			`SELECT * FROM staff WHERE id = ? AND active = 1 FOR UPDATE`,
			[user.id]
		);
		const staff = staffRows[0];
		if (!staff) return { success: false, error: 'User not found in system' };
		if (!staff.eligible_for_leave) return { success: false, error: 'You are not eligible for leave' };

		const cfg = await getConfigMap(conn);
		if (payload.leaveType === LEAVE_TYPES.COMPENSATION && !isFeatureEnabled(cfg, 'feature_compensation_leave')) {
			return { success: false, error: 'Compensation leave requests are currently disabled by policy' };
		}
		if (isHourly && !isFeatureEnabled(cfg, 'feature_hourly_leave')) {
			return { success: false, error: 'Hourly / partial-day leave requests are currently disabled by policy' };
		}

		const customHolidays = await loadCustomHolidayMap(conn);
		let duration = 0;
		let calendarDays = 0;
		let hours: number | null = null;
		let holidaysExcluded: string[] = [];

		if (isHourly) {
			const hrs = Number(payload.hours || 0);
			if (hrs < LEAVE_POLICY.MIN_LEAVE_HOURS || hrs > LEAVE_POLICY.MAX_LEAVE_HOURS) {
				return {
					success: false,
					error: `Hours must be between ${LEAVE_POLICY.MIN_LEAVE_HOURS} and ${LEAVE_POLICY.MAX_LEAVE_HOURS}`
				};
			}
			hours = hrs;
			const whpd = Number(staff.working_hours_per_day || LEAVE_POLICY.WORKING_HOURS_PER_DAY);
			duration = round3(hrs / whpd);
		} else {
			const calc = computeBusinessDays(start, end, customHolidays);
			duration = calc.businessDays;
			calendarDays = calc.calendarDays;
			holidaysExcluded = calc.holidaysExcluded;
			if (duration < LEAVE_POLICY.MIN_LEAVE_DURATION) {
				return {
					success: false,
					error: `Minimum leave duration is ${LEAVE_POLICY.MIN_LEAVE_DURATION} business days`
				};
			}
		}

		// Overlap check
		const [overlaps] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT app_id, status, start_date, end_date
			 FROM leave_applications
			 WHERE LOWER(email) = LOWER(?)
			   AND status IN ('Pending', 'Approved')
			   AND start_date <= ?
			   AND end_date >= ?
			 FOR UPDATE`,
			[staff.email, endStr, startStr]
		);
		if (overlaps.length > 0) {
			const ex = overlaps[0];
			return {
				success: false,
				error: `You already have an active (${ex.status}) leave application (${ex.app_id}) from ${formatLocalDate(ex.start_date)} to ${formatLocalDate(ex.end_date)} that overlaps with these dates.`
			};
		}

		// Blackout period check
		const [blackouts] = await conn.execute<BlackoutRow[]>(
			`SELECT * FROM blackout_periods
			 WHERE start_date <= ? AND end_date >= ?
			   AND (LOWER(department) = 'all' OR LOWER(department) = LOWER(?))`,
			[endStr, startStr, staff.department]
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
			const [deptStaff] = await conn.execute<RowDataPacket[]>(
				`SELECT COUNT(*) AS cnt FROM staff WHERE active = 1 AND LOWER(department) = LOWER(?)`,
				[staff.department]
			);
			const totalDeptStaff = Number(deptStaff[0]?.cnt || 0);
			if (totalDeptStaff > 1) {
				const [awayRows] = await conn.execute<RowDataPacket[]>(
					`SELECT COUNT(DISTINCT LOWER(email)) AS cnt
					 FROM leave_applications
					 WHERE status = 'Approved'
					   AND LOWER(department) = LOWER(?)
					   AND LOWER(email) <> LOWER(?)
					   AND start_date <= ? AND end_date >= ?`,
					[staff.department, staff.email, endStr, startStr]
				);
				const awayCount = Number(awayRows[0]?.cnt || 0);
				const minReq = blackouts.find((b) => b.minimum_staffing)?.minimum_staffing ?? 2;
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
			isHourly
		);
		if (!balCheck.success) {
			return balCheck;
		}
		const balData = balCheck.data as {
			deductions: { annual: number; broughtForward: number; sick: number; compensation: number };
			willBorrow: number;
			projectedDeficit: number;
		};

		// Supervisor routing & self-supervision guard
		let supervisorEmail = staff.supervisor_email || '';
		let supervisorName = staff.supervisor_name || '';
		if (supervisorEmail) {
			const sLower = supervisorEmail.toLowerCase().trim();
			if (sLower === staff.email.toLowerCase().trim() || sLower === staff.name.toLowerCase().trim()) {
				supervisorEmail = 'jayne@agri-experience.com';
				supervisorName = 'Jayne Ngugi';
			} else if (!supervisorName) {
				const [supRows] = await conn.execute<RowDataPacket[]>(
					`SELECT name FROM staff WHERE LOWER(email) = LOWER(?) LIMIT 1`,
					[supervisorEmail]
				);
				supervisorName = supRows[0]?.name ? String(supRows[0].name) : '';
			}
		}

		// Handover details
		const handoverEnabled = isFeatureEnabled(cfg, 'feature_handover_tasks');
		const handoverEmail = handoverEnabled ? (payload.handoverEmail || '').trim() : '';
		let handoverName = handoverEnabled ? (payload.handoverName || '').trim() : '';
		const handoverNotes = handoverEnabled ? (payload.handoverNotes || '').trim() : '';
		if (handoverEmail && !handoverName) {
			const [hoRows] = await conn.execute<RowDataPacket[]>(
				`SELECT name FROM staff WHERE LOWER(email) = LOWER(?) LIMIT 1`,
				[handoverEmail]
			);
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

		await conn.execute<ResultSetHeader>(
			`INSERT INTO leave_applications (
				app_id, staff_id, email, name, department, role, leave_type, leave_mode,
				start_date, end_date, hours, duration, calendar_days, reason, status,
				approval_stage, requires_dual_approval, date_applied, supervisor_name, supervisor_email,
				working_hours_per_day, deduct_from_annual, deduct_from_brought_forward,
				deduct_from_sick, deduct_from_compensation, attachment_url, attachment_name,
				handover_email, handover_name, handover_colleague_email, handover_colleague_name,
				handover_notes, handover_status, handover_tasks_json, metadata_json
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				appId,
				staff.id,
				staff.email,
				staff.name,
				staff.department,
				staff.role,
				payload.leaveType,
				isHourly ? 'Hourly' : 'Daily',
				startStr,
				endStr,
				hours,
				duration,
				calendarDays,
				payload.reason.trim(),
				approvalStage,
				requiresDualApproval ? 1 : 0,
				dateApplied,
				supervisorName || null,
				supervisorEmail || null,
				staff.working_hours_per_day,
				balData.deductions.annual,
				balData.deductions.broughtForward,
				balData.deductions.sick,
				balData.deductions.compensation,
				payload.attachmentUrl || null,
				payload.attachmentName || null,
				handoverEmail || null,
				handoverName || null,
				handoverEmail || null,
				handoverName || null,
				handoverNotes || null,
				handoverEmail ? 'Pending' : 'None',
				JSON.stringify(handoverTasks),
				JSON.stringify(metadata)
			]
		);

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
			conn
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
			_notifyApp: notifyApp
		};
	});

	if (txResult.success && txResult._notifyApp) {
		const app = txResult._notifyApp;
		if (app.supervisorEmail) {
			notifyApplicationSubmitted(app).catch(() => {});
		}
		if (app.handoverEmail) {
			notifyHandoverNominated(app).catch(() => {});
		}
		delete txResult._notifyApp;
	}

	return txResult;
}

// =============================================
// 3. APPROVALS, BATCH DECISIONS, CANCEL & AMEND
// =============================================

async function isActiveActingSupervisorFor(
	conn: PoolConnection,
	primarySupervisorEmail: string | null,
	candidateEmail: string
): Promise<boolean> {
	if (!primarySupervisorEmail) return false;
	const [rows] = await conn.execute<StaffRow[]>(
		`SELECT acting_supervisor_active, acting_supervisor_email,
		        acting_supervisor_start_date, acting_supervisor_end_date
		 FROM staff WHERE LOWER(email) = LOWER(?) AND active = 1 LIMIT 1`,
		[primarySupervisorEmail]
	);
	const sup = rows[0];
	if (!sup || !sup.acting_supervisor_active || !sup.acting_supervisor_email) return false;
	if (sup.acting_supervisor_email.toLowerCase().trim() !== candidateEmail.toLowerCase().trim()) {
		return false;
	}
	const today = parseLocalDate(new Date())!;
	const s = parseLocalDate(sup.acting_supervisor_start_date);
	const e = parseLocalDate(sup.acting_supervisor_end_date);
	return Boolean(s && e && today >= s && today <= e);
}

async function applyStaffLeaveDeductions(
	conn: PoolConnection,
	app: LeaveApplicationRow
): Promise<void> {
	const [staffRows] = await conn.execute<StaffRow[]>(
		`SELECT * FROM staff WHERE LOWER(email) = LOWER(?) FOR UPDATE`,
		[app.email]
	);
	const staff = staffRows[0];
	if (!staff || !staff.eligible_for_leave) return;

	const dAnnual = Number(app.deduct_from_annual || 0);
	const dBfw = Number(app.deduct_from_brought_forward || 0);
	const dSick = Number(app.deduct_from_sick || 0);
	const dComp = Number(app.deduct_from_compensation || 0);

	const newUsedYtd = round3(Number(staff.used_year_to_date || 0) + dAnnual);
	const newBfw = round3(Math.max(0, Number(staff.bfw_days || 0) - dBfw));
	const newSickUsed = round3(Number(staff.sick_used || 0) + dSick);
	const newCompBal = round3(Math.max(0, Number(staff.comp_balance || 0) - dComp));
	const newCompUsed = round3(Number(staff.comp_used || 0) + dComp);

	const accrued = Number(staff.accrued_year_to_date || 0);
	const priorDeficit =
		staff.annual_deficit_from_year != null
			? Number(staff.annual_deficit_initial_carried || staff.annual_deficit_amount || 0)
			: 0;
	const netAfter = round3(accrued - newUsedYtd + priorDeficit);
	const availableAfter = Math.max(0, netAfter);
	const deficitAfter = Math.min(0, netAfter);

	const yearKey = String(new Date().getFullYear());
	const history = parseJson<Record<string, Record<string, number>>>(staff.leave_history_json, {});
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

	await conn.execute<ResultSetHeader>(
		`UPDATE staff
		 SET used_year_to_date = ?,
		     available_balance = ?,
		     annual_deficit_amount = ?,
		     bfw_days = ?,
		     sick_used = ?,
		     comp_balance = ?,
		     comp_used = ?,
		     leave_history_json = ?
		 WHERE id = ?`,
		[
			newUsedYtd,
			availableAfter,
			deficitAfter,
			newBfw,
			newSickUsed,
			newCompBal,
			newCompUsed,
			JSON.stringify(history),
			staff.id
		]
	);
}

async function rollbackStaffLeaveDeductions(
	conn: PoolConnection,
	app: LeaveApplicationRow,
	refundLimit?: number
): Promise<void> {
	const [staffRows] = await conn.execute<StaffRow[]>(
		`SELECT * FROM staff WHERE LOWER(email) = LOWER(?) FOR UPDATE`,
		[app.email]
	);
	const staff = staffRows[0];
	if (!staff || !staff.eligible_for_leave) return;

	let rem = refundLimit !== undefined ? refundLimit : Number(app.duration || 0);
	const dAnnual = Math.min(rem, Number(app.deduct_from_annual || 0));
	rem = round3(rem - dAnnual);
	const dBfw = Math.min(rem, Number(app.deduct_from_brought_forward || 0));
	rem = round3(rem - dBfw);
	const dComp = Math.min(rem, Number(app.deduct_from_compensation || 0));
	rem = round3(rem - dComp);
	const dSick = Math.min(rem, Number(app.deduct_from_sick || 0));

	const newUsedYtd = round3(Math.max(0, Number(staff.used_year_to_date || 0) - dAnnual));
	const newBfw = round3(Number(staff.bfw_days || 0) + dBfw);
	const newSickUsed = round3(Math.max(0, Number(staff.sick_used || 0) - dSick));
	const newCompBal = round3(Number(staff.comp_balance || 0) + dComp);
	const newCompUsed = round3(Math.max(0, Number(staff.comp_used || 0) - dComp));

	const accrued = Number(staff.accrued_year_to_date || 0);
	const priorDeficit =
		staff.annual_deficit_from_year != null
			? Number(staff.annual_deficit_initial_carried || staff.annual_deficit_amount || 0)
			: 0;
	const netAfter = round3(accrued - newUsedYtd + priorDeficit);
	const availableAfter = Math.max(0, netAfter);
	const deficitAfter = Math.min(0, netAfter);

	await conn.execute<ResultSetHeader>(
		`UPDATE staff
		 SET used_year_to_date = ?,
		     available_balance = ?,
		     annual_deficit_amount = ?,
		     bfw_days = ?,
		     sick_used = ?,
		     comp_balance = ?,
		     comp_used = ?
		 WHERE id = ?`,
		[newUsedYtd, availableAfter, deficitAfter, newBfw, newSickUsed, newCompBal, newCompUsed, staff.id]
	);

	if (refundLimit !== undefined) {
		await conn.execute<ResultSetHeader>(
			`UPDATE leave_applications
			 SET deduct_from_annual = ?,
			     deduct_from_brought_forward = ?,
			     deduct_from_compensation = ?,
			     deduct_from_sick = ?
			 WHERE id = ?`,
			[
				round3(Number(app.deduct_from_annual || 0) - dAnnual),
				round3(Number(app.deduct_from_brought_forward || 0) - dBfw),
				round3(Number(app.deduct_from_compensation || 0) - dComp),
				round3(Number(app.deduct_from_sick || 0) - dSick),
				app.id
			]
		);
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
	}

	const txResult = await withTransaction<EngineResult & { _hook?: PostCommitHook }>(async (conn) => {
		const [rows] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT * FROM leave_applications WHERE app_id = ? FOR UPDATE`,
			[appId]
		);
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };
		if (app.status !== LEAVE_STATUS.PENDING) {
			return { success: false, error: 'Application is not in pending status' };
		}

		const isPrimarySup =
			Boolean(app.supervisor_email) &&
			app.supervisor_email!.toLowerCase().trim() === user.email.toLowerCase().trim();
		const isAdmin = user.role === 'admin';
		const isHR = user.role === 'hr';
		const isActing = await isActiveActingSupervisorFor(conn, app.supervisor_email, user.email);

		if (!isPrimarySup && !isAdmin && !isHR && !isActing) {
			return { success: false, error: 'You are not authorized to process this application' };
		}

		const cfg = await getConfigMap(conn);
		const isSpecialized = (
			[LEAVE_TYPES.STUDY, LEAVE_TYPES.MATERNITY, LEAVE_TYPES.PATERNITY] as string[]
		).includes(app.leave_type);
		const requiresDual =
			isFeatureEnabled(cfg, 'feature_multi_tier_approval') &&
			(Boolean(app.requires_dual_approval) || Number(app.duration) > 5 || isSpecialized);

		const isSupOnly = (isPrimarySup || isActing) && !isAdmin && !isHR;
		const isStage1 = !app.approval_stage || app.approval_stage === 'pending_supervisor';
		const hrEmails = await getHREmails(conn);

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

			await conn.execute<ResultSetHeader>(
				`UPDATE leave_applications
				 SET approval_stage = 'pending_hr',
				     supervisor_approval_json = ?,
				     comment = ?
				 WHERE id = ?`,
				[JSON.stringify(supApproval), combinedComment, app.id]
			);

			await insertAuditLog(
				'SUPERVISOR_ENDORSE_LEAVE',
				user.email,
				{ applicationId: appId, nextStage: 'pending_hr' },
				conn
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
					hrEmails
				}
			};
		}

		const newStatus = decision === 'approve' ? LEAVE_STATUS.APPROVED : LEAVE_STATUS.DECLINED;
		const newStage = newStatus === LEAVE_STATUS.APPROVED ? 'approved' : 'declined';
		const processedBy = user.email + (isActing ? ' (Acting Supervisor)' : '');
		const hrApproval =
			newStatus === LEAVE_STATUS.APPROVED && (isAdmin || isHR)
				? JSON.stringify({
						approvedBy: user.email,
						approvedAt: new Date().toISOString(),
						comment: comment || ''
					})
				: app.hr_approval_json
					? JSON.stringify(parseJson(app.hr_approval_json, null))
					: null;

		await conn.execute<ResultSetHeader>(
			`UPDATE leave_applications
			 SET status = ?,
			     approval_stage = ?,
			     processed_date = NOW(),
			     processed_by = ?,
			     comment = ?,
			     hr_approval_json = ?
			 WHERE id = ?`,
			[newStatus, newStage, processedBy, comment || '', hrApproval, app.id]
		);

		if (newStatus === LEAVE_STATUS.APPROVED) {
			await applyStaffLeaveDeductions(conn, app);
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
			conn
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
				hrEmails
			}
		};
	});

	if (txResult.success && txResult._hook) {
		const hook = txResult._hook;
		delete txResult._hook;

		if (hook.stage1Only) {
			notifyHREndorsementRequired(hook.app, hook.hrEmails).catch(() => {});
		} else {
			if (hook.newStatus === LEAVE_STATUS.APPROVED) {
				syncLeaveToCalendar(hook.app)
					.then((eventId) => {
						if (eventId) {
							query(
								`UPDATE leave_applications SET calendar_event_id = ? WHERE app_id = ?`,
								[eventId, hook.app.id]
							).catch(() => {});
						}
					})
					.catch(() => {});

				configureVacationResponder(hook.app)
					.then((res) => {
						if (res.success) {
							query(
								`UPDATE leave_applications SET vacation_responder_configured = 1 WHERE app_id = ?`,
								[hook.app.id]
							).catch(() => {});
						}
					})
					.catch(() => {});

				notifyApplicationApproved(hook.app).catch(() => {});
			} else {
				notifyApplicationDeclined(hook.app).catch(() => {});
			}
			notifyHRDecision(hook.app, hook.newStatus, hook.hrEmails).catch(() => {});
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
	return {
		success: succeeded > 0,
		data: { results, total: items.length, succeeded, failed: items.length - succeeded },
		message: `Processed ${succeeded} of ${items.length} applications`
	};
}

export async function cancelApplication(
	user: SessionUser,
	appId: string,
	reason = ''
): Promise<EngineResult> {
	const txResult = await withTransaction<
		EngineResult & { _wasApproved?: boolean; _app?: LeaveNotificationApplication }
	>(async (conn) => {
		const [rows] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT * FROM leave_applications WHERE app_id = ? FOR UPDATE`,
			[appId]
		);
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
			const leaveEnd = parseLocalDate(app.end_date || app.start_date);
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

		await conn.execute<ResultSetHeader>(
			`UPDATE leave_applications
			 SET status = 'Cancelled',
			     cancelled_date = NOW(),
			     cancelled_by = ?,
			     cancel_reason = ?,
			     comment = ?
			 WHERE id = ?`,
			[user.email, cancelReason, cancelReason, app.id]
		);

		if (wasApproved) {
			await rollbackStaffLeaveDeductions(conn, app);
		}

		await insertAuditLog(
			'CANCEL_APPLICATION',
			user.email,
			{ applicationId: appId, applicant: app.email, wasApproved, reason: cancelReason },
			conn
		);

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
			_app: toNotificationApp(app)
		};
	});

	if (txResult.success && txResult._wasApproved && txResult._app) {
		removeLeaveFromCalendar(txResult._app.calendarEventId).catch(() => {});
		disableVacationResponder(txResult._app.email).catch(() => {});
	}
	delete txResult._wasApproved;
	delete txResult._app;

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

	return withTransaction<EngineResult>(async (conn) => {
		const [rows] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT * FROM leave_applications WHERE app_id = ? FOR UPDATE`,
			[appId]
		);
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };
		if (app.status !== LEAVE_STATUS.APPROVED) {
			return { success: false, error: 'Only Approved leave applications can be amended' };
		}

		const isOwner = app.email.toLowerCase() === user.email.toLowerCase();
		const isSup =
			Boolean(app.supervisor_email) &&
			app.supervisor_email!.toLowerCase() === user.email.toLowerCase();
		if (!isOwner && !isSup && !isAdminOrHR(user)) {
			return { success: false, error: 'You are not authorized to amend this application' };
		}

		const [overlaps] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT app_id, status, start_date, end_date
			 FROM leave_applications
			 WHERE app_id <> ?
			   AND LOWER(email) = LOWER(?)
			   AND status IN ('Pending', 'Approved')
			   AND start_date <= ? AND end_date >= ?`,
			[appId, app.email, endStr, startStr]
		);
		if (overlaps.length > 0) {
			const ex = overlaps[0];
			return {
				success: false,
				error: `Amended dates overlap with existing ${ex.status} application (${ex.app_id}) from ${formatLocalDate(ex.start_date)} to ${formatLocalDate(ex.end_date)}`
			};
		}

		const customHolidays = await loadCustomHolidayMap(conn);
		const calc = computeBusinessDays(start, end, customHolidays);
		const newDuration = calc.businessDays;
		if (newDuration < LEAVE_POLICY.MIN_LEAVE_DURATION) {
			return { success: false, error: 'Amended date range has no working business days' };
		}

		const oldDuration = Number(app.duration);
		const diff = round3(newDuration - oldDuration);

		if (diff > 0) {
			const balCheck = await checkLeaveBalance(app.email, app.leave_type, diff, false);
			if (!balCheck.success) return balCheck;
			const extra = (balCheck.data as { deductions: { annual: number; broughtForward: number; sick: number; compensation: number } }).deductions;

			const deltaApp = {
				...app,
				deduct_from_annual: extra.annual,
				deduct_from_brought_forward: extra.broughtForward,
				deduct_from_sick: extra.sick,
				deduct_from_compensation: extra.compensation
			} as LeaveApplicationRow;

			await applyStaffLeaveDeductions(conn, deltaApp);

			await conn.execute<ResultSetHeader>(
				`UPDATE leave_applications
				 SET deduct_from_annual = deduct_from_annual + ?,
				     deduct_from_brought_forward = deduct_from_brought_forward + ?,
				     deduct_from_sick = deduct_from_sick + ?,
				     deduct_from_compensation = deduct_from_compensation + ?
				 WHERE id = ?`,
				[extra.annual, extra.broughtForward, extra.sick, extra.compensation, app.id]
			);
		} else if (diff < 0) {
			await rollbackStaffLeaveDeductions(conn, app, Math.abs(diff));
		}

		const metadata = parseJson<Record<string, unknown>>(app.metadata_json, {});
		const amendments = Array.isArray(metadata.amendments) ? metadata.amendments : [];
		amendments.push({
			amendedAt: new Date().toISOString(),
			amendedBy: user.email,
			oldStartDate: formatLocalDate(app.start_date),
			oldEndDate: formatLocalDate(app.end_date),
			oldDuration,
			newStartDate: startStr,
			newEndDate: endStr,
			newDuration,
			dayDifference: diff,
			reason: reason || 'Leave dates amended'
		});
		metadata.amendments = amendments;

		await conn.execute<ResultSetHeader>(
			`UPDATE leave_applications
			 SET start_date = ?, end_date = ?, duration = ?, calendar_days = ?, metadata_json = ?
			 WHERE id = ?`,
			[startStr, endStr, newDuration, calc.calendarDays, JSON.stringify(metadata), app.id]
		);

		await insertAuditLog(
			'AMEND_LEAVE_DATES',
			user.email,
			{ applicationId: appId, oldDuration, newDuration, newStartDate: startStr, newEndDate: endStr },
			conn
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

export async function getPendingApplications(user: SessionUser): Promise<EngineResult> {
	if (!isSupervisorOrAbove(user)) {
		return { success: true, data: [] };
	}

	if (isAdminOrHR(user)) {
		const rows = await query<LeaveApplicationRow>(
			`SELECT * FROM leave_applications WHERE status = 'Pending' ORDER BY created_at ASC`
		);
		return { success: true, data: rows.map(mapApplicationDto) };
	}

	// Supervisor: own direct reports OR active acting supervisor delegation
	const rows = await query<LeaveApplicationRow>(
		`SELECT la.*
		 FROM leave_applications la
		 LEFT JOIN staff sup ON LOWER(sup.email) = LOWER(la.supervisor_email)
		 WHERE la.status = 'Pending'
		   AND (la.approval_stage IS NULL OR la.approval_stage IN ('pending_single', 'pending_supervisor'))
		   AND (
		     LOWER(la.supervisor_email) = LOWER(?)
		     OR (
		       sup.acting_supervisor_active = 1
		       AND LOWER(sup.acting_supervisor_email) = LOWER(?)
		       AND CURDATE() BETWEEN sup.acting_supervisor_start_date AND sup.acting_supervisor_end_date
		     )
		   )
		 ORDER BY la.created_at ASC`,
		[user.email, user.email]
	);
	return { success: true, data: rows.map(mapApplicationDto) };
}

export async function getMyApplications(
	user: SessionUser,
	filters: { status?: string; leaveType?: string } = {}
): Promise<EngineResult> {
	const clauses = [`LOWER(email) = LOWER(?)`];
	const params: unknown[] = [user.email];

	if (filters.status) {
		clauses.push(`status = ?`);
		params.push(filters.status);
	}
	if (filters.leaveType) {
		clauses.push(`leave_type = ?`);
		params.push(filters.leaveType);
	}

	const rows = await query<LeaveApplicationRow>(
		`SELECT * FROM leave_applications WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`,
		params
	);
	return { success: true, data: rows.map(mapApplicationDto) };
}

export async function getAllApplications(
	filters: { status?: string; department?: string; email?: string; limit?: number } = {}
): Promise<EngineResult> {
	const clauses: string[] = ['1=1'];
	const params: unknown[] = [];

	if (filters.status) {
		clauses.push(`status = ?`);
		params.push(filters.status);
	}
	if (filters.department) {
		clauses.push(`LOWER(department) = LOWER(?)`);
		params.push(filters.department);
	}
	if (filters.email) {
		clauses.push(`LOWER(email) = LOWER(?)`);
		params.push(filters.email);
	}

	const limit = Math.min(Math.max(Number(filters.limit || 200), 1), 1000);
	const rows = await query<LeaveApplicationRow>(
		`SELECT * FROM leave_applications WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ${limit}`,
		params
	);
	return { success: true, data: rows.map(mapApplicationDto) };
}

export async function checkTeamLeaveClashes(
	department: string,
	startDate: string,
	endDate: string,
	excludeAppId?: string
): Promise<EngineResult> {
	if (!startDate || !endDate) return { success: true, data: [] };

	const params: unknown[] = [department, endDate, startDate];
	let excludeClause = '';
	if (excludeAppId) {
		excludeClause = `AND app_id <> ?`;
		params.push(excludeAppId);
	}

	const rows = await query<LeaveApplicationRow>(
		`SELECT * FROM leave_applications
		 WHERE LOWER(department) = LOWER(?)
		   AND status IN ('Pending', 'Approved')
		   AND start_date <= ?
		   AND end_date >= ?
		   ${excludeClause}
		 ORDER BY start_date ASC`,
		params
	);

	return {
		success: true,
		data: rows.map((r) => ({
			id: r.app_id,
			name: r.name,
			email: r.email,
			department: r.department,
			leaveType: r.leave_type,
			startDate: formatLocalDate(r.start_date),
			endDate: formatLocalDate(r.end_date),
			duration: Number(r.duration),
			status: r.status
		}))
	};
}

// =============================================
// 5. HANDOVER REQUESTS & TASKS
// =============================================

export async function getMyHandoverRequests(user: SessionUser): Promise<EngineResult> {
	const rows = await query<LeaveApplicationRow>(
		`SELECT * FROM leave_applications
		 WHERE LOWER(handover_email) = LOWER(?)
		   AND status IN ('Pending', 'Approved')
		 ORDER BY start_date ASC`,
		[user.email]
	);

	return {
		success: true,
		data: rows.map((r) => ({
			id: r.app_id,
			applicationId: r.app_id,
			applicantName: r.name,
			applicantEmail: r.email,
			department: r.department,
			leaveType: r.leave_type,
			startDate: formatLocalDate(r.start_date),
			endDate: formatLocalDate(r.end_date),
			duration: Number(r.duration),
			status: r.status,
			handoverStatus: r.handover_status || 'Pending',
			handoverNotes: r.handover_notes || '',
			handoverTasks: parseJson<unknown[]>(r.handover_tasks_json, [])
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

	const txResult = await withTransaction<EngineResult & { _app?: LeaveNotificationApplication }>(async (conn) => {
		const [rows] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT * FROM leave_applications WHERE app_id = ? FOR UPDATE`,
			[appId]
		);
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };

		const isDesignated =
			Boolean(app.handover_email) &&
			app.handover_email!.toLowerCase().trim() === user.email.toLowerCase().trim();
		if (!isDesignated && !isAdminOrHR(user)) {
			return { success: false, error: 'You are not the designated handover colleague for this application' };
		}

		const metadata = parseJson<Record<string, unknown>>(app.metadata_json, {});
		metadata.handoverResponse = {
			decision: newHandoverStatus,
			respondedBy: user.email,
			timestamp: new Date().toISOString(),
			notes: notes.trim()
		};

		await conn.execute<ResultSetHeader>(
			`UPDATE leave_applications SET handover_status = ?, metadata_json = ? WHERE id = ?`,
			[newHandoverStatus, JSON.stringify(metadata), app.id]
		);

		await insertAuditLog(
			'HANDOVER_RESPONSE',
			user.email,
			{ applicationId: appId, decision: newHandoverStatus, notes: notes.trim() },
			conn
		);

		return {
			success: true,
			data: { applicationId: appId, handoverStatus: newHandoverStatus },
			message: accepted ? 'Handover coverage accepted successfully' : 'Handover coverage declined',
			_app: toNotificationApp(app)
		};
	});

	if (txResult.success && txResult._app) {
		notifyHandoverResponded(txResult._app, accepted, notes).catch(() => {});
		delete txResult._app;
	}

	return txResult;
}

export async function toggleHandoverTask(
	user: SessionUser,
	appId: string,
	taskId: string,
	completed: boolean
): Promise<EngineResult> {
	return withTransaction<EngineResult>(async (conn) => {
		const [rows] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT * FROM leave_applications WHERE app_id = ? FOR UPDATE`,
			[appId]
		);
		const app = rows[0];
		if (!app) return { success: false, error: 'Application not found' };

		const isApplicant = app.email.toLowerCase() === user.email.toLowerCase();
		const isHandover =
			Boolean(app.handover_email) && app.handover_email!.toLowerCase() === user.email.toLowerCase();
		if (!isApplicant && !isHandover && !isAdminOrHR(user)) {
			return { success: false, error: 'Not authorized to update tasks for this application' };
		}

		const tasks = parseJson<
			Array<{ id: string; task: string; title?: string; completed: boolean; completedAt?: string | null; completedBy?: string | null }>
		>(app.handover_tasks_json, []);
		const target = tasks.find((t) => t.id === taskId);
		if (!target) return { success: false, error: 'Task not found' };

		target.completed = Boolean(completed);
		target.completedAt = target.completed ? new Date().toISOString() : null;
		target.completedBy = target.completed ? user.email : null;

		await conn.execute<ResultSetHeader>(
			`UPDATE leave_applications SET handover_tasks_json = ? WHERE id = ?`,
			[JSON.stringify(tasks), app.id]
		);

		return { success: true, data: { taskId, completed: target.completed, tasks }, message: 'Task status updated' };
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
		(supervisorEmail.toLowerCase() === user.email.toLowerCase() ||
			supervisorEmail.toLowerCase() === user.name.toLowerCase())
	) {
		supervisorEmail = 'jayne@agri-experience.com';
	}

	const claimId = `TOIL-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
	await query<ResultSetHeader>(
		`INSERT INTO compensation_claims (
			claim_id, staff_id, email, name, department, date_worked,
			hours_worked, days_earned, reason, location, supervisor_email, status
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`,
		[
			claimId,
			user.id,
			user.email,
			user.name,
			user.department,
			formatLocalDate(worked),
			hours,
			daysEarned,
			payload.reason.trim(),
			payload.location?.trim() || null,
			supervisorEmail || null
		]
	);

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
	let sql = `SELECT * FROM compensation_claims`;
	const params: unknown[] = [];

	if (scope === 'all' && isAdminOrHR(user)) {
		sql += ` ORDER BY date_submitted DESC`;
	} else if (scope === 'pending' && isSupervisorOrAbove(user)) {
		if (isAdminOrHR(user)) {
			sql += ` WHERE status = 'Pending' ORDER BY date_submitted ASC`;
		} else {
			sql += ` WHERE status = 'Pending' AND LOWER(supervisor_email) = LOWER(?) ORDER BY date_submitted ASC`;
			params.push(user.email);
		}
	} else {
		sql += ` WHERE LOWER(email) = LOWER(?) ORDER BY date_submitted DESC`;
		params.push(user.email);
	}

	const rows = await query<CompensationClaimRow>(sql, params);
	return {
		success: true,
		data: rows.map((r) => ({
			id: r.claim_id,
			claimId: r.claim_id,
			email: r.email,
			name: r.name,
			department: r.department,
			dateWorked: formatLocalDate(r.date_worked),
			hoursWorked: Number(r.hours_worked),
			daysEarned: Number(r.days_earned),
			reason: r.reason,
			location: r.location,
			supervisorEmail: r.supervisor_email,
			status: r.status,
			dateSubmitted: new Date(r.date_submitted).toISOString(),
			processedDate: r.processed_date ? new Date(r.processed_date).toISOString() : null,
			processedBy: r.processed_by,
			comment: r.comment
		}))
	};
}

async function applyCompensationDeficitOffset(
	conn: PoolConnection,
	staff: StaffRow,
	daysToAdd: number,
	note: string
): Promise<{ offset: number; newCompBalance: number }> {
	let compBal = round3(Number(staff.comp_balance || 0) + daysToAdd);
	let compUsed = round3(Number(staff.comp_used || 0));
	let usedYtd = round3(Number(staff.used_year_to_date || 0));
	let priorCarried = Number(staff.annual_deficit_initial_carried || 0);
	let fromYear = staff.annual_deficit_from_year;

	const netBefore = round3(Number(staff.accrued_year_to_date || 0) - usedYtd + (fromYear ? priorCarried : 0));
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

		const netAfter = round3(Number(staff.accrued_year_to_date || 0) - usedYtd + (fromYear ? priorCarried : 0));
		const history = parseJson<unknown[]>(staff.annual_deficit_recovery_json, []);
		history.push({
			date: formatLocalDate(new Date()),
			amount: offset,
			remainingDeficit: Math.min(0, netAfter),
			source: 'CompensationLeave',
			note
		});

		await conn.execute<ResultSetHeader>(
			`UPDATE staff
			 SET comp_balance = ?, comp_used = ?, comp_earned_ytd = comp_earned_ytd + ?,
			     comp_last_credited = NOW(), used_year_to_date = ?,
			     available_balance = ?, annual_deficit_amount = ?,
			     annual_deficit_initial_carried = ?, annual_deficit_from_year = ?,
			     annual_deficit_recovery_json = ?
			 WHERE id = ?`,
			[
				compBal,
				compUsed,
				daysToAdd,
				usedYtd,
				Math.max(0, netAfter),
				Math.min(0, netAfter),
				priorCarried,
				fromYear,
				JSON.stringify(history),
				staff.id
			]
		);
	} else {
		await conn.execute<ResultSetHeader>(
			`UPDATE staff
			 SET comp_balance = ?, comp_earned_ytd = comp_earned_ytd + ?, comp_last_credited = NOW()
			 WHERE id = ?`,
			[compBal, daysToAdd, staff.id]
		);
	}

	return { offset, newCompBalance: compBal };
}

export async function processCompensationClaim(
	user: SessionUser,
	claimId: string,
	decision: 'approve' | 'decline',
	comment = ''
): Promise<EngineResult> {
	return withTransaction<EngineResult>(async (conn) => {
		const [rows] = await conn.execute<CompensationClaimRow[]>(
			`SELECT * FROM compensation_claims WHERE claim_id = ? FOR UPDATE`,
			[claimId]
		);
		const claim = rows[0];
		if (!claim) return { success: false, error: 'Compensation claim not found' };
		if (claim.status !== LEAVE_STATUS.PENDING) {
			return { success: false, error: 'Claim is already processed' };
		}

		const isSup =
			Boolean(claim.supervisor_email) &&
			claim.supervisor_email!.toLowerCase() === user.email.toLowerCase();
		if (!isSup && !isAdminOrHR(user)) {
			return { success: false, error: 'You are not authorized to process this claim' };
		}

		const approved = decision === 'approve';
		const newStatus = approved ? LEAVE_STATUS.APPROVED : LEAVE_STATUS.DECLINED;

		await conn.execute<ResultSetHeader>(
			`UPDATE compensation_claims
			 SET status = ?, processed_date = NOW(), processed_by = ?, comment = ?
			 WHERE id = ?`,
			[newStatus, user.email, comment || '', claim.id]
		);

		let deficitOffset = 0;
		if (approved) {
			const [staffRows] = await conn.execute<StaffRow[]>(
				`SELECT * FROM staff WHERE LOWER(email) = LOWER(?) FOR UPDATE`,
				[claim.email]
			);
			const staff = staffRows[0];
			if (staff) {
				const offsetRes = await applyCompensationDeficitOffset(
					conn,
					staff,
					Number(claim.days_earned),
					`TOIL claim ${claim.claim_id} applied to annual deficit`
				);
				deficitOffset = offsetRes.offset;

				await conn.execute<ResultSetHeader>(
					`INSERT INTO compensation_awards (
						award_id, staff_id, email, claim_id, award_date, work_date,
						hours_worked, days, reason, location, awarded_by
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					[
						`AWD-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
						staff.id,
						staff.email,
						claim.claim_id,
						formatLocalDate(new Date()),
						formatLocalDate(claim.date_worked),
						claim.hours_worked,
						claim.days_earned,
						claim.reason,
						claim.location,
						user.email
					]
				);
			}
		}

		await insertAuditLog(
			'PROCESS_COMPENSATION_CLAIM',
			user.email,
			{ claimId, decision, applicant: claim.email, daysEarned: claim.days_earned, deficitOffset },
			conn
		);

		return {
			success: true,
			data: { claimId, status: newStatus, daysEarned: Number(claim.days_earned), deficitOffset },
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
	const days = round3(Number(payload.days));
	if (isNaN(days) || days <= 0) return { success: false, error: 'Days must be greater than 0' };

	return withTransaction<EngineResult>(async (conn) => {
		const [staffRows] = await conn.execute<StaffRow[]>(
			`SELECT * FROM staff WHERE LOWER(email) = LOWER(?) AND active = 1 FOR UPDATE`,
			[payload.email]
		);
		const staff = staffRows[0];
		if (!staff) return { success: false, error: 'Staff member not found' };

		const awardId = `AWD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
		const res = await applyCompensationDeficitOffset(
			conn,
			staff,
			days,
			`Compensation award ${awardId}: ${payload.reason}`
		);

		await conn.execute<ResultSetHeader>(
			`INSERT INTO compensation_awards (
				award_id, staff_id, email, award_date, work_date, hours_worked,
				days, reason, location, awarded_by
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				awardId,
				staff.id,
				staff.email,
				formatLocalDate(new Date()),
				payload.workDate ? formatLocalDate(payload.workDate) : null,
				payload.hoursWorked ?? null,
				days,
				payload.reason,
				payload.location || null,
				user.email
			]
		);

		await insertAuditLog(
			'AWARD_COMPENSATION_LEAVE',
			user.email,
			{ awardId, recipient: staff.email, days, deficitOffset: res.offset },
			conn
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

	return withTransaction<EngineResult>(async (conn) => {
		const [staffRows] = await conn.execute<StaffRow[]>(
			`SELECT * FROM staff WHERE LOWER(email) = LOWER(?) FOR UPDATE`,
			[payload.email]
		);
		const staff = staffRows[0];
		if (!staff) return { success: false, error: 'Staff member not found' };

		await conn.execute<ResultSetHeader>(
			`UPDATE staff SET comp_balance = ? WHERE id = ?`,
			[targetBal, staff.id]
		);
		await insertAuditLog(
			'ADJUST_COMPENSATION_LEAVE',
			user.email,
			{ target: staff.email, oldBalance: staff.comp_balance, newBalance: targetBal, reason: payload.reason },
			conn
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
	const sql = includeInactive
		? `SELECT * FROM staff ORDER BY name ASC`
		: `SELECT * FROM staff WHERE active = 1 ORDER BY name ASC`;
	const rows = await query<StaffRow>(sql);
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
			supervisorEmail: s.supervisor_email,
			supervisorName: s.supervisor_name,
			workingHoursPerDay: Number(s.working_hours_per_day),
			joinDate: s.join_date ? formatLocalDate(s.join_date) : null,
			eligibleForLeave: Boolean(s.eligible_for_leave),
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
		monthlyAccrualRate?: number;
		initialPassword?: string;
	}
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };
	const email = (payload.email || '').trim().toLowerCase();
	const name = (payload.name || '').trim();
	if (!email || !name) return { success: false, error: 'Email and name are required' };

	const existing = await queryOne<RowDataPacket>(`SELECT id FROM staff WHERE LOWER(email) = ?`, [email]);
	if (existing) return { success: false, error: 'A staff member with this email already exists' };

	const defaultPw =
		payload.initialPassword || process.env.DEFAULT_IMPORTED_USER_PASSWORD || 'AgriLeave@2026!ChangeMe';
	const pwHash = await hashPassword(defaultPw);
	const today = new Date();
	const nextAccrual = formatLocalDate(new Date(today.getFullYear(), today.getMonth() + 1, 1));
	const sickReset = `${today.getFullYear() + 1}-01-01`;

	const [res] = await query<ResultSetHeader>(
		`INSERT INTO staff (
			email, name, role, department, supervisor_email, supervisor_name,
			working_hours_per_day, join_date, eligible_for_leave, active,
			password_hash, must_change_password, monthly_accrual_rate,
			next_accrual_date, sick_reset_date
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 1, ?, ?, ?)`,
		[
			email,
			name,
			normalizeRole(payload.role),
			payload.department || 'General',
			payload.supervisorEmail || null,
			payload.supervisorName || null,
			Number(payload.workingHoursPerDay || 8),
			payload.joinDate ? formatLocalDate(payload.joinDate) : formatLocalDate(today),
			pwHash,
			Number(payload.monthlyAccrualRate || 1.75),
			nextAccrual,
			sickReset
		]
	) as unknown as [ResultSetHeader];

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
		eligibleForLeave?: boolean;
		active?: boolean;
		monthlyAccrualRate?: number;
	}
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };

	const staff = await queryOne<StaffRow>(`SELECT * FROM staff WHERE LOWER(email) = LOWER(?) LIMIT 1`, [
		targetEmail
	]);
	if (!staff) return { success: false, error: 'Staff member not found' };

	await query<ResultSetHeader>(
		`UPDATE staff
		 SET name = ?, role = ?, department = ?, supervisor_email = ?, supervisor_name = ?,
		     working_hours_per_day = ?, eligible_for_leave = ?, active = ?, monthly_accrual_rate = ?
		 WHERE id = ?`,
		[
			payload.name?.trim() || staff.name,
			payload.role ? normalizeRole(payload.role) : staff.role,
			payload.department ?? staff.department,
			payload.supervisorEmail !== undefined ? payload.supervisorEmail : staff.supervisor_email,
			payload.supervisorName !== undefined ? payload.supervisorName : staff.supervisor_name,
			payload.workingHoursPerDay ?? staff.working_hours_per_day,
			payload.eligibleForLeave !== undefined ? (payload.eligibleForLeave ? 1 : 0) : staff.eligible_for_leave,
			payload.active !== undefined ? (payload.active ? 1 : 0) : staff.active,
			payload.monthlyAccrualRate ?? staff.monthly_accrual_rate,
			staff.id
		]
	);

	await insertAuditLog('UPDATE_STAFF', actor.email, { targetEmail, updates: payload });
	return { success: true, data: { email: staff.email }, message: 'Staff record updated' };
}

export async function deactivateStaff(actor: SessionUser, targetEmail: string): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR access required' };
	if (actor.email.toLowerCase() === targetEmail.toLowerCase()) {
		return { success: false, error: 'You cannot deactivate your own account' };
	}

	const res = await query<ResultSetHeader>(
		`UPDATE staff SET active = 0, deactivated_at = NOW(), deactivated_by = ? WHERE LOWER(email) = LOWER(?)`,
		[actor.email, targetEmail]
	);
	if ((res as unknown as ResultSetHeader).affectedRows === 0) {
		return { success: false, error: 'Staff member not found' };
	}

	await insertAuditLog('DEACTIVATE_STAFF', actor.email, { targetEmail });
	return { success: true, data: { email: targetEmail }, message: 'Staff member deactivated' };
}

export async function getActingSupervisorStatus(user: SessionUser): Promise<EngineResult> {
	const staff = await queryOne<StaffRow>(`SELECT * FROM staff WHERE id = ? LIMIT 1`, [user.id]);
	if (!staff) return { success: false, error: 'Staff not found' };

	return {
		success: true,
		data: {
			active: Boolean(staff.acting_supervisor_active),
			actingEmail: staff.acting_supervisor_email,
			actingName: staff.acting_supervisor_name,
			startDate: staff.acting_supervisor_start_date ? formatLocalDate(staff.acting_supervisor_start_date) : null,
			endDate: staff.acting_supervisor_end_date ? formatLocalDate(staff.acting_supervisor_end_date) : null,
			notes: staff.acting_supervisor_notes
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
		await query<ResultSetHeader>(
			`UPDATE staff
			 SET acting_supervisor_active = 0, acting_supervisor_email = NULL, acting_supervisor_name = NULL,
			     acting_supervisor_start_date = NULL, acting_supervisor_end_date = NULL, acting_supervisor_notes = NULL
			 WHERE id = ?`,
			[user.id]
		);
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

	const delegate = await queryOne<StaffRow>(
		`SELECT name, email FROM staff WHERE LOWER(email) = LOWER(?) AND active = 1 LIMIT 1`,
		[actingEmail]
	);
	if (!delegate) return { success: false, error: 'Selected acting supervisor not found or inactive' };

	await query<ResultSetHeader>(
		`UPDATE staff
		 SET acting_supervisor_active = 1, acting_supervisor_email = ?, acting_supervisor_name = ?,
		     acting_supervisor_start_date = ?, acting_supervisor_end_date = ?, acting_supervisor_notes = ?
		 WHERE id = ?`,
		[
			delegate.email,
			delegate.name,
			formatLocalDate(s),
			formatLocalDate(e),
			payload.notes || null,
			user.id
		]
	);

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
	const customRows = await query<HolidayRow>(
		`SELECT * FROM gazetted_holidays ORDER BY holiday_date ASC`
	);
	const year = new Date().getFullYear();
	const easter = calculateEasterDate(year);
	const goodFriday = new Date(year, easter.getMonth(), easter.getDate() - 2);
	const easterMonday = new Date(year, easter.getMonth(), easter.getDate() + 1);

	const statutory = [
		{ id: `STAT-${year}-0101`, name: "New Year's Day", date: `${year}-01-01`, isCustom: false },
		{ id: `STAT-${year}-GF`, name: 'Good Friday', date: formatLocalDate(goodFriday), isCustom: false },
		{ id: `STAT-${year}-EM`, name: 'Easter Monday', date: formatLocalDate(easterMonday), isCustom: false },
		{ id: `STAT-${year}-0501`, name: 'Labour Day', date: `${year}-05-01`, isCustom: false },
		{ id: `STAT-${year}-0601`, name: 'Madaraka Day', date: `${year}-06-01`, isCustom: false },
		{ id: `STAT-${year}-1010`, name: 'Utamaduni / Mazingira Day', date: `${year}-10-10`, isCustom: false },
		{ id: `STAT-${year}-1020`, name: 'Mashujaa Day', date: `${year}-10-20`, isCustom: false },
		{ id: `STAT-${year}-1212`, name: 'Jamhuri Day', date: `${year}-12-12`, isCustom: false },
		{ id: `STAT-${year}-1225`, name: 'Christmas Day', date: `${year}-12-25`, isCustom: false },
		{ id: `STAT-${year}-1226`, name: 'Boxing Day', date: `${year}-12-26`, isCustom: false }
	];

	const custom = customRows.map((h) => ({
		id: h.holiday_id,
		name: h.name,
		date: formatLocalDate(h.holiday_date),
		description: h.description,
		isCustom: true,
		addedBy: h.added_by
	}));

	const combined = [...statutory, ...custom].sort((a, b) => a.date.localeCompare(b.date));
	return { success: true, data: combined };
}

export async function addGazettedHoliday(
	actor: SessionUser,
	payload: { name: string; date: string; description?: string }
): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) {
		return { success: false, error: 'Only HR or System Administrators can gazette public holidays' };
	}
	const name = (payload.name || '').trim();
	const date = formatLocalDate(payload.date);
	if (!name) return { success: false, error: 'Holiday name is required' };
	if (!date) return { success: false, error: 'Valid holiday date (YYYY-MM-DD) is required' };

	const existing = await queryOne<HolidayRow>(
		`SELECT name FROM gazetted_holidays WHERE holiday_date = ?`,
		[date]
	);
	if (existing) {
		return { success: false, error: `A public holiday is already registered for ${date}: "${existing.name}"` };
	}

	const holidayId = `HOL-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
	await query<ResultSetHeader>(
		`INSERT INTO gazetted_holidays (holiday_id, name, holiday_date, description, added_by)
		 VALUES (?, ?, ?, ?, ?)`,
		[holidayId, name, date, payload.description?.trim() || null, actor.email]
	);

	await insertAuditLog('ADD_GAZETTED_HOLIDAY', actor.email, { holidayId, name, date });
	return {
		success: true,
		data: { id: holidayId, name, date, description: payload.description || null, isCustom: true },
		message: 'Gazetted public holiday added successfully'
	};
}

export async function deleteGazettedHoliday(actor: SessionUser, holidayId: string): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) {
		return { success: false, error: 'Only HR or System Administrators can delete public holidays' };
	}
	const res = await query<ResultSetHeader>(
		`DELETE FROM gazetted_holidays WHERE holiday_id = ? OR holiday_date = ?`,
		[holidayId, holidayId]
	);
	if ((res as unknown as ResultSetHeader).affectedRows === 0) {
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

	return withTransaction<EngineResult>(async (conn) => {
		const customHolidays = await loadCustomHolidayMap(conn);
		const [apps] = await conn.execute<LeaveApplicationRow[]>(
			`SELECT * FROM leave_applications
			 WHERE leave_mode <> 'Hourly'
			   AND status IN ('Pending', 'Approved')
			   AND leave_type NOT IN ('Maternity Leave', 'Paternity Leave', 'Compassionate Leave', 'Study Leave')
			 FOR UPDATE`
		);

		const filterDate = holidayDate ? parseLocalDate(holidayDate) : null;
		let totalDaysRefunded = 0;
		const affected: Array<{ id: string; email: string; oldDuration: number; newDuration: number; refunded: number }> = [];

		for (const app of apps) {
			const s = parseLocalDate(app.start_date);
			const e = parseLocalDate(app.end_date);
			if (!s || !e) continue;
			if (filterDate && (filterDate < s || filterDate > e)) continue;

			const calc = computeBusinessDays(s, e, customHolidays);
			const oldDuration = Number(app.duration);
			if (calc.businessDays < oldDuration) {
				const diff = round3(oldDuration - calc.businessDays);
				totalDaysRefunded = round3(totalDaysRefunded + diff);

				await conn.execute<ResultSetHeader>(
					`UPDATE leave_applications SET duration = ? WHERE id = ?`,
					[calc.businessDays, app.id]
				);

				if (app.status === LEAVE_STATUS.APPROVED) {
					await rollbackStaffLeaveDeductions(conn, app, diff);
				}

				affected.push({
					id: app.app_id,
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
			conn
		);

		return {
			success: true,
			data: { affectedCount: affected.length, totalDaysRefunded, affected },
			message: `Recalibrated ${affected.length} application(s), refunding ${totalDaysRefunded} day(s)`
		};
	});
}

export async function getBlackoutPeriods(): Promise<EngineResult> {
	const rows = await query<BlackoutRow>(`SELECT * FROM blackout_periods ORDER BY start_date ASC`);
	return {
		success: true,
		data: rows.map((b) => ({
			id: b.period_id,
			name: b.name,
			department: b.department,
			startDate: formatLocalDate(b.start_date),
			endDate: formatLocalDate(b.end_date),
			severity: b.severity,
			reason: b.reason,
			minimumStaffing: Number(b.minimum_staffing || 2)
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

	const periodId = payload.id || `BLK-${Date.now()}`;
	const severity = payload.severity === 'strict' ? 'strict' : 'warning';
	const minStaff = Number(payload.minimumStaffing || 2);

	await query<ResultSetHeader>(
		`INSERT INTO blackout_periods (period_id, name, department, start_date, end_date, severity, reason, minimum_staffing, updated_by)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE
		   name = VALUES(name), department = VALUES(department), start_date = VALUES(start_date),
		   end_date = VALUES(end_date), severity = VALUES(severity), reason = VALUES(reason),
		   minimum_staffing = VALUES(minimum_staffing), updated_by = VALUES(updated_by)`,
		[
			periodId,
			payload.name.trim(),
			payload.department || 'All',
			formatLocalDate(payload.startDate),
			formatLocalDate(payload.endDate),
			severity,
			payload.reason || null,
			minStaff,
			actor.email
		]
	);

	await insertAuditLog('SAVE_BLACKOUT_PERIOD', actor.email, { periodId, name: payload.name });
	return { success: true, data: { id: periodId }, message: 'Blackout period saved successfully' };
}

export async function deleteBlackoutPeriod(actor: SessionUser, periodId: string): Promise<EngineResult> {
	if (!isAdminOrHR(actor)) return { success: false, error: 'Admin or HR required' };
	await query<ResultSetHeader>(`DELETE FROM blackout_periods WHERE period_id = ?`, [periodId]);
	await insertAuditLog('DELETE_BLACKOUT_PERIOD', actor.email, { periodId });
	return { success: true, data: { id: periodId }, message: 'Blackout period deleted successfully' };
}

// =============================================
// 9. ACCRUAL, YEAR-END ROLLOVER, HR & ADMIN
// =============================================

export async function processMonthlyAccrual(actorEmail: string): Promise<EngineResult> {
	return withTransaction<EngineResult>(async (conn) => {
		const now = new Date();
		const firstOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
		const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
		const firstStr = formatLocalDate(firstOfCurrentMonth);
		const nextStr = formatLocalDate(nextMonth);

		const [staffList] = await conn.execute<StaffRow[]>(
			`SELECT * FROM staff WHERE active = 1 AND eligible_for_leave = 1 FOR UPDATE`
		);

		let processedCount = 0;
		let totalAccrued = 0;
		let deficitRecovered = 0;

		for (const staff of staffList) {
			const nextAccrual = parseLocalDate(staff.next_accrual_date);
			if (nextAccrual && now < nextAccrual) continue;

			const rate = Number(staff.monthly_accrual_rate || LEAVE_POLICY.MONTHLY_ACCRUAL_RATE);
			const netBefore = calculateNetAnnualPosition(staff);
			const newAccruedYtd = round3(Number(staff.accrued_year_to_date || 0) + rate);
			const newTotalSinceJoin = round3(Number(staff.total_accrued_since_join || 0) + rate);

			const priorDeficit =
				staff.annual_deficit_from_year != null
					? Number(staff.annual_deficit_initial_carried || staff.annual_deficit_amount || 0)
					: 0;
			const netAfter = round3(newAccruedYtd - Number(staff.used_year_to_date || 0) + priorDeficit);
			const availableAfter = Math.max(0, netAfter);
			const deficitAfter = Math.min(0, netAfter);

			const recoveryHistory = parseJson<unknown[]>(staff.annual_deficit_recovery_json, []);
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

			await conn.execute<ResultSetHeader>(
				`UPDATE staff
				 SET accrued_year_to_date = ?,
				     total_accrued_since_join = ?,
				     available_balance = ?,
				     annual_deficit_amount = ?,
				     annual_deficit_recovery_json = ?,
				     last_accrual_date = ?,
				     next_accrual_date = ?
				 WHERE id = ?`,
				[
					newAccruedYtd,
					newTotalSinceJoin,
					availableAfter,
					deficitAfter,
					JSON.stringify(recoveryHistory),
					firstStr,
					nextStr,
					staff.id
				]
			);

			totalAccrued = round3(totalAccrued + rate);
			processedCount++;
		}

		await insertAuditLog(
			'MONTHLY_ACCRUAL_PROCESSING',
			actorEmail,
			{ processedCount, totalAccrued, deficitRecovered },
			conn
		);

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

	return withTransaction<EngineResult>(async (conn) => {
		const [existing] = await conn.execute<RowDataPacket[]>(
			`SELECT id FROM annual_reset_logs WHERE source_year = ?`,
			[sourceYear]
		);
		if (existing.length > 0) {
			return { success: false, error: `Year-end rollover for ${sourceYear} has already been processed` };
		}

		const cfg = await getConfigMap(conn);
		const maxCarry = Number(cfg.max_carry_forward || LEAVE_POLICY.MAX_CARRY_FORWARD);

		const [staffList] = await conn.execute<StaffRow[]>(
			`SELECT * FROM staff WHERE active = 1 AND eligible_for_leave = 1 FOR UPDATE`
		);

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

			const compBal = round3(Number(staff.comp_balance || 0));
			totalCompCarried = round3(totalCompCarried + compBal);

			await conn.execute<ResultSetHeader>(
				`UPDATE staff
				 SET accrued_year_to_date = 0,
				     used_year_to_date = 0,
				     available_balance = 0,
				     annual_deficit_amount = ?,
				     annual_deficit_initial_carried = ?,
				     annual_deficit_from_year = ?,
				     bfw_days = ?,
				     bfw_original_grant = ?,
				     bfw_expiry_date = ?,
				     bfw_year_earned = ?,
				     bfw_year_expires = ?,
				     bfw_is_expired = 0,
				     sick_used = 0,
				     sick_reset_date = ?,
				     next_accrual_date = ?
				 WHERE id = ?`,
				[
					deficitCarried,
					deficitCarried,
					deficitFromYear,
					bfwDays,
					bfwDays,
					easterStr,
					sourceYear,
					targetYear,
					`${targetYear + 1}-01-01`,
					`${targetYear}-01-01`,
					staff.id
				]
			);
			processedCount++;
		}

		await conn.execute<ResultSetHeader>(
			`INSERT INTO annual_reset_logs (
				source_year, target_year, easter_date, performed_by, processed_count,
				total_carried_forward, total_compensation_carried, total_annual_deficit,
				carry_forward_log_json, annual_deficit_log_json
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				sourceYear,
				targetYear,
				easterStr,
				actorEmail,
				processedCount,
				totalCarriedForward,
				totalCompCarried,
				totalAnnualDeficit,
				JSON.stringify(carryLog),
				JSON.stringify(deficitLog)
			]
		);

		await insertAuditLog(
			'YEAR_END_ROLLOVER',
			actorEmail,
			{ sourceYear, targetYear, processedCount, totalCarriedForward, totalAnnualDeficit },
			conn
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

export async function getHRDashboard(user: SessionUser): Promise<EngineResult> {
	if (!isAdminOrHR(user)) return { success: false, error: 'HR or Admin access required' };

	const [tier2Pending, approvedUpcoming, activeStaffCountRow] = await Promise.all([
		query<LeaveApplicationRow>(
			`SELECT * FROM leave_applications
			 WHERE status = 'Pending' AND approval_stage = 'pending_hr'
			 ORDER BY created_at ASC`
		),
		query<LeaveApplicationRow>(
			`SELECT * FROM leave_applications
			 WHERE status = 'Approved' AND end_date >= CURDATE()
			 ORDER BY start_date ASC`
		),
		queryOne<RowDataPacket>(`SELECT COUNT(*) AS cnt FROM staff WHERE active = 1`)
	]);

	return {
		success: true,
		data: {
			tier2Queue: tier2Pending.map(mapApplicationDto),
			upcomingApproved: approvedUpcoming.map(mapApplicationDto),
			activeStaffCount: Number(activeStaffCountRow?.cnt || 0)
		}
	};
}

export async function getLeaveLiabilityReport(
	user: SessionUser,
	defaultDailySalary = 0,
	currency = 'KES'
): Promise<EngineResult> {
	if (!isAdminOrHR(user)) return { success: false, error: 'HR or Admin access required' };

	const staffList = await query<StaffRow>(
		`SELECT * FROM staff WHERE active = 1 AND eligible_for_leave = 1 ORDER BY department ASC, name ASC`
	);

	let totalLiabilityDays = 0;
	let totalCarriedForwardDays = 0;
	let totalAccruedDays = 0;
	let totalEstimatedValue = 0;
	const deptMap: Record<
		string,
		{ department: string; staffCount: number; liabilityDays: number; carriedForwardDays: number; estimatedValue: number }
	> = {};

	const staffRecords = staffList.map((s) => {
		const meta = parseJson<Record<string, unknown>>(s.metadata_json, {});
		const annualAvail = calculateAvailableAnnual(s);
		const bfw = calculateAvailableBroughtForward(s);
		const comp = round3(Math.max(0, Number(s.comp_balance || 0)));
		const remaining = round2(annualAvail + bfw.available + comp);
		const dailyRate = Number(meta.dailyRate ?? defaultDailySalary ?? 0);
		const estValue = round2(remaining * dailyRate);

		totalLiabilityDays = round2(totalLiabilityDays + remaining);
		totalCarriedForwardDays = round2(totalCarriedForwardDays + bfw.available);
		totalAccruedDays = round2(totalAccruedDays + Number(s.accrued_year_to_date || 0));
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
			entitlement: round2(Number(s.monthly_accrual_rate || 1.75) * 12),
			accruedThisYear: round2(Number(s.accrued_year_to_date || 0)),
			carriedForwardDays: round2(bfw.available),
			compensationDays: round2(comp),
			daysTaken: round2(Number(s.used_year_to_date || 0)),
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
	const safeLimit = Math.min(Math.max(Number(limit || 100), 1), 500);
	const rows = await query<RowDataPacket>(
		`SELECT id, action, performed_by, details_json, created_at
		 FROM audit_logs ORDER BY created_at DESC LIMIT ${safeLimit}`
	);
	return {
		success: true,
		data: rows.map((r) => ({
			id: Number(r.id),
			action: String(r.action),
			performedBy: r.performed_by ? String(r.performed_by) : null,
			details: parseJson(r.details_json, {}),
			createdAt: new Date(r.created_at).toISOString()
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

	await withTransaction(async (conn) => {
		for (const [key, val] of Object.entries(updates)) {
			await conn.execute<ResultSetHeader>(
				`INSERT INTO system_config (config_key, config_value, updated_by)
				 VALUES (?, ?, ?)
				 ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_by = VALUES(updated_by)`,
				[key, String(val), actor.email]
			);
		}
		await insertAuditLog('UPDATE_SYSTEM_CONFIG', actor.email, { keys: Object.keys(updates) }, conn);
	});

	return { success: true, data: await getConfigMap(), message: 'System configuration saved' };
}

export async function exportApplicationsCsv(
	filters: { status?: string; department?: string } = {}
): Promise<string> {
	const res = await getAllApplications({ ...filters, limit: 1000 });
	const apps = (res.data || []) as ReturnType<typeof mapApplicationDto>[];

	const csvEscape = (val: unknown) => {
		const s = val == null ? '' : String(val);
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
