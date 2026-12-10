-- AgriLeave MySQL Schema (InnoDB, utf8mb4, DECIMAL(8,3) for all leave quantities)

CREATE TABLE IF NOT EXISTS staff (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    email VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'staff',
    department VARCHAR(128) NOT NULL DEFAULT 'Unassigned',
    supervisor_email VARCHAR(255) NULL,
    supervisor_name VARCHAR(255) NULL,
    working_hours_per_day DECIMAL(8, 3) NOT NULL DEFAULT 8.000,
    join_date DATE NULL,
    eligible_for_leave TINYINT(1) NOT NULL DEFAULT 1,
    active TINYINT(1) NOT NULL DEFAULT 1,
    password_hash VARCHAR(255) NULL,
    must_change_password TINYINT(1) NOT NULL DEFAULT 0,

    -- Leave accrual & annual pool
    monthly_accrual_rate DECIMAL(8, 3) NOT NULL DEFAULT 1.750,
    accrued_year_to_date DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    used_year_to_date DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    available_balance DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    total_accrued_since_join DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    last_accrual_date DATE NULL,
    next_accrual_date DATE NULL,
    annual_deficit_amount DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    annual_deficit_initial_carried DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    annual_deficit_from_year INT NULL,
    annual_deficit_recovery_json JSON NULL,

    -- Brought forward leave (expires at Easter)
    bfw_days DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    bfw_original_grant DECIMAL(8, 3) NULL,
    bfw_expiry_date DATE NULL,
    bfw_year_earned INT NULL,
    bfw_year_expires INT NULL,
    bfw_is_expired TINYINT(1) NOT NULL DEFAULT 0,
    bfw_note VARCHAR(512) NULL,

    -- Compensation leave (TOIL, never expires)
    comp_balance DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    comp_used DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    comp_earned_ytd DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    comp_last_credited DATETIME NULL,

    -- Sick leave
    sick_used DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    sick_reset_date DATE NULL,

    -- Acting supervisor delegation
    acting_supervisor_active TINYINT(1) NOT NULL DEFAULT 0,
    acting_supervisor_email VARCHAR(255) NULL,
    acting_supervisor_name VARCHAR(255) NULL,
    acting_supervisor_start_date DATE NULL,
    acting_supervisor_end_date DATE NULL,
    acting_supervisor_notes TEXT NULL,

    -- Historical & extension metadata
    leave_history_json JSON NULL,
    metadata_json JSON NULL,
    deactivated_at DATETIME NULL,
    deactivated_by VARCHAR(255) NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_staff_email (email),
    KEY idx_staff_supervisor_active (supervisor_email, active),
    KEY idx_staff_dept_active (department, active),
    KEY idx_staff_role_active (role, active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    session_token VARCHAR(128) NOT NULL,
    staff_id BIGINT UNSIGNED NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_sessions_token (session_token),
    KEY idx_sessions_staff (staff_id),
    KEY idx_sessions_expires_at (expires_at),
    CONSTRAINT fk_sessions_staff FOREIGN KEY (staff_id) REFERENCES staff (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS leave_applications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    app_id VARCHAR(64) NOT NULL,
    staff_id BIGINT UNSIGNED NULL,
    email VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    department VARCHAR(128) NOT NULL DEFAULT 'Unassigned',
    role VARCHAR(32) NOT NULL DEFAULT 'staff',
    leave_type VARCHAR(64) NOT NULL,
    leave_mode VARCHAR(32) NOT NULL DEFAULT 'Daily',
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    hours DECIMAL(8, 3) NULL,
    duration DECIMAL(8, 3) NOT NULL,
    calendar_days DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    reason TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'Pending',
    approval_stage VARCHAR(64) NULL,
    requires_dual_approval TINYINT(1) NOT NULL DEFAULT 0,
    date_applied DATE NULL,
    processed_date DATETIME NULL,
    processed_by VARCHAR(255) NULL,
    comment TEXT NULL,
    supervisor_name VARCHAR(255) NULL,
    supervisor_email VARCHAR(255) NULL,
    supervisor_approval_json JSON NULL,
    hr_approval_json JSON NULL,
    working_hours_per_day DECIMAL(8, 3) NOT NULL DEFAULT 8.000,

    -- Deduction breakdown
    deduct_from_annual DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    deduct_from_brought_forward DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    deduct_from_sick DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    deduct_from_compensation DECIMAL(8, 3) NOT NULL DEFAULT 0.000,

    -- Brought forward snapshot
    original_bfw_grant DECIMAL(8, 3) NULL,
    bfw_expiry_date DATE NULL,
    bfw_year_earned INT NULL,
    bfw_year_expires INT NULL,

    -- Cancellation details
    cancelled_date DATETIME NULL,
    cancelled_by VARCHAR(255) NULL,
    cancel_reason TEXT NULL,

    -- Attachments
    attachment TEXT NULL,
    attachment_url TEXT NULL,
    attachment_file_id VARCHAR(255) NULL,
    attachment_file_name VARCHAR(255) NULL,
    attachment_name VARCHAR(255) NULL,

    -- Handover details
    handover_email VARCHAR(255) NULL,
    handover_name VARCHAR(255) NULL,
    handover_colleague_email VARCHAR(255) NULL,
    handover_colleague_name VARCHAR(255) NULL,
    handover_notes TEXT NULL,
    handover_status VARCHAR(32) NULL,
    handover_tasks_json JSON NULL,

    -- Sync & metadata
    vacation_responder_configured TINYINT(1) NOT NULL DEFAULT 0,
    calendar_event_id VARCHAR(255) NULL,
    metadata_json JSON NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_leave_apps_app_id (app_id),
    KEY idx_leave_apps_email_status (email, status),
    KEY idx_leave_apps_supervisor_status (supervisor_email, status),
    KEY idx_leave_apps_dates (start_date, end_date),
    KEY idx_leave_apps_dept_status_dates (department, status, start_date, end_date),
    KEY idx_leave_apps_handover (handover_email, status),
    CONSTRAINT fk_leave_apps_staff FOREIGN KEY (staff_id) REFERENCES staff (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS compensation_claims (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    claim_id VARCHAR(64) NOT NULL,
    staff_id BIGINT UNSIGNED NULL,
    email VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    department VARCHAR(128) NOT NULL DEFAULT 'General',
    date_worked DATE NOT NULL,
    hours_worked DECIMAL(8, 3) NOT NULL,
    days_earned DECIMAL(8, 3) NOT NULL,
    reason TEXT NOT NULL,
    location VARCHAR(255) NULL,
    supervisor_email VARCHAR(255) NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'Pending',
    date_submitted DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_date DATETIME NULL,
    processed_by VARCHAR(255) NULL,
    comment TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_comp_claims_claim_id (claim_id),
    KEY idx_comp_claims_email_status (email, status),
    KEY idx_comp_claims_supervisor_status (supervisor_email, status),
    CONSTRAINT fk_comp_claims_staff FOREIGN KEY (staff_id) REFERENCES staff (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS compensation_awards (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    award_id VARCHAR(64) NOT NULL,
    staff_id BIGINT UNSIGNED NULL,
    email VARCHAR(255) NOT NULL,
    claim_id VARCHAR(64) NULL,
    award_date DATE NOT NULL,
    work_date DATE NULL,
    hours_worked DECIMAL(8, 3) NULL,
    days DECIMAL(8, 3) NOT NULL,
    reason TEXT NULL,
    location VARCHAR(255) NULL,
    awarded_by VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_comp_awards_award_id (award_id),
    KEY idx_comp_awards_email (email),
    CONSTRAINT fk_comp_awards_staff FOREIGN KEY (staff_id) REFERENCES staff (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gazetted_holidays (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    holiday_id VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    holiday_date DATE NOT NULL,
    description TEXT NULL,
    is_recurring TINYINT(1) NOT NULL DEFAULT 0,
    added_by VARCHAR(255) NULL,
    added_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_holidays_holiday_id (holiday_id),
    UNIQUE KEY uq_holidays_date (holiday_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS blackout_periods (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    period_id VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    department VARCHAR(128) NOT NULL DEFAULT 'All',
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    severity VARCHAR(32) NOT NULL DEFAULT 'warning',
    reason TEXT NULL,
    minimum_staffing INT NOT NULL DEFAULT 2,
    updated_by VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_blackout_period_id (period_id),
    KEY idx_blackout_dates (start_date, end_date),
    KEY idx_blackout_dept_dates (department, start_date, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_config (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    config_key VARCHAR(128) NOT NULL,
    config_value TEXT NOT NULL,
    updated_by VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_system_config_key (config_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    action VARCHAR(128) NOT NULL,
    performed_by VARCHAR(255) NULL,
    details_json JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    KEY idx_audit_action_created (action, created_at),
    KEY idx_audit_actor_created (performed_by, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS annual_reset_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    source_year INT NOT NULL,
    target_year INT NOT NULL,
    easter_date DATE NOT NULL,
    performed_by VARCHAR(255) NOT NULL,
    processed_count INT NOT NULL DEFAULT 0,
    total_carried_forward DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    total_compensation_carried DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    total_annual_deficit DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
    carry_forward_log_json JSON NULL,
    annual_deficit_log_json JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_annual_reset_source_year (source_year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
