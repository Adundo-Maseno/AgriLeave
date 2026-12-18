import { notifyError } from './toast.svelte';

export interface ApiResponse<T> {
	success: boolean;
	data?: T;
	message?: string;
	error?: string;
}

export class ApiError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
	}
}

export interface SessionUser {
	id: number;
	email: string;
	name: string;
	role: 'admin' | 'hr' | 'supervisor' | 'staff';
	department: string;
	supervisorEmail: string | null;
	supervisorName: string | null;
	workingHoursPerDay: number;
	eligibleForLeave: boolean;
	isSuperAdmin?: boolean;
	active: boolean;
	mustChangePassword: boolean;
}

export interface LeaveBalances {
	annual: {
		entitlement: number;
		accrued: number;
		used: number;
		available: number;
		netPosition: number;
		deficit: number;
		monthlyRate: number;
		nextAccrualDate: string | null;
	};
	broughtForward: {
		available: number;
		originalGrant: number;
		expiryDate: string | null;
		isExpired: boolean;
	};
	compensation: {
		balance: number;
		used: number;
		earnedYtd: number;
	};
	sick: {
		allocation: number;
		used: number;
		available: number;
	};
	totalAvailable: number;
}

export interface GazettedHoliday {
	id: string;
	name: string;
	date: string;
	description?: string | null;
	isCustom?: boolean;
	addedBy?: string | null;
}

export interface BlackoutPeriod {
	id: string;
	name: string;
	department: string;
	startDate: string;
	endDate: string;
	severity: 'warning' | 'strict';
	reason?: string | null;
	minimumStaffing: number;
}

export interface HandoverTask {
	id: string;
	title: string;
	completed: boolean;
}

export interface LeaveApplication {
	id: string;
	email: string;
	name: string;
	department: string;
	role: string;
	leaveType: string;
	leaveMode: 'Daily' | 'Hourly';
	startDate: string;
	endDate: string;
	hours: number | null;
	duration: number;
	calendarDays: number;
	reason: string;
	status: string;
	approvalStage?: string | null;
	requiresDualApproval: boolean;
	dateApplied: string | null;
	processedDate?: string | null;
	processedBy?: string | null;
	comment?: string | null;
	supervisorName?: string | null;
	supervisorEmail?: string | null;
	deductions: {
		annual: number;
		broughtForward: number;
		sick: number;
		compensation: number;
	};
	handoverEmail?: string | null;
	handoverName?: string | null;
	handoverNotes?: string | null;
	handoverStatus: string;
	handoverTasks: HandoverTask[];
	attachmentUrl?: string | null;
	createdAt: string;
}

export interface StaffMember {
	id: number;
	email: string;
	name: string;
	role: string;
	department: string;
	supervisorEmail: string | null;
	supervisorName: string | null;
	workingHoursPerDay: number;
	joinDate: string | null;
	eligibleForLeave: boolean;
	isSuperAdmin?: boolean;
	active: boolean;
	balances: LeaveBalances;
}

export interface CompensationClaim {
	id: string;
	claimId: string;
	email: string;
	name: string;
	department: string;
	dateWorked: string;
	hoursWorked: number;
	daysEarned: number;
	reason: string;
	location?: string | null;
	supervisorEmail?: string | null;
	status: string;
	dateSubmitted: string;
	processedDate?: string | null;
	processedBy?: string | null;
	comment?: string | null;
}

export interface BalanceCheckResult {
	hasSufficientBalance: boolean;
	businessDays: number;
	calendarDays: number;
	holidaysExcluded: string[];
	deductions: {
		annual: number;
		broughtForward: number;
		sick: number;
		compensation: number;
	};
	willBorrow: number;
	projectedDeficit: number;
	monthsToRepay?: number;
	warning?: string;
	delta?: number;
	restoreDays?: number;
}

export interface DashboardPayload {
	user: SessionUser;
	balances: LeaveBalances;
	recentApplications: LeaveApplication[];
	upcomingHolidays: GazettedHoliday[];
	pendingApprovalsCount: number;
	pendingHandoversCount: number;
	absenceDigest?: {
		email: string;
		name: string;
		department: string;
		leaveType: string;
		startDate: string;
		endDate: string;
		handoverName: string | null;
	}[];
	config?: Record<string, string>;
}

