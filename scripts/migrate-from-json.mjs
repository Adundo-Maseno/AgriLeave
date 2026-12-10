import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

function parseArgs(argv) {
	let dir = '.';
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--dir' && argv[i + 1]) {
			dir = argv[i + 1];
			i++;
		} else if (argv[i].startsWith('--dir=')) {
			dir = argv[i].slice('--dir='.length);
		}
	}
	return { dir: path.resolve(process.cwd(), dir) };
}

async function readJsonIfExists(filePath) {
	try {
		const raw = await fs.readFile(filePath, 'utf8');
		const parsed = JSON.parse(raw);
		if (Array.isArray(parsed)) return parsed;
		if (parsed && Array.isArray(parsed.data)) return parsed.data;
		if (parsed && typeof parsed === 'object') return parsed;
		return [];
	} catch (err) {
		if (err && err.code === 'ENOENT') return null;
		throw err;
	}
}

function toDateOnly(val) {
	if (!val) return null;
	const str = String(val).trim();
	if (!str) return null;
	const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
	if (match) return match[1];
	const d = new Date(str);
	if (Number.isNaN(d.getTime())) return null;
	return d.toISOString().slice(0, 10);
}

function toDateTime(val) {
	if (!val) return null;
	const d = new Date(val);
	if (Number.isNaN(d.getTime())) return null;
	return d.toISOString().slice(0, 19).replace('T', ' ');
}

function toDec(val, fallback = 0) {
	if (val === null || val === undefined || val === '') return fallback;
	const n = Number(val);
	return Number.isFinite(n) ? Number(n.toFixed(3)) : fallback;
}

function toNullableDec(val) {
	if (val === null || val === undefined || val === '') return null;
	const n = Number(val);
	return Number.isFinite(n) ? Number(n.toFixed(3)) : null;
}

function toInt(val, fallback = null) {
	if (val === null || val === undefined || val === '') return fallback;
	const n = parseInt(String(val), 10);
	return Number.isFinite(n) ? n : fallback;
}

function toJson(val) {
	if (val === null || val === undefined) return null;
	return JSON.stringify(val);
}

function normalizeEmail(val) {
	if (!val) return null;
	const s = String(val).trim().toLowerCase();
	return s || null;
}

