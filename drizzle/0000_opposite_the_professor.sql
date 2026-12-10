CREATE TABLE `annual_reset_logs` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`source_year` int NOT NULL,
	`target_year` int NOT NULL,
	`easter_date` date NOT NULL,
	`performed_by` varchar(255) NOT NULL,
	`processed_count` int NOT NULL DEFAULT 0,
	`total_carried_forward` decimal(8,3) NOT NULL DEFAULT '0.000',
	`total_compensation_carried` decimal(8,3) NOT NULL DEFAULT '0.000',
	`total_annual_deficit` decimal(8,3) NOT NULL DEFAULT '0.000',
	`carry_forward_log_json` json,
	`annual_deficit_log_json` json,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `annual_reset_logs_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_annual_reset_source_year` UNIQUE(`source_year`)
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`action` varchar(128) NOT NULL,
	`performed_by` varchar(255),
	`details_json` json,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `blackout_periods` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`period_id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`department` varchar(128) NOT NULL DEFAULT 'All',
	`start_date` date NOT NULL,
	`end_date` date NOT NULL,
	`severity` varchar(32) NOT NULL DEFAULT 'warning',
	`reason` text,
	`minimum_staffing` int NOT NULL DEFAULT 2,
	`updated_by` varchar(255),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `blackout_periods_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_blackout_period_id` UNIQUE(`period_id`)
);
--> statement-breakpoint
CREATE TABLE `compensation_awards` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`award_id` varchar(64) NOT NULL,
	`staff_id` bigint unsigned,
	`email` varchar(255) NOT NULL,
	`claim_id` varchar(64),
	`award_date` date NOT NULL,
	`work_date` date,
	`hours_worked` decimal(8,3),
	`days` decimal(8,3) NOT NULL,
	`reason` text,
	`location` varchar(255),
	`awarded_by` varchar(255) NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `compensation_awards_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_comp_awards_award_id` UNIQUE(`award_id`)
);
--> statement-breakpoint
CREATE TABLE `compensation_claims` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`claim_id` varchar(64) NOT NULL,
	`staff_id` bigint unsigned,
	`email` varchar(255) NOT NULL,
	`name` varchar(255) NOT NULL,
	`department` varchar(128) NOT NULL DEFAULT 'General',
	`date_worked` date NOT NULL,
	`hours_worked` decimal(8,3) NOT NULL,
	`days_earned` decimal(8,3) NOT NULL,
	`reason` text NOT NULL,
	`location` varchar(255),
	`supervisor_email` varchar(255),
	`status` varchar(32) NOT NULL DEFAULT 'Pending',
	`date_submitted` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`processed_date` datetime,
	`processed_by` varchar(255),
	`comment` text,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `compensation_claims_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_comp_claims_claim_id` UNIQUE(`claim_id`)
);
--> statement-breakpoint
CREATE TABLE `gazetted_holidays` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`holiday_id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`holiday_date` date NOT NULL,
	`description` text,
	`is_recurring` boolean NOT NULL DEFAULT false,
	`added_by` varchar(255),
	`added_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `gazetted_holidays_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_holidays_holiday_id` UNIQUE(`holiday_id`),
	CONSTRAINT `uq_holidays_date` UNIQUE(`holiday_date`)
);
--> statement-breakpoint
CREATE TABLE `leave_applications` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`app_id` varchar(64) NOT NULL,
	`staff_id` bigint unsigned,
	`email` varchar(255) NOT NULL,
	`name` varchar(255) NOT NULL,
	`department` varchar(128) NOT NULL DEFAULT 'Unassigned',
	`role` varchar(32) NOT NULL DEFAULT 'staff',
	`leave_type` varchar(64) NOT NULL,
	`leave_mode` varchar(32) NOT NULL DEFAULT 'Daily',
	`start_date` date NOT NULL,
	`end_date` date NOT NULL,
	`hours` decimal(8,3),
	`duration` decimal(8,3) NOT NULL,
	`calendar_days` decimal(8,3) NOT NULL DEFAULT '0.000',
	`reason` text NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'Pending',
	`approval_stage` varchar(64),
	`requires_dual_approval` boolean NOT NULL DEFAULT false,
	`date_applied` date,
	`processed_date` datetime,
	`processed_by` varchar(255),
	`comment` text,
	`supervisor_name` varchar(255),
	`supervisor_email` varchar(255),
	`supervisor_approval_json` json,
	`hr_approval_json` json,
	`working_hours_per_day` decimal(8,3) NOT NULL DEFAULT '8.000',
	`deduct_from_annual` decimal(8,3) NOT NULL DEFAULT '0.000',
	`deduct_from_brought_forward` decimal(8,3) NOT NULL DEFAULT '0.000',
	`deduct_from_sick` decimal(8,3) NOT NULL DEFAULT '0.000',
	`deduct_from_compensation` decimal(8,3) NOT NULL DEFAULT '0.000',
	`original_bfw_grant` decimal(8,3),
	`bfw_expiry_date` date,
	`bfw_year_earned` int,
	`bfw_year_expires` int,
	`cancelled_date` datetime,
	`cancelled_by` varchar(255),
	`cancel_reason` text,
	`attachment` text,
	`attachment_url` text,
	`attachment_file_id` varchar(255),
	`attachment_file_name` varchar(255),
	`attachment_name` varchar(255),
	`handover_email` varchar(255),
	`handover_name` varchar(255),
	`handover_colleague_email` varchar(255),
	`handover_colleague_name` varchar(255),
	`handover_notes` text,
	`handover_status` varchar(32),
	`handover_tasks_json` json,
	`vacation_responder_configured` boolean NOT NULL DEFAULT false,
	`calendar_event_id` varchar(255),
	`metadata_json` json,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `leave_applications_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_leave_apps_app_id` UNIQUE(`app_id`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`session_token` varchar(128) NOT NULL,
	`staff_id` bigint unsigned NOT NULL,
	`expires_at` datetime NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`last_seen_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_sessions_token` UNIQUE(`session_token`)
);
--> statement-breakpoint
CREATE TABLE `staff` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`email` varchar(255) NOT NULL,
	`name` varchar(255) NOT NULL,
	`role` varchar(32) NOT NULL DEFAULT 'staff',
	`department` varchar(128) NOT NULL DEFAULT 'Unassigned',
	`supervisor_email` varchar(255),
	`supervisor_name` varchar(255),
	`working_hours_per_day` decimal(8,3) NOT NULL DEFAULT '8.000',
	`join_date` date,
	`eligible_for_leave` boolean NOT NULL DEFAULT true,
	`active` boolean NOT NULL DEFAULT true,
	`password_hash` varchar(255),
	`must_change_password` boolean NOT NULL DEFAULT false,
	`monthly_accrual_rate` decimal(8,3) NOT NULL DEFAULT '1.750',
	`accrued_year_to_date` decimal(8,3) NOT NULL DEFAULT '0.000',
	`used_year_to_date` decimal(8,3) NOT NULL DEFAULT '0.000',
	`available_balance` decimal(8,3) NOT NULL DEFAULT '0.000',
	`total_accrued_since_join` decimal(8,3) NOT NULL DEFAULT '0.000',
	`last_accrual_date` date,
	`next_accrual_date` date,
	`annual_deficit_amount` decimal(8,3) NOT NULL DEFAULT '0.000',
	`annual_deficit_initial_carried` decimal(8,3) NOT NULL DEFAULT '0.000',
	`annual_deficit_from_year` int,
	`annual_deficit_recovery_json` json,
	`bfw_days` decimal(8,3) NOT NULL DEFAULT '0.000',
	`bfw_original_grant` decimal(8,3),
	`bfw_expiry_date` date,
	`bfw_year_earned` int,
	`bfw_year_expires` int,
	`bfw_is_expired` boolean NOT NULL DEFAULT false,
	`bfw_note` varchar(512),
	`comp_balance` decimal(8,3) NOT NULL DEFAULT '0.000',
	`comp_used` decimal(8,3) NOT NULL DEFAULT '0.000',
	`comp_earned_ytd` decimal(8,3) NOT NULL DEFAULT '0.000',
	`comp_last_credited` datetime,
	`sick_used` decimal(8,3) NOT NULL DEFAULT '0.000',
	`sick_reset_date` date,
	`acting_supervisor_active` boolean NOT NULL DEFAULT false,
	`acting_supervisor_email` varchar(255),
	`acting_supervisor_name` varchar(255),
	`acting_supervisor_start_date` date,
	`acting_supervisor_end_date` date,
	`acting_supervisor_notes` text,
	`leave_history_json` json,
	`metadata_json` json,
	`deactivated_at` datetime,
	`deactivated_by` varchar(255),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `staff_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_staff_email` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `system_config` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`config_key` varchar(128) NOT NULL,
	`config_value` text NOT NULL,
	`updated_by` varchar(255),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `system_config_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_system_config_key` UNIQUE(`config_key`)
);
--> statement-breakpoint
ALTER TABLE `compensation_awards` ADD CONSTRAINT `compensation_awards_staff_id_staff_id_fk` FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `compensation_claims` ADD CONSTRAINT `compensation_claims_staff_id_staff_id_fk` FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leave_applications` ADD CONSTRAINT `leave_applications_staff_id_staff_id_fk` FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_staff_id_staff_id_fk` FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_audit_action_created` ON `audit_logs` (`action`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_actor_created` ON `audit_logs` (`performed_by`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_blackout_dates` ON `blackout_periods` (`start_date`,`end_date`);--> statement-breakpoint
CREATE INDEX `idx_blackout_dept_dates` ON `blackout_periods` (`department`,`start_date`,`end_date`);--> statement-breakpoint
CREATE INDEX `idx_comp_awards_email` ON `compensation_awards` (`email`);--> statement-breakpoint
CREATE INDEX `idx_comp_claims_email_status` ON `compensation_claims` (`email`,`status`);--> statement-breakpoint
CREATE INDEX `idx_comp_claims_supervisor_status` ON `compensation_claims` (`supervisor_email`,`status`);--> statement-breakpoint
CREATE INDEX `idx_leave_apps_email_status` ON `leave_applications` (`email`,`status`);--> statement-breakpoint
CREATE INDEX `idx_leave_apps_supervisor_status` ON `leave_applications` (`supervisor_email`,`status`);--> statement-breakpoint
CREATE INDEX `idx_leave_apps_dates` ON `leave_applications` (`start_date`,`end_date`);--> statement-breakpoint
CREATE INDEX `idx_leave_apps_dept_status_dates` ON `leave_applications` (`department`,`status`,`start_date`,`end_date`);--> statement-breakpoint
CREATE INDEX `idx_leave_apps_handover` ON `leave_applications` (`handover_email`,`status`);--> statement-breakpoint
CREATE INDEX `idx_sessions_staff` ON `sessions` (`staff_id`);--> statement-breakpoint
CREATE INDEX `idx_sessions_expires_at` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_staff_supervisor_active` ON `staff` (`supervisor_email`,`active`);--> statement-breakpoint
CREATE INDEX `idx_staff_dept_active` ON `staff` (`department`,`active`);--> statement-breakpoint
CREATE INDEX `idx_staff_role_active` ON `staff` (`role`,`active`);