export interface SystemHealth {
	ok: boolean;
	dbHostConfigured: boolean;
	dbNameConfigured: boolean;
	dbUserConfigured: boolean;
	googleOAuthConfigured: boolean;
	superAdminEnvConfigured: boolean;
	dbConnected?: boolean;
	tablesCount?: number;
	hasStaffTable?: boolean;
	hasSessionsTable?: boolean;
	activeAdminsCount?: number;
	errorCode?: string;
	error?: string;
}

export interface TeamAvailabilityDayCell {
	day: number;
	date: string;
	status: 'weekend' | 'holiday' | 'leave' | 'pending' | 'handover' | 'working';
	detail: string;
	code?: string;
	appId?: string;
}

export interface TeamAvailabilityStaffRow {
	email: string;
	name: string;
	department: string;
	role: string;
	days: TeamAvailabilityDayCell[];
}

export interface TeamAvailabilityPayload {
	year: number;
	month: number;
	daysInMonth: number;
	scope: 'supervisor' | 'hr';
	departments: string[];
	holidays: { day: number; date: string; name: string }[];
	matrix: TeamAvailabilityStaffRow[];
	deptOverlaps: { day: number; date: string; conflicts: { department: string; count: number }[] }[];
	totalStaff: number;
}

export interface BootstrapPayload {
	user: SessionUser;
	dashboard: DashboardPayload;
	holidays: GazettedHoliday[];
	blackoutPeriods: BlackoutPeriod[];
	colleagues: { email: string; name: string; role: string; department: string }[];
}

async function apiFetch<T>(
	url: string,
	options: RequestInit & { silent?: boolean } = {}
): Promise<T> {
	const { silent = false, headers, ...rest } = options;
	const res = await fetch(url, {
		credentials: 'same-origin',
		headers: {
			...(rest.body && typeof rest.body === 'string'
				? { 'Content-Type': 'application/json' }
				: {}),
			...headers
		},
		...rest
	});

	let payload: ApiResponse<T> | null = null;
	const contentType = res.headers.get('content-type') || '';
	if (contentType.includes('application/json')) {
		payload = (await res.json()) as ApiResponse<T>;
	}

	if (!res.ok || (payload && payload.success === false)) {
		const message = payload?.error || `Request failed (${res.status})`;
		if (!silent) notifyError(message);
		throw new ApiError(message, res.status);
	}

	if (payload && 'data' in payload) {
		const data = payload.data;
		if (
			typeof payload.message === 'string' &&
			payload.message.trim().length > 0 &&
			data !== null &&
			typeof data === 'object' &&
			!Array.isArray(data) &&
			!('message' in data)
		) {
			return { ...(data as Record<string, unknown>), message: payload.message } as T;
		}
		return data as T;
	}
	return payload as unknown as T;
}