async function main() {
	const { dir } = parseArgs(process.argv.slice(2));
	console.log(`Importing JSON data from: ${dir}`);

	const defaultPassword =
		process.env.DEFAULT_IMPORTED_USER_PASSWORD || 'AgriLeave@2026!ChangeMe';
	const defaultPasswordHash = await bcrypt.hash(defaultPassword, 10);

	const staffRecords = (await readJsonIfExists(path.join(dir, 'staff_data.json'))) || [];
	const appRecords = (await readJsonIfExists(path.join(dir, 'leave_applications.json'))) || [];
	const holidayRecords =
		(await readJsonIfExists(path.join(dir, 'holidays.json'))) ??
		(await readJsonIfExists(path.join(dir, 'gazetted_holidays.json'))) ??
		[];
	const configRaw =
		(await readJsonIfExists(path.join(dir, 'system_config.json'))) ??
		(await readJsonIfExists(path.join(dir, 'system_settings.json')));
	const claimRecords =
		(await readJsonIfExists(path.join(dir, 'compensation_claims.json'))) || [];
	const blackoutRecords =
		(await readJsonIfExists(path.join(dir, 'blackout_periods.json'))) || [];

	const nameToEmail = new Map();
	for (const s of staffRecords) {
		if (s && s.Name && s.Email) {
			nameToEmail.set(String(s.Name).trim().toLowerCase(), normalizeEmail(s.Email));
		}
	}

	const conn = await mysql.createConnection({
		host: process.env.DB_HOST || '127.0.0.1',
		port: Number(process.env.DB_PORT || '3306'),
		database: process.env.DB_NAME || 'agrileave',
		user: process.env.DB_USER || 'root',
		password: process.env.DB_PASSWORD || ''
	});

	try {
		await conn.beginTransaction();

		let staffCount = 0;
		let awardCount = 0;

		for (const s of staffRecords) {
			const email = normalizeEmail(s?.Email);
			if (!email) continue;

			const supRaw = s.Supervisor ? String(s.Supervisor).trim() : '';
			let supervisorEmail = null;
			let supervisorName = null;
			if (supRaw.includes('@')) {
				supervisorEmail = supRaw.toLowerCase();
			} else if (supRaw) {
				supervisorName = supRaw;
				supervisorEmail = nameToEmail.get(supRaw.toLowerCase()) || null;
			}

			const accrual = s.LeaveAccrual || {};
			const deficit = accrual.annualDeficit || {};
			const bfw = s.LeaveBroughtForward || null;
			const comp = s.CompensationLeave || {};
			const sick = s.SickLeave || {};
			const acting = s.ActingSupervisor || null;
			const meta = s.Metadata || {};
			const active = meta.active !== false ? 1 : 0;
			const eligible = s.EligibleForLeave !== false && accrual.eligible !== false ? 1 : 0;

			await conn.execute(
				`INSERT INTO staff (
					email, name, role, department, supervisor_email, supervisor_name,
					working_hours_per_day, join_date, eligible_for_leave, active,
					password_hash, must_change_password,
					monthly_accrual_rate, accrued_year_to_date, used_year_to_date,
					available_balance, total_accrued_since_join, last_accrual_date, next_accrual_date,
					annual_deficit_amount, annual_deficit_initial_carried, annual_deficit_from_year,
					annual_deficit_recovery_json,
					bfw_days, bfw_original_grant, bfw_expiry_date, bfw_year_earned, bfw_year_expires,
					bfw_is_expired, bfw_note,
					comp_balance, comp_used, comp_earned_ytd, comp_last_credited,
					sick_used, sick_reset_date,
					acting_supervisor_active, acting_supervisor_email, acting_supervisor_name,
					acting_supervisor_start_date, acting_supervisor_end_date, acting_supervisor_notes,
					leave_history_json, metadata_json, deactivated_at, deactivated_by
				) VALUES (
					?, ?, ?, ?, ?, ?,
					?, ?, ?, ?,
					?, 1,
					?, ?, ?,
					?, ?, ?, ?,
					?, ?, ?,
					?,
					?, ?, ?, ?, ?,
					?, ?,
					?, ?, ?, ?,
					?, ?,
					?, ?, ?,
					?, ?, ?,
					?, ?, ?, ?
				)
				ON DUPLICATE KEY UPDATE
					name = VALUES(name),
					role = VALUES(role),
					department = VALUES(department),
					supervisor_email = VALUES(supervisor_email),
					supervisor_name = VALUES(supervisor_name),
					working_hours_per_day = VALUES(working_hours_per_day),
					join_date = VALUES(join_date),
					eligible_for_leave = VALUES(eligible_for_leave),
					active = VALUES(active),
					password_hash = COALESCE(password_hash, VALUES(password_hash)),
					monthly_accrual_rate = VALUES(monthly_accrual_rate),
					accrued_year_to_date = VALUES(accrued_year_to_date),
					used_year_to_date = VALUES(used_year_to_date),
					available_balance = VALUES(available_balance),
					total_accrued_since_join = VALUES(total_accrued_since_join),
					last_accrual_date = VALUES(last_accrual_date),
					next_accrual_date = VALUES(next_accrual_date),
					annual_deficit_amount = VALUES(annual_deficit_amount),
					annual_deficit_initial_carried = VALUES(annual_deficit_initial_carried),
					annual_deficit_from_year = VALUES(annual_deficit_from_year),
					annual_deficit_recovery_json = VALUES(annual_deficit_recovery_json),
					bfw_days = VALUES(bfw_days),
					bfw_original_grant = VALUES(bfw_original_grant),
					bfw_expiry_date = VALUES(bfw_expiry_date),
					bfw_year_earned = VALUES(bfw_year_earned),
					bfw_year_expires = VALUES(bfw_year_expires),
					bfw_is_expired = VALUES(bfw_is_expired),
					bfw_note = VALUES(bfw_note),
					comp_balance = VALUES(comp_balance),
					comp_used = VALUES(comp_used),
					comp_earned_ytd = VALUES(comp_earned_ytd),
					comp_last_credited = VALUES(comp_last_credited),
					sick_used = VALUES(sick_used),
					sick_reset_date = VALUES(sick_reset_date),
					acting_supervisor_active = VALUES(acting_supervisor_active),
					acting_supervisor_email = VALUES(acting_supervisor_email),
					acting_supervisor_name = VALUES(acting_supervisor_name),
					acting_supervisor_start_date = VALUES(acting_supervisor_start_date),
					acting_supervisor_end_date = VALUES(acting_supervisor_end_date),
					acting_supervisor_notes = VALUES(acting_supervisor_notes),
					leave_history_json = VALUES(leave_history_json),
					metadata_json = VALUES(metadata_json),
					deactivated_at = VALUES(deactivated_at),
					deactivated_by = VALUES(deactivated_by)`,
				[
					email,
					String(s.Name || email).trim(),
					String(s.Role || 'staff').trim().toLowerCase(),
					String(s.Department || 'Unassigned').trim(),
					supervisorEmail,
					supervisorName,
					toDec(s.WorkingHoursPerDay, 8),
					toDateOnly(s.JoinDate),
					eligible,
					active,
					defaultPasswordHash,
					toDec(accrual.monthlyRate, 1.75),
					toDec(accrual.accruedYearToDate, 0),
					toDec(accrual.usedYearToDate, 0),
					toDec(accrual.availableBalance, 0),
					toDec(accrual.totalAccruedSinceJoin, 0),
					toDateOnly(accrual.lastAccrualDate),
					toDateOnly(accrual.nextAccrualDate),
					toDec(deficit.amount, 0),
					toDec(deficit.initialCarried ?? deficit.amount, 0),
					toInt(deficit.fromYear),
					toJson(deficit.recoveryHistory || null),
					toDec(bfw?.daysCarriedFromPreviousYear, 0),
					toNullableDec(bfw?.originalGrant ?? bfw?.daysCarriedFromPreviousYear),
					toDateOnly(bfw?.expiryDate),
					toInt(bfw?.yearEarned),
					toInt(bfw?.yearExpires),
					bfw?.isExpired ? 1 : 0,
					bfw?.note ? String(bfw.note) : null,
					toDec(comp.balance, 0),
					toDec(comp.used, 0),
					toDec(comp.earnedYearToDate, 0),
					toDateTime(comp.lastCredited),
					toDec(sick.used, 0),
					toDateOnly(sick.resetDate),
					acting?.active ? 1 : 0,
					normalizeEmail(acting?.actingEmail || acting?.email),
					acting?.actingName || acting?.name || null,
					toDateOnly(acting?.startDate || acting?.fromDate),
					toDateOnly(acting?.endDate || acting?.toDate),
					acting?.notes || acting?.note || null,
					toJson(s.LeaveHistory || null),
					toJson(s.Metadata || null),
					toDateTime(meta.deactivatedAt),
					normalizeEmail(meta.deactivatedBy)
				]
			);
			staffCount++;
		}

		// Map email -> staff.id for foreign keys
		const [staffRows] = await conn.query('SELECT id, email FROM staff');
		const staffIdByEmail = new Map(
			staffRows.map((r) => [String(r.email).toLowerCase(), r.id])
		);

		// Upsert compensation awards embedded in staff records
		for (const s of staffRecords) {
			const email = normalizeEmail(s?.Email);
			if (!email) continue;
			const staffId = staffIdByEmail.get(email) || null;
			const awards = s?.CompensationLeave?.awards;
			if (!Array.isArray(awards)) continue;

			for (let idx = 0; idx < awards.length; idx++) {
				const a = awards[idx];
				if (!a) continue;
				const awardId = String(a.id || `AWARD-${email}-${toDateOnly(a.date) || 'NA'}-${idx}`);
				await conn.execute(
					`INSERT INTO compensation_awards (
						award_id, staff_id, email, claim_id, award_date, work_date,
						hours_worked, days, reason, location, awarded_by
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
					ON DUPLICATE KEY UPDATE
						staff_id = VALUES(staff_id),
						days = VALUES(days),
						reason = VALUES(reason),
						location = VALUES(location),
						awarded_by = VALUES(awarded_by)`,
					[
						awardId,
						staffId,
						email,
						a.id && String(a.id).startsWith('TOIL-') ? String(a.id) : null,
						toDateOnly(a.date) || new Date().toISOString().slice(0, 10),
						toDateOnly(a.workDate),
						toNullableDec(a.hoursWorked),
						toDec(a.days, 0),
						a.reason || null,
						a.location || null,
						String(a.awardedBy || 'system')
					]
				);
				awardCount++;
			}
		}

		// Upsert leave applications
		let appCount = 0;
		for (const app of appRecords) {
			if (!app || !app.ID || !app.Email) continue;
			const email = normalizeEmail(app.Email);
			const staffId = staffIdByEmail.get(email) || null;
			const meta = app.Metadata || null;

			await conn.execute(
				`INSERT INTO leave_applications (
					app_id, staff_id, email, name, department, role,
					leave_type, leave_mode, start_date, end_date, hours, duration, calendar_days,
					reason, status, approval_stage, requires_dual_approval,
					date_applied, processed_date, processed_by, comment,
					supervisor_name, supervisor_email, supervisor_approval_json, hr_approval_json,
					working_hours_per_day,
					deduct_from_annual, deduct_from_brought_forward, deduct_from_sick, deduct_from_compensation,
					original_bfw_grant, bfw_expiry_date, bfw_year_earned, bfw_year_expires,
					cancelled_date, cancelled_by, cancel_reason,
					attachment, attachment_url, attachment_file_id, attachment_file_name, attachment_name,
					handover_email, handover_name, handover_colleague_email, handover_colleague_name,
					handover_notes, handover_status, handover_tasks_json,
					vacation_responder_configured, calendar_event_id, metadata_json
				) VALUES (
					?, ?, ?, ?, ?, ?,
					?, ?, ?, ?, ?, ?, ?,
					?, ?, ?, ?,
					?, ?, ?, ?,
					?, ?, ?, ?,
					?,
					?, ?, ?, ?,
					?, ?, ?, ?,
					?, ?, ?,
					?, ?, ?, ?, ?,
					?, ?, ?, ?,
					?, ?, ?,
					?, ?, ?
				)
				ON DUPLICATE KEY UPDATE
					staff_id = VALUES(staff_id),
					status = VALUES(status),
					approval_stage = VALUES(approval_stage),
					requires_dual_approval = VALUES(requires_dual_approval),
					processed_date = VALUES(processed_date),
					processed_by = VALUES(processed_by),
					comment = VALUES(comment),
					supervisor_approval_json = VALUES(supervisor_approval_json),
					hr_approval_json = VALUES(hr_approval_json),
					deduct_from_annual = VALUES(deduct_from_annual),
					deduct_from_brought_forward = VALUES(deduct_from_brought_forward),
					deduct_from_sick = VALUES(deduct_from_sick),
					deduct_from_compensation = VALUES(deduct_from_compensation),
					cancelled_date = VALUES(cancelled_date),
					cancelled_by = VALUES(cancelled_by),
					cancel_reason = VALUES(cancel_reason),
					handover_status = VALUES(handover_status),
					handover_tasks_json = VALUES(handover_tasks_json),
					vacation_responder_configured = VALUES(vacation_responder_configured),
					calendar_event_id = VALUES(calendar_event_id),
					metadata_json = VALUES(metadata_json)`,
				[
					String(app.ID).trim(),
					staffId,
					email,
					String(app.Name || email).trim(),
					String(app.Department || 'Unassigned').trim(),
					String(app.Role || 'staff').trim().toLowerCase(),
					String(app.LeaveType || 'Annual Leave').trim(),
					String(app.LeaveMode || 'Daily').trim(),
					toDateOnly(app.StartDate) || '1970-01-01',
					toDateOnly(app.EndDate) || '1970-01-01',
					toNullableDec(app.Hours),
					toDec(app.Duration, 0),
					toDec(app.CalendarDays, 0),
					String(app.Reason || ''),
					String(app.Status || 'Pending').trim(),
					app.ApprovalStage || null,
					app.RequiresDualApproval ? 1 : 0,
					toDateOnly(app.DateApplied),
					toDateTime(app.ProcessedDate),
					normalizeEmail(app.ProcessedBy),
					app.Comment ?? null,
					app.Supervisor || null,
					normalizeEmail(app.SupervisorEmail),
					toJson(app.SupervisorApproval || null),
					toJson(app.HRApproval || null),
					toDec(app.WorkingHoursPerDay, 8),
					toDec(app.DeductFromAnnual, 0),
					toDec(app.DeductFromBroughtForward, 0),
					toDec(app.DeductFromSick, 0),
					toDec(app.DeductFromCompensation, 0),
					toNullableDec(app.OriginalBFWGrant),
					toDateOnly(app.BFWExpiryDate),
					toInt(app.BFWYearEarned),
					toInt(app.BFWYearExpires),
					toDateTime(app.CancelledDate),
					normalizeEmail(app.CancelledBy),
					app.CancelReason ?? null,
					app.Attachment || null,
					app.AttachmentUrl || null,
					app.AttachmentFileId || null,
					app.AttachmentFileName || null,
					app.AttachmentName || null,
					normalizeEmail(app.HandoverEmail),
					app.HandoverName || null,
					normalizeEmail(app.HandoverColleagueEmail),
					app.HandoverColleagueName || null,
					app.HandoverNotes || null,
					app.HandoverStatus || null,
					toJson(app.HandoverTasks || null),
					app.VacationResponderConfigured ? 1 : 0,
					meta?.calendarEventId || null,
					toJson(meta)
				]
			);
			appCount++;
		}

		// Upsert gazetted holidays
		let holidayCount = 0;
		for (const h of holidayRecords) {
			if (!h || !h.date || !h.name) continue;
			const holidayDate = toDateOnly(h.date);
			if (!holidayDate) continue;
			const holidayId = String(h.id || `HOL-${holidayDate}`);
			await conn.execute(
				`INSERT INTO gazetted_holidays (
					holiday_id, name, holiday_date, description, is_recurring, added_by, added_at
				) VALUES (?, ?, ?, ?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					name = VALUES(name),
					description = VALUES(description),
					is_recurring = VALUES(is_recurring)`,
				[
					holidayId,
					String(h.name).trim(),
					holidayDate,
					h.description || null,
					h.isRecurring ? 1 : 0,
					normalizeEmail(h.addedBy),
					toDateTime(h.addedAt) || new Date().toISOString().slice(0, 19).replace('T', ' ')
				]
			);
			holidayCount++;
		}

		// Upsert optional compensation claims
		let claimCount = 0;
		for (const c of claimRecords) {
			if (!c || !c.ID || !c.Email) continue;
			const email = normalizeEmail(c.Email);
			const staffId = staffIdByEmail.get(email) || null;
			await conn.execute(
				`INSERT INTO compensation_claims (
					claim_id, staff_id, email, name, department, date_worked, hours_worked,
					days_earned, reason, location, supervisor_email, status,
					date_submitted, processed_date, processed_by, comment
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					status = VALUES(status),
					processed_date = VALUES(processed_date),
					processed_by = VALUES(processed_by),
					comment = VALUES(comment)`,
				[
					String(c.ID).trim(),
					staffId,
					email,
					String(c.Name || email).trim(),
					String(c.Department || 'General').trim(),
					toDateOnly(c.DateWorked) || '1970-01-01',
					toDec(c.HoursWorked, 0),
					toDec(c.DaysEarned, 0),
					String(c.Reason || ''),
					c.Location || null,
					normalizeEmail(c.SupervisorEmail),
					String(c.Status || 'Pending').trim(),
					toDateTime(c.DateSubmitted) || new Date().toISOString().slice(0, 19).replace('T', ' '),
					toDateTime(c.ProcessedDate),
					normalizeEmail(c.ProcessedBy),
					c.Comment ?? null
				]
			);
			claimCount++;
		}

		// Upsert optional blackout periods
		let blackoutCount = 0;
		for (const b of blackoutRecords) {
			if (!b || !b.id || !b.startDate || !b.endDate) continue;
			await conn.execute(
				`INSERT INTO blackout_periods (
					period_id, name, department, start_date, end_date, severity, reason, minimum_staffing, updated_by
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					name = VALUES(name),
					department = VALUES(department),
					start_date = VALUES(start_date),
					end_date = VALUES(end_date),
					severity = VALUES(severity),
					reason = VALUES(reason),
					minimum_staffing = VALUES(minimum_staffing),
					updated_by = VALUES(updated_by)`,
				[
					String(b.id).trim(),
					String(b.name || 'Blackout Period').trim(),
					String(b.department || 'All').trim(),
					toDateOnly(b.startDate),
					toDateOnly(b.endDate),
					b.severity === 'strict' ? 'strict' : 'warning',
					b.reason || null,
					toInt(b.minimumStaffing, 2),
					normalizeEmail(b.updatedBy)
				]
			);
			blackoutCount++;
		}

		// Upsert optional system_config
		let configCount = 0;
		if (Array.isArray(configRaw)) {
			for (const item of configRaw) {
				if (!item || !item.key) continue;
				await conn.execute(
					`INSERT INTO system_config (config_key, config_value)
					VALUES (?, ?)
					ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
					[String(item.key), String(item.value ?? '')]
				);
				configCount++;
			}
		} else if (configRaw && typeof configRaw === 'object') {
			for (const [k, v] of Object.entries(configRaw)) {
				await conn.execute(
					`INSERT INTO system_config (config_key, config_value)
					VALUES (?, ?)
					ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
					[String(k), String(v ?? '')]
				);
				configCount++;
			}
		}

		await conn.commit();
		console.log(
			`JSON migration complete: ${staffCount} staff, ${appCount} applications, ${awardCount} awards, ${holidayCount} holidays, ${claimCount} claims, ${blackoutCount} blackout periods, ${configCount} config entries.`
		);
	} catch (err) {
		await conn.rollback();
		throw err;
	} finally {
		await conn.end();
	}
}

main().catch((err) => {
	console.error('JSON migration failed:', err);
	process.exit(1);
});
