import {
	bigint,
	boolean,
	date,
	datetime,
	decimal,
	index,
	int,
	json,
	mysqlTable,
	text,
	uniqueIndex,
	varchar
} from 'drizzle-orm/mysql-core';
import { sql } from 'drizzle-orm';

export const staff = mysqlTable(
	'staff',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		email: varchar('email', { length: 255 }).notNull(),
		name: varchar('name', { length: 255 }).notNull(),
		role: varchar('role', { length: 32 }).notNull().default('staff'),
		department: varchar('department', { length: 128 }).notNull().default('Unassigned'),
		supervisorEmail: varchar('supervisor_email', { length: 255 }),
		supervisorName: varchar('supervisor_name', { length: 255 }),
		workingHoursPerDay: decimal('working_hours_per_day', { precision: 8, scale: 3 })
			.notNull()
			.default('8.000'),
		joinDate: date('join_date', { mode: 'string' }),
		eligibleForLeave: boolean('eligible_for_leave').notNull().default(true),
		active: boolean('active').notNull().default(true),
		passwordHash: varchar('password_hash', { length: 255 }),
		mustChangePassword: boolean('must_change_password').notNull().default(false),

		// Leave accrual & annual pool
		monthlyAccrualRate: decimal('monthly_accrual_rate', { precision: 8, scale: 3 })
			.notNull()
			.default('1.750'),
		accruedYearToDate: decimal('accrued_year_to_date', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		usedYearToDate: decimal('used_year_to_date', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		availableBalance: decimal('available_balance', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		totalAccruedSinceJoin: decimal('total_accrued_since_join', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		lastAccrualDate: date('last_accrual_date', { mode: 'string' }),
		nextAccrualDate: date('next_accrual_date', { mode: 'string' }),
		annualDeficitAmount: decimal('annual_deficit_amount', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		annualDeficitInitialCarried: decimal('annual_deficit_initial_carried', {
			precision: 8,
			scale: 3
		})
			.notNull()
			.default('0.000'),
		annualDeficitFromYear: int('annual_deficit_from_year'),
		annualDeficitRecoveryJson: json('annual_deficit_recovery_json').$type<unknown[] | null>(),

		// Brought forward leave (expires at Easter)
		bfwDays: decimal('bfw_days', { precision: 8, scale: 3 }).notNull().default('0.000'),
		bfwOriginalGrant: decimal('bfw_original_grant', { precision: 8, scale: 3 }),
		bfwExpiryDate: date('bfw_expiry_date', { mode: 'string' }),
		bfwYearEarned: int('bfw_year_earned'),
		bfwYearExpires: int('bfw_year_expires'),
		bfwIsExpired: boolean('bfw_is_expired').notNull().default(false),
		bfwNote: varchar('bfw_note', { length: 512 }),

		// Compensation leave (TOIL, never expires)
		compBalance: decimal('comp_balance', { precision: 8, scale: 3 }).notNull().default('0.000'),
		compUsed: decimal('comp_used', { precision: 8, scale: 3 }).notNull().default('0.000'),
		compEarnedYtd: decimal('comp_earned_ytd', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		compLastCredited: datetime('comp_last_credited', { mode: 'date' }),

		// Sick leave
		sickUsed: decimal('sick_used', { precision: 8, scale: 3 }).notNull().default('0.000'),
		sickResetDate: date('sick_reset_date', { mode: 'string' }),

		// Acting supervisor delegation
		actingSupervisorActive: boolean('acting_supervisor_active').notNull().default(false),
		actingSupervisorEmail: varchar('acting_supervisor_email', { length: 255 }),
		actingSupervisorName: varchar('acting_supervisor_name', { length: 255 }),
		actingSupervisorStartDate: date('acting_supervisor_start_date', { mode: 'string' }),
		actingSupervisorEndDate: date('acting_supervisor_end_date', { mode: 'string' }),
		actingSupervisorNotes: text('acting_supervisor_notes'),

		// Historical & extension metadata
		leaveHistoryJson: json('leave_history_json').$type<Record<string, unknown> | null>(),
		metadataJson: json('metadata_json').$type<Record<string, unknown> | null>(),
		deactivatedAt: datetime('deactivated_at', { mode: 'date' }),
		deactivatedBy: varchar('deactivated_by', { length: 255 }),

		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		updatedAt: datetime('updated_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
	},
	(table) => [
		uniqueIndex('uq_staff_email').on(table.email),
		index('idx_staff_supervisor_active').on(table.supervisorEmail, table.active),
		index('idx_staff_dept_active').on(table.department, table.active),
		index('idx_staff_role_active').on(table.role, table.active)
	]
);

export const sessions = mysqlTable(
	'sessions',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		sessionToken: varchar('session_token', { length: 128 }).notNull(),
		staffId: bigint('staff_id', { mode: 'number', unsigned: true })
			.notNull()
			.references(() => staff.id, { onDelete: 'cascade' }),
		expiresAt: datetime('expires_at', { mode: 'date' }).notNull(),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		lastSeenAt: datetime('last_seen_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`)
	},
	(table) => [
		uniqueIndex('uq_sessions_token').on(table.sessionToken),
		index('idx_sessions_staff').on(table.staffId),
		index('idx_sessions_expires_at').on(table.expiresAt)
	]
);

export const leaveApplications = mysqlTable(
	'leave_applications',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		appId: varchar('app_id', { length: 64 }).notNull(),
		staffId: bigint('staff_id', { mode: 'number', unsigned: true }).references(() => staff.id, {
			onDelete: 'set null'
		}),
		email: varchar('email', { length: 255 }).notNull(),
		name: varchar('name', { length: 255 }).notNull(),
		department: varchar('department', { length: 128 }).notNull().default('Unassigned'),
		role: varchar('role', { length: 32 }).notNull().default('staff'),
		leaveType: varchar('leave_type', { length: 64 }).notNull(),
		leaveMode: varchar('leave_mode', { length: 32 }).notNull().default('Daily'),
		startDate: date('start_date', { mode: 'string' }).notNull(),
		endDate: date('end_date', { mode: 'string' }).notNull(),
		hours: decimal('hours', { precision: 8, scale: 3 }),
		duration: decimal('duration', { precision: 8, scale: 3 }).notNull(),
		calendarDays: decimal('calendar_days', { precision: 8, scale: 3 }).notNull().default('0.000'),
		reason: text('reason').notNull(),
		status: varchar('status', { length: 32 }).notNull().default('Pending'),
		approvalStage: varchar('approval_stage', { length: 64 }),
		requiresDualApproval: boolean('requires_dual_approval').notNull().default(false),
		dateApplied: date('date_applied', { mode: 'string' }),
		processedDate: datetime('processed_date', { mode: 'date' }),
		processedBy: varchar('processed_by', { length: 255 }),
		comment: text('comment'),
		supervisorName: varchar('supervisor_name', { length: 255 }),
		supervisorEmail: varchar('supervisor_email', { length: 255 }),
		supervisorApprovalJson: json('supervisor_approval_json').$type<Record<string, unknown> | null>(),
		hrApprovalJson: json('hr_approval_json').$type<Record<string, unknown> | null>(),
		workingHoursPerDay: decimal('working_hours_per_day', { precision: 8, scale: 3 })
			.notNull()
			.default('8.000'),

		// Deduction breakdown
		deductFromAnnual: decimal('deduct_from_annual', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		deductFromBroughtForward: decimal('deduct_from_brought_forward', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		deductFromSick: decimal('deduct_from_sick', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		deductFromCompensation: decimal('deduct_from_compensation', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),

		// Brought forward snapshot
		originalBfwGrant: decimal('original_bfw_grant', { precision: 8, scale: 3 }),
		bfwExpiryDate: date('bfw_expiry_date', { mode: 'string' }),
		bfwYearEarned: int('bfw_year_earned'),
		bfwYearExpires: int('bfw_year_expires'),

		// Cancellation details
		cancelledDate: datetime('cancelled_date', { mode: 'date' }),
		cancelledBy: varchar('cancelled_by', { length: 255 }),
		cancelReason: text('cancel_reason'),

		// Attachments
		attachment: text('attachment'),
		attachmentUrl: text('attachment_url'),
		attachmentFileId: varchar('attachment_file_id', { length: 255 }),
		attachmentFileName: varchar('attachment_file_name', { length: 255 }),
		attachmentName: varchar('attachment_name', { length: 255 }),

		// Handover details
		handoverEmail: varchar('handover_email', { length: 255 }),
		handoverName: varchar('handover_name', { length: 255 }),
		handoverColleagueEmail: varchar('handover_colleague_email', { length: 255 }),
		handoverColleagueName: varchar('handover_colleague_name', { length: 255 }),
		handoverNotes: text('handover_notes'),
		handoverStatus: varchar('handover_status', { length: 32 }),
		handoverTasksJson: json('handover_tasks_json').$type<unknown[] | null>(),

		// Sync & metadata
		vacationResponderConfigured: boolean('vacation_responder_configured').notNull().default(false),
		calendarEventId: varchar('calendar_event_id', { length: 255 }),
		metadataJson: json('metadata_json').$type<Record<string, unknown> | null>(),

		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		updatedAt: datetime('updated_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
	},
	(table) => [
		uniqueIndex('uq_leave_apps_app_id').on(table.appId),
		index('idx_leave_apps_email_status').on(table.email, table.status),
		index('idx_leave_apps_supervisor_status').on(table.supervisorEmail, table.status),
		index('idx_leave_apps_dates').on(table.startDate, table.endDate),
		index('idx_leave_apps_dept_status_dates').on(
			table.department,
			table.status,
			table.startDate,
			table.endDate
		),
		index('idx_leave_apps_handover').on(table.handoverEmail, table.status)
	]
);

export const compensationClaims = mysqlTable(
	'compensation_claims',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		claimId: varchar('claim_id', { length: 64 }).notNull(),
		staffId: bigint('staff_id', { mode: 'number', unsigned: true }).references(() => staff.id, {
			onDelete: 'set null'
		}),
		email: varchar('email', { length: 255 }).notNull(),
		name: varchar('name', { length: 255 }).notNull(),
		department: varchar('department', { length: 128 }).notNull().default('General'),
		dateWorked: date('date_worked', { mode: 'string' }).notNull(),
		hoursWorked: decimal('hours_worked', { precision: 8, scale: 3 }).notNull(),
		daysEarned: decimal('days_earned', { precision: 8, scale: 3 }).notNull(),
		reason: text('reason').notNull(),
		location: varchar('location', { length: 255 }),
		supervisorEmail: varchar('supervisor_email', { length: 255 }),
		status: varchar('status', { length: 32 }).notNull().default('Pending'),
		dateSubmitted: datetime('date_submitted', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		processedDate: datetime('processed_date', { mode: 'date' }),
		processedBy: varchar('processed_by', { length: 255 }),
		comment: text('comment'),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		updatedAt: datetime('updated_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
	},
	(table) => [
		uniqueIndex('uq_comp_claims_claim_id').on(table.claimId),
		index('idx_comp_claims_email_status').on(table.email, table.status),
		index('idx_comp_claims_supervisor_status').on(table.supervisorEmail, table.status)
	]
);

export const compensationAwards = mysqlTable(
	'compensation_awards',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		awardId: varchar('award_id', { length: 64 }).notNull(),
		staffId: bigint('staff_id', { mode: 'number', unsigned: true }).references(() => staff.id, {
			onDelete: 'set null'
		}),
		email: varchar('email', { length: 255 }).notNull(),
		claimId: varchar('claim_id', { length: 64 }),
		awardDate: date('award_date', { mode: 'string' }).notNull(),
		workDate: date('work_date', { mode: 'string' }),
		hoursWorked: decimal('hours_worked', { precision: 8, scale: 3 }),
		days: decimal('days', { precision: 8, scale: 3 }).notNull(),
		reason: text('reason'),
		location: varchar('location', { length: 255 }),
		awardedBy: varchar('awarded_by', { length: 255 }).notNull(),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`)
	},
	(table) => [
		uniqueIndex('uq_comp_awards_award_id').on(table.awardId),
		index('idx_comp_awards_email').on(table.email)
	]
);

export const gazettedHolidays = mysqlTable(
	'gazetted_holidays',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		holidayId: varchar('holiday_id', { length: 64 }).notNull(),
		name: varchar('name', { length: 255 }).notNull(),
		holidayDate: date('holiday_date', { mode: 'string' }).notNull(),
		description: text('description'),
		isRecurring: boolean('is_recurring').notNull().default(false),
		addedBy: varchar('added_by', { length: 255 }),
		addedAt: datetime('added_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		updatedAt: datetime('updated_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
	},
	(table) => [
		uniqueIndex('uq_holidays_holiday_id').on(table.holidayId),
		uniqueIndex('uq_holidays_date').on(table.holidayDate)
	]
);

export const blackoutPeriods = mysqlTable(
	'blackout_periods',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		periodId: varchar('period_id', { length: 64 }).notNull(),
		name: varchar('name', { length: 255 }).notNull(),
		department: varchar('department', { length: 128 }).notNull().default('All'),
		startDate: date('start_date', { mode: 'string' }).notNull(),
		endDate: date('end_date', { mode: 'string' }).notNull(),
		severity: varchar('severity', { length: 32 }).notNull().default('warning'),
		reason: text('reason'),
		minimumStaffing: int('minimum_staffing').notNull().default(2),
		updatedBy: varchar('updated_by', { length: 255 }),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		updatedAt: datetime('updated_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
	},
	(table) => [
		uniqueIndex('uq_blackout_period_id').on(table.periodId),
		index('idx_blackout_dates').on(table.startDate, table.endDate),
		index('idx_blackout_dept_dates').on(table.department, table.startDate, table.endDate)
	]
);

export const systemConfig = mysqlTable(
	'system_config',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		configKey: varchar('config_key', { length: 128 }).notNull(),
		configValue: text('config_value').notNull(),
		updatedBy: varchar('updated_by', { length: 255 }),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`),
		updatedAt: datetime('updated_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
	},
	(table) => [uniqueIndex('uq_system_config_key').on(table.configKey)]
);

export const auditLogs = mysqlTable(
	'audit_logs',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		action: varchar('action', { length: 128 }).notNull(),
		performedBy: varchar('performed_by', { length: 255 }),
		detailsJson: json('details_json').$type<Record<string, unknown> | null>(),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`)
	},
	(table) => [
		index('idx_audit_action_created').on(table.action, table.createdAt),
		index('idx_audit_actor_created').on(table.performedBy, table.createdAt)
	]
);

export const annualResetLogs = mysqlTable(
	'annual_reset_logs',
	{
		id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
		sourceYear: int('source_year').notNull(),
		targetYear: int('target_year').notNull(),
		easterDate: date('easter_date', { mode: 'string' }).notNull(),
		performedBy: varchar('performed_by', { length: 255 }).notNull(),
		processedCount: int('processed_count').notNull().default(0),
		totalCarriedForward: decimal('total_carried_forward', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		totalCompensationCarried: decimal('total_compensation_carried', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		totalAnnualDeficit: decimal('total_annual_deficit', { precision: 8, scale: 3 })
			.notNull()
			.default('0.000'),
		carryForwardLogJson: json('carry_forward_log_json').$type<unknown[] | null>(),
		annualDeficitLogJson: json('annual_deficit_log_json').$type<unknown[] | null>(),
		createdAt: datetime('created_at', { mode: 'date' })
			.notNull()
			.default(sql`CURRENT_TIMESTAMP`)
	},
	(table) => [uniqueIndex('uq_annual_reset_source_year').on(table.sourceYear)]
);

export type StaffSelect = typeof staff.$inferSelect;
export type StaffInsert = typeof staff.$inferInsert;
export type LeaveApplicationSelect = typeof leaveApplications.$inferSelect;
export type CompensationClaimSelect = typeof compensationClaims.$inferSelect;
export type CompensationAwardSelect = typeof compensationAwards.$inferSelect;
export type GazettedHolidaySelect = typeof gazettedHolidays.$inferSelect;
export type BlackoutPeriodSelect = typeof blackoutPeriods.$inferSelect;