export const api = {
	// Auth
	login: (email: string, password: string) =>
		apiFetch<{ user: SessionUser }>('/api/auth/login', {
			method: 'POST',
			body: JSON.stringify({ email, password })
		}),
	logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
	me: () => apiFetch<{ user: SessionUser }>('/api/auth/me', { silent: true }),
	changePassword: (currentPassword: string, newPassword: string) =>
		apiFetch<{ ok: boolean }>('/api/auth/change-password', {
			method: 'POST',
			body: JSON.stringify({ currentPassword, newPassword })
		}),

	// Bootstrap & Dashboard
	getBootstrap: () => apiFetch<BootstrapPayload>('/api/bootstrap'),
	getDashboard: () => apiFetch<DashboardPayload>('/api/dashboard'),

	// Applications
	getApplications: (params?: {
		scope?: 'mine' | 'all';
		status?: string;
		department?: string;
		search?: string;
		year?: number;
		limit?: number;
	}) => {
		const qs = new URLSearchParams();
		if (params?.scope) qs.set('scope', params.scope);
		if (params?.status) qs.set('status', params.status);
		if (params?.department) qs.set('department', params.department);
		if (params?.search) qs.set('search', params.search);
		if (params?.year !== undefined) qs.set('year', String(params.year));
		if (params?.limit !== undefined) qs.set('limit', String(params.limit));
		const query = qs.toString();
		return apiFetch<LeaveApplication[]>(`/api/applications${query ? `?${query}` : ''}`);
	},
	checkBalance: (payload: {
		leaveType: string;
		leaveMode: 'Daily' | 'Hourly';
		startDate: string;
		endDate: string;
		hours?: number | null;
		priorDuration?: number;
	}) =>
		apiFetch<BalanceCheckResult>('/api/applications/check-balance', {
			method: 'POST',
			body: JSON.stringify(payload),
			silent: true
		}),
	uploadDocument: (file: File) => {
		const formData = new FormData();
		formData.append('file', file);
		return apiFetch<{ url: string; name: string; size: number }>('/api/uploads', {
			method: 'POST',
			body: formData
		});
	},
	submitApplication: (payload: {
		leaveType: string;
		leaveMode: 'Daily' | 'Hourly';
		startDate: string;
		endDate: string;
		hours?: number | null;
		reason: string;
		handoverEmail?: string | null;
		handoverNotes?: string | null;
		handoverTasks?: HandoverTask[];
		attachmentUrl?: string | null;
		attachmentName?: string | null;
	}) =>
		apiFetch<{ appId: string; status: string; message?: string }>('/api/applications', {
			method: 'POST',
			body: JSON.stringify(payload)
		}),
	processDecision: (appId: string, decision: 'Approved' | 'Declined', comment = '') =>
		apiFetch<{ status: string; message?: string }>(`/api/applications/${encodeURIComponent(appId)}/decision`, {
			method: 'POST',
			body: JSON.stringify({ decision, comment })
		}),
	batchDecision: (items: { appId: string; decision: 'Approved' | 'Declined'; comment?: string }[]) =>
		apiFetch<{ processed: number; failed: number; results?: unknown[] }>('/api/applications/batch-decision', {
			method: 'POST',
			body: JSON.stringify({ items })
		}),
	cancelApplication: (appId: string, reason: string) =>
		apiFetch<{ status?: string; message?: string }>(`/api/applications/${encodeURIComponent(appId)}/cancel`, {
			method: 'POST',
			body: JSON.stringify({ reason })
		}),
	amendApplication: (appId: string, newStartDate: string, newEndDate: string, reason: string) =>
		apiFetch<{ status?: string; message?: string }>(`/api/applications/${encodeURIComponent(appId)}/amend`, {
			method: 'POST',
			body: JSON.stringify({ newStartDate, newEndDate, reason })
		}),

	// Team & Handover
	getPendingTeamApplications: () => apiFetch<LeaveApplication[]>('/api/team/pending'),
	getTeamAvailability: (params?: {
		year?: number;
		month?: number;
		department?: string;
		scope?: 'supervisor' | 'hr';
	}) => {
		const qs = new URLSearchParams();
		if (params?.year) qs.set('year', String(params.year));
		if (params?.month) qs.set('month', String(params.month));
		if (params?.department) qs.set('department', params.department);
		if (params?.scope) qs.set('scope', params.scope);
		const query = qs.toString();
		return apiFetch<TeamAvailabilityPayload>(`/api/team/availability${query ? `?${query}` : ''}`);
	},
	checkTeamClashes: (department: string, startDate: string, endDate: string, excludeAppId?: string) =>
		apiFetch<{ clashes: LeaveApplication[]; clashCount: number }>('/api/team/clash-check', {
			method: 'POST',
			body: JSON.stringify({ department, startDate, endDate, excludeAppId })
		}),
	getHandovers: () => apiFetch<LeaveApplication[]>('/api/handover'),
	respondToHandover: (appId: string, status: 'Accepted' | 'Declined', comment = '') =>
		apiFetch<{ ok?: boolean }>(`/api/handover/${encodeURIComponent(appId)}/respond`, {
			method: 'POST',
			body: JSON.stringify({ status, comment })
		}),
	toggleHandoverTask: (appId: string, taskId: string, completed: boolean) =>
		apiFetch<{ handoverTasks: HandoverTask[] }>(`/api/handover/${encodeURIComponent(appId)}/task`, {
			method: 'POST',
			body: JSON.stringify({ taskId, completed })
		}),

	// Compensation / TOIL
	getCompensationClaims: (scope?: 'mine' | 'pending' | 'all') =>
		apiFetch<CompensationClaim[]>(`/api/compensation/claims${scope ? `?scope=${scope}` : ''}`),
	submitCompensationClaim: (payload: {
		dateWorked: string;
		hoursWorked: number;
		reason: string;
		location?: string;
	}) =>
		apiFetch<{ claimId: string }>('/api/compensation/claims', {
			method: 'POST',
			body: JSON.stringify(payload)
		}),
	processCompensationClaim: (claimId: string, decision: 'Approved' | 'Declined', comment = '') =>
		apiFetch<{ ok?: boolean }>(`/api/compensation/claims/${encodeURIComponent(claimId)}/decision`, {
			method: 'POST',
			body: JSON.stringify({ decision, comment })
		}),
	awardCompensation: (payload: { email: string; days: number; reason: string; mode?: 'award' | 'adjust' }) =>
		apiFetch<{ ok?: boolean; newBalance?: number }>('/api/compensation/award', {
			method: 'POST',
			body: JSON.stringify(payload)
		}),

	// HR & Liability
	getHRDashboard: () =>
		apiFetch<{
			tier2Queue: LeaveApplication[];
			upcomingApproved: LeaveApplication[];
			activeStaffCount: number;
		}>('/api/hr/dashboard'),
	getLiabilityReport: () =>
		apiFetch<{
			generatedAt: string;
			year: number;
			currency: string;
			activeStaffCount: number;
			totalLiabilityDays: number;
			totalCarriedForwardDays: number;
			totalAccruedDays: number;
			totalEstimatedValue: number;
			departmentalSummary: {
				department: string;
				staffCount: number;
				liabilityDays: number;
				carriedForwardDays: number;
				estimatedValue: number;
			}[];
			staffRecords: {
				email: string;
				name: string;
				department: string;
				entitlement: number;
				accruedThisYear: number;
				carriedForwardDays: number;
				compensationDays: number;
				daysTaken: number;
				remainingLiabilityDays: number;
				dailyRate: number;
				estimatedLiabilityValue: number;
			}[];
		}>('/api/hr/liability'),

	// Staff & Acting Supervisor
	getStaff: (includeInactive = false) =>
		apiFetch<StaffMember[]>(`/api/staff${includeInactive ? '?includeInactive=1' : ''}`),
	createStaff: (payload: {
		email: string;
		name: string;
		role: string;
		department: string;
		supervisorEmail?: string | null;
		supervisorName?: string | null;
		joinDate?: string | null;
		eligibleForLeave?: boolean;
		monthlyAccrualRate?: number;
		workingHoursPerDay?: number;
		password?: string;
	}) =>
		apiFetch<{ email: string }>('/api/staff', {
			method: 'POST',
			body: JSON.stringify(payload)
		}),
	updateStaff: (
		email: string,
		payload: {
			name?: string;
			role?: string;
			department?: string;
			supervisorEmail?: string | null;
			supervisorName?: string | null;
			joinDate?: string | null;
			eligibleForLeave?: boolean;
			monthlyAccrualRate?: number;
			workingHoursPerDay?: number;
			active?: boolean;
			accruedYearToDate?: number;
			usedYearToDate?: number;
			bfwDays?: number;
			bfwExpiryDate?: string | null;
			sickUsed?: number;
			compBalance?: number;
			annualDeficitAmount?: number;
			balanceAdjustmentReason?: string;
		}
	) =>
		apiFetch<{ ok?: boolean; email?: string; balancesCalibrated?: boolean }>(`/api/staff/${encodeURIComponent(email)}`, {
			method: 'PATCH',
			body: JSON.stringify(payload)
		}),
	deactivateStaff: (email: string) =>
		apiFetch<{ ok?: boolean }>(`/api/staff/${encodeURIComponent(email)}`, {
			method: 'DELETE'
		}),
	deleteStaff: (email: string) =>
		apiFetch<{ email: string; name: string }>(`/api/staff/${encodeURIComponent(email)}?permanent=true`, {
			method: 'DELETE'
		}),
	resetStaffPassword: (email: string, temporaryPassword?: string) =>
		apiFetch<{ email: string; temporaryPassword: string; message?: string }>(
			`/api/staff/${encodeURIComponent(email)}/reset-password`,
			{
				method: 'POST',
				body: JSON.stringify(temporaryPassword ? { temporaryPassword } : {})
			}
		),
	reconcileStaffBalances: (targetEmail?: string) =>
		apiFetch<{ processedCount: number; updatedCount: number }>('/api/staff/reconcile', {
			method: 'POST',
			body: JSON.stringify(targetEmail ? { targetEmail } : {})
		}),
	getActingSupervisor: () =>
		apiFetch<{
			active: boolean;
			actingEmail: string | null;
			actingName: string | null;
			startDate: string | null;
			endDate: string | null;
			notes: string | null;
		}>('/api/staff/acting-supervisor'),
	setActingSupervisor: (payload: {
		active: boolean;
		actingEmail?: string | null;
		startDate?: string | null;
		endDate?: string | null;
		notes?: string | null;
	}) =>
		apiFetch<{ message?: string }>('/api/staff/acting-supervisor', {
			method: 'POST',
			body: JSON.stringify(payload)
		}),

	// Holidays & Blackouts
	getHolidays: () => apiFetch<GazettedHoliday[]>('/api/holidays'),
	addHoliday: (payload: { name: string; date: string; description?: string; isRecurring?: boolean }) =>
		apiFetch<{ holidayId?: string }>('/api/holidays', {
			method: 'POST',
			body: JSON.stringify(payload)
		}),
	deleteHoliday: (holidayId: string) =>
		apiFetch<{ ok?: boolean }>('/api/holidays', {
			method: 'DELETE',
			body: JSON.stringify({ holidayId })
		}),
	recalibrateHolidays: () =>
		apiFetch<{ updatedCount?: number; message?: string }>('/api/holidays/recalibrate', {
			method: 'POST'
		}),
	getBlackouts: () => apiFetch<BlackoutPeriod[]>('/api/blackouts'),
	saveBlackout: (payload: {
		id?: string;
		name: string;
		department: string;
		startDate: string;
		endDate: string;
		severity: 'warning' | 'strict';
		minimumStaffing: number;
		reason?: string;
	}) =>
		apiFetch<{ periodId?: string }>('/api/blackouts', {
			method: 'POST',
			body: JSON.stringify(payload)
		}),
	deleteBlackout: (periodId: string) =>
		apiFetch<{ ok?: boolean }>('/api/blackouts', {
			method: 'DELETE',
			body: JSON.stringify({ periodId })
		}),

	// System Admin
	triggerMonthlyAccrual: () =>
		apiFetch<{ processedCount?: number; message?: string }>('/api/admin/accrual', { method: 'POST' }),
	triggerDailyHeartbeat: () =>
		apiFetch<{ date: string; awayTodayCount: number; expiredBfwUpdated: number; message: string }>(
			'/api/admin/heartbeat',
			{ method: 'POST' }
		),
	triggerYearEndRollover: (targetYear: number) =>
		apiFetch<{ processedCount?: number; message?: string }>('/api/admin/year-end', {
			method: 'POST',
			body: JSON.stringify({ targetYear })
		}),
	getSystemConfig: () => apiFetch<Record<string, string>>('/api/admin/config'),
	saveSystemConfig: (config: Record<string, string>) =>
		apiFetch<{ ok?: boolean }>('/api/admin/config', {
			method: 'POST',
			body: JSON.stringify({ config })
		}),
	getAuditLogs: (limit = 100) =>
		apiFetch<{ id: number; action: string; performedBy: string | null; details: unknown; createdAt: string }[]>(
			`/api/admin/audit-logs?limit=${limit}`
		),
	importJsonData: (payload: { staffJson?: unknown; applicationsJson?: unknown }) =>
		apiFetch<{ staffImported: number; applicationsImported: number; awardsImported: number }>(
			'/api/admin/import-json',
			{
				method: 'POST',
				body: JSON.stringify(payload)
			}
		),
	clearSystemData: (confirmationPhrase: string, currentPassword: string) =>
		apiFetch<{
			preservedSuperAdmin: string;
			preservedTables: string[];
			deleted: {
				staff: number;
				sessions: number;
				leaveApplications: number;
				compensationClaims: number;
				compensationAwards: number;
				blackoutPeriods: number;
				annualResetLogs: number;
				auditLogs: number;
			};
		}>('/api/admin/clear-data', {
			method: 'POST',
			body: JSON.stringify({ confirmationPhrase, currentPassword })
		}),
	exportCsvUrl: (params?: { year?: number; department?: string }) => {
		const qs = new URLSearchParams();
		if (params?.year !== undefined) qs.set('year', String(params.year));
		if (params?.department) qs.set('department', params.department);
		const query = qs.toString();
		return `/api/admin/export${query ? `?${query}` : ''}`;
	},
	getSystemHealth: async (): Promise<SystemHealth> => {
		const res = await fetch('/api/health', { credentials: 'same-origin' });
		return (await res.json()) as SystemHealth;
	},

	// Gemini AI Assistant
	askAi: (question: string, history: { role: 'user' | 'model'; text: string }[] = []) =>
		apiFetch<{ reply: string; modelUsed?: string }>('/api/ai/ask', {
			method: 'POST',
			body: JSON.stringify({ question, history })
		})
};
