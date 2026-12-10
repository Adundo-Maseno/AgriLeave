import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { hashPassword, normalizeRole, type SessionUser } from '$lib/server/auth';
import { withDbTransaction } from '$lib/server/db';
import {
	auditLogs,
	compensationAwards,
	leaveApplications,
	staff as staffTable
} from '$lib/server/schema';
import { formatLocalDate, type EngineResult } from '$lib/server/leave-engine';

function extractArray(input: unknown): Record<string, unknown>[] {
	if (!input) return [];
	let parsed = input;
	if (typeof parsed === 'string') {
		parsed = JSON.parse(parsed);
	}
	if (Array.isArray(parsed)) return parsed as Record<string, unknown>[];
	if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { data?: unknown }).data)) {
		return (parsed as { data: Record<string, unknown>[] }).data;
	}
	return [];
}

function toDec(val: unknown, fallback = '0.000'): string {
	const n = Number(val);
	if (!Number.isFinite(n)) return fallback;
	return n.toFixed(3);
}

function toDateStr(val: unknown): string | null {
	if (!val) return null;
	const s = formatLocalDate(String(val));
	return s || null;
}

function toDateObj(val: unknown): Date | null {
	if (!val) return null;
	const d = new Date(String(val));
	return isNaN(d.getTime()) ? null : d;
}

export interface JsonImportPayload {
	staffJson?: unknown;
	applicationsJson?: unknown;
}

export async function importLegacyJsonData(
	actor: SessionUser,
	payload: JsonImportPayload
): Promise<EngineResult<{ staffImported: number; applicationsImported: number; awardsImported: number }>> {
	if (actor.role !== 'admin') {
		return { success: false, error: 'System Administrator access required' };
	}

	let staffItems: Record<string, unknown>[] = [];
	let appItems: Record<string, unknown>[] = [];

	try {
		if (payload.staffJson) staffItems = extractArray(payload.staffJson);
		if (payload.applicationsJson) appItems = extractArray(payload.applicationsJson);
	} catch {
		return { success: false, error: 'Invalid JSON payload provided for import' };
	}

	if (staffItems.length === 0 && appItems.length === 0) {
		return {
			success: false,
			error: 'Please provide at least one valid staff_data.json or leave_applications.json file'
		};
	}

	const defaultPw = process.env.DEFAULT_IMPORTED_USER_PASSWORD || 'AgriLeave@2026!ChangeMe';
	const defaultHash = await hashPassword(defaultPw);

	return withDbTransaction(async (tx) => {
		let staffImported = 0;
		let awardsImported = 0;
		let applicationsImported = 0;

		for (const item of staffItems) {
			const email = String(item.Email || item.email || '').trim().toLowerCase();
			const name = String(item.Name || item.name || '').trim();
			if (!email || !name) continue;

			const accrual = (item.LeaveAccrual || {}) as Record<string, unknown>;
			const deficit = (accrual.annualDeficit || {}) as Record<string, unknown>;
			const bfw = (item.LeaveBroughtForward || null) as Record<string, unknown> | null;
			const comp = (item.CompensationLeave || {}) as Record<string, unknown>;
			const sick = (item.SickLeave || {}) as Record<string, unknown>;
			const acting = (item.ActingSupervisor || {}) as Record<string, unknown>;
			const meta = (item.Metadata || {}) as Record<string, unknown>;

			const active = meta.active !== undefined ? Boolean(meta.active) : true;
			const eligibleForLeave =
				item.EligibleForLeave !== undefined ? Boolean(item.EligibleForLeave) : true;

			await tx
				.insert(staffTable)
				.values({
					email,
					name,
					role: normalizeRole(String(item.Role || 'staff')),
					department: String(item.Department || 'Unassigned'),
					supervisorEmail: item.Supervisor ? String(item.Supervisor).trim() : null,
					supervisorName: item.SupervisorName ? String(item.SupervisorName).trim() : null,
					workingHoursPerDay: toDec(item.WorkingHoursPerDay, '8.000'),
					joinDate: toDateStr(item.JoinDate),
					eligibleForLeave,
					active,
					passwordHash: defaultHash,
					mustChangePassword: true,
					monthlyAccrualRate: toDec(accrual.monthlyRate, '1.750'),
					accruedYearToDate: toDec(accrual.accruedYearToDate, '0.000'),
					usedYearToDate: toDec(accrual.usedYearToDate, '0.000'),
					availableBalance: toDec(accrual.availableBalance, '0.000'),
					totalAccruedSinceJoin: toDec(accrual.totalAccruedSinceJoin, '0.000'),
					lastAccrualDate: toDateStr(accrual.lastAccrualDate),
					nextAccrualDate: toDateStr(accrual.nextAccrualDate),
					annualDeficitAmount: toDec(deficit.amount, '0.000'),
					annualDeficitInitialCarried: toDec(deficit.initialCarried ?? deficit.amount, '0.000'),
					annualDeficitFromYear: deficit.fromYear ? Number(deficit.fromYear) : null,
					annualDeficitRecoveryJson: Array.isArray(deficit.recoveryHistory)
						? deficit.recoveryHistory
						: [],
					bfwDays: toDec(bfw?.daysCarriedFromPreviousYear, '0.000'),
					bfwOriginalGrant: bfw?.originalGrant != null ? toDec(bfw.originalGrant) : null,
					bfwExpiryDate: toDateStr(bfw?.expiryDate),
					bfwYearEarned: bfw?.yearEarned ? Number(bfw.yearEarned) : null,
					bfwYearExpires: bfw?.yearExpires ? Number(bfw.yearExpires) : null,
					bfwIsExpired: Boolean(bfw?.isExpired),
					bfwNote: bfw?.note ? String(bfw.note) : null,
					compBalance: toDec(comp.balance, '0.000'),
					compUsed: toDec(comp.used, '0.000'),
					compEarnedYtd: toDec(comp.earnedYearToDate, '0.000'),
					compLastCredited: toDateObj(comp.lastCredited),
					sickUsed: toDec(sick.used, '0.000'),
					sickResetDate: toDateStr(sick.resetDate),
					actingSupervisorActive: Boolean(acting.active),
					actingSupervisorEmail: acting.actingEmail ? String(acting.actingEmail) : null,
					actingSupervisorName: acting.actingName ? String(acting.actingName) : null,
					actingSupervisorStartDate: toDateStr(acting.startDate || acting.fromDate),
					actingSupervisorEndDate: toDateStr(acting.endDate || acting.toDate),
					actingSupervisorNotes: acting.notes ? String(acting.notes) : null,
					leaveHistoryJson: (item.LeaveHistory as Record<string, unknown>) || {},
					metadataJson: meta
				})
				.onDuplicateKeyUpdate({
					set: {
						name,
						role: normalizeRole(String(item.Role || 'staff')),
						department: String(item.Department || 'Unassigned'),
						supervisorEmail: item.Supervisor ? String(item.Supervisor).trim() : null,
						supervisorName: item.SupervisorName ? String(item.SupervisorName).trim() : null,
						workingHoursPerDay: toDec(item.WorkingHoursPerDay, '8.000'),
						joinDate: toDateStr(item.JoinDate),
						eligibleForLeave,
						active,
						passwordHash: sql`COALESCE(${staffTable.passwordHash}, ${defaultHash})`,
						monthlyAccrualRate: toDec(accrual.monthlyRate, '1.750'),
						accruedYearToDate: toDec(accrual.accruedYearToDate, '0.000'),
						usedYearToDate: toDec(accrual.usedYearToDate, '0.000'),
						availableBalance: toDec(accrual.availableBalance, '0.000'),
						totalAccruedSinceJoin: toDec(accrual.totalAccruedSinceJoin, '0.000'),
						lastAccrualDate: toDateStr(accrual.lastAccrualDate),
						nextAccrualDate: toDateStr(accrual.nextAccrualDate),
						annualDeficitAmount: toDec(deficit.amount, '0.000'),
						annualDeficitInitialCarried: toDec(deficit.initialCarried ?? deficit.amount, '0.000'),
						annualDeficitFromYear: deficit.fromYear ? Number(deficit.fromYear) : null,
						annualDeficitRecoveryJson: Array.isArray(deficit.recoveryHistory)
							? deficit.recoveryHistory
							: [],
						bfwDays: toDec(bfw?.daysCarriedFromPreviousYear, '0.000'),
						bfwOriginalGrant: bfw?.originalGrant != null ? toDec(bfw.originalGrant) : null,
						bfwExpiryDate: toDateStr(bfw?.expiryDate),
						bfwYearEarned: bfw?.yearEarned ? Number(bfw.yearEarned) : null,
						bfwYearExpires: bfw?.yearExpires ? Number(bfw.yearExpires) : null,
						bfwIsExpired: Boolean(bfw?.isExpired),
						bfwNote: bfw?.note ? String(bfw.note) : null,
						compBalance: toDec(comp.balance, '0.000'),
						compUsed: toDec(comp.used, '0.000'),
						compEarnedYtd: toDec(comp.earnedYearToDate, '0.000'),
						compLastCredited: toDateObj(comp.lastCredited),
						sickUsed: toDec(sick.used, '0.000'),
						sickResetDate: toDateStr(sick.resetDate),
						leaveHistoryJson: (item.LeaveHistory as Record<string, unknown>) || {},
						metadataJson: meta
					}
				});

			staffImported++;

			if (Array.isArray(comp.awards)) {
				const staffRow = await tx
					.select({ id: staffTable.id })
					.from(staffTable)
					.where(sql`LOWER(${staffTable.email}) = ${email}`)
					.limit(1);
				const staffId = staffRow[0]?.id ?? null;

				for (let idx = 0; idx < comp.awards.length; idx++) {
					const aw = comp.awards[idx] as Record<string, unknown>;
					const awardId = String(
						aw.id || `IMP-${email.split('@')[0]}-${idx}-${toDateStr(aw.date) || '0'}`
					).slice(0, 64);
					await tx
						.insert(compensationAwards)
						.values({
							awardId,
							staffId,
							email,
							awardDate: toDateStr(aw.date) || formatLocalDate(new Date()),
							workDate: toDateStr(aw.workDate),
							hoursWorked: aw.hoursWorked != null ? toDec(aw.hoursWorked) : null,
							days: toDec(aw.days, '0.000'),
							reason: aw.reason ? String(aw.reason) : null,
							location: aw.location ? String(aw.location) : null,
							awardedBy: String(aw.awardedBy || actor.email)
						})
						.onDuplicateKeyUpdate({
							set: { days: toDec(aw.days, '0.000'), reason: aw.reason ? String(aw.reason) : null }
						});
					awardsImported++;
				}
			}
		}

		// Build email -> staffId lookup map for applications
		const allStaff = await tx
			.select({ id: staffTable.id, email: staffTable.email })
			.from(staffTable);
		const staffIdByEmail = new Map<string, number>();
		for (const s of allStaff) {
			staffIdByEmail.set(s.email.toLowerCase(), s.id);
		}

		for (const app of appItems) {
			const appId = String(app.ID || app.id || '').trim();
			const email = String(app.Email || app.email || '').trim().toLowerCase();
			if (!appId || !email) continue;

			const startDate = toDateStr(app.StartDate || app.HourlyDate) || formatLocalDate(new Date());
			const endDate = toDateStr(app.EndDate || app.HourlyDate || app.StartDate) || startDate;
			const staffId = staffIdByEmail.get(email) ?? null;

			const handoverEmail = String(
				app.HandoverEmail || app.HandoverColleagueEmail || ''
			).trim();
			const handoverName = String(
				app.HandoverName || app.HandoverColleagueName || ''
			).trim();

			await tx
				.insert(leaveApplications)
				.values({
					appId,
					staffId,
					email,
					name: String(app.Name || email),
					department: String(app.Department || 'Unassigned'),
					role: normalizeRole(String(app.Role || 'staff')),
					leaveType: String(app.LeaveType || 'Annual Leave'),
					leaveMode: String(app.LeaveMode || 'Daily'),
					startDate,
					endDate,
					hours: app.Hours != null ? toDec(app.Hours) : null,
					duration: toDec(app.Duration, '0.000'),
					calendarDays: toDec(app.CalendarDays, '0.000'),
					reason: String(app.Reason || ''),
					status: String(app.Status || 'Pending'),
					approvalStage: app.ApprovalStage ? String(app.ApprovalStage) : null,
					requiresDualApproval: Boolean(app.RequiresDualApproval),
					dateApplied: toDateStr(app.DateApplied),
					processedDate: toDateObj(app.ProcessedDate),
					processedBy: app.ProcessedBy ? String(app.ProcessedBy) : null,
					comment: app.Comment ? String(app.Comment) : null,
					supervisorName: app.Supervisor ? String(app.Supervisor) : null,
					supervisorEmail: app.SupervisorEmail ? String(app.SupervisorEmail) : null,
					supervisorApprovalJson: (app.SupervisorApproval as Record<string, unknown>) || null,
					hrApprovalJson: (app.HRApproval as Record<string, unknown>) || null,
					workingHoursPerDay: toDec(app.WorkingHoursPerDay, '8.000'),
					deductFromAnnual: toDec(app.DeductFromAnnual, '0.000'),
					deductFromBroughtForward: toDec(app.DeductFromBroughtForward, '0.000'),
					deductFromSick: toDec(app.DeductFromSick, '0.000'),
					deductFromCompensation: toDec(app.DeductFromCompensation, '0.000'),
					originalBfwGrant: app.OriginalBFWGrant != null ? toDec(app.OriginalBFWGrant) : null,
					bfwExpiryDate: toDateStr(app.BFWExpiryDate),
					bfwYearEarned: app.BFWYearEarned ? Number(app.BFWYearEarned) : null,
					bfwYearExpires: app.BFWYearExpires ? Number(app.BFWYearExpires) : null,
					attachment: app.Attachment ? String(app.Attachment) : null,
					attachmentUrl: app.AttachmentUrl ? String(app.AttachmentUrl) : null,
					attachmentFileId: app.AttachmentFileId ? String(app.AttachmentFileId) : null,
					attachmentFileName: app.AttachmentFileName ? String(app.AttachmentFileName) : null,
					attachmentName: app.AttachmentName ? String(app.AttachmentName) : null,
					handoverEmail: handoverEmail || null,
					handoverName: handoverName || null,
					handoverColleagueEmail: handoverEmail || null,
					handoverColleagueName: handoverName || null,
					handoverNotes: app.HandoverNotes ? String(app.HandoverNotes) : null,
					handoverStatus: app.HandoverStatus ? String(app.HandoverStatus) : 'None',
					handoverTasksJson: Array.isArray(app.HandoverTasks) ? app.HandoverTasks : [],
					vacationResponderConfigured: Boolean(app.VacationResponderConfigured),
					calendarEventId:
						((app.Metadata as Record<string, unknown> | undefined)?.calendarEventId as string) ||
						null,
					metadataJson: (app.Metadata as Record<string, unknown>) || {}
				})
				.onDuplicateKeyUpdate({
					set: {
						staffId,
						status: String(app.Status || 'Pending'),
						approvalStage: app.ApprovalStage ? String(app.ApprovalStage) : null,
						processedDate: toDateObj(app.ProcessedDate),
						processedBy: app.ProcessedBy ? String(app.ProcessedBy) : null,
						comment: app.Comment ? String(app.Comment) : null,
						supervisorApprovalJson: (app.SupervisorApproval as Record<string, unknown>) || null,
						hrApprovalJson: (app.HRApproval as Record<string, unknown>) || null,
						deductFromAnnual: toDec(app.DeductFromAnnual, '0.000'),
						deductFromBroughtForward: toDec(app.DeductFromBroughtForward, '0.000'),
						deductFromSick: toDec(app.DeductFromSick, '0.000'),
						deductFromCompensation: toDec(app.DeductFromCompensation, '0.000'),
						handoverStatus: app.HandoverStatus ? String(app.HandoverStatus) : 'None',
						handoverTasksJson: Array.isArray(app.HandoverTasks) ? app.HandoverTasks : [],
						metadataJson: (app.Metadata as Record<string, unknown>) || {}
					}
				});

			applicationsImported++;
		}

		await tx.insert(auditLogs).values({
			action: 'IMPORT_JSON_DATA',
			performedBy: actor.email,
			detailsJson: {
				importId: crypto.randomBytes(4).toString('hex'),
				staffImported,
				applicationsImported,
				awardsImported
			}
		});

		return {
			success: true,
			data: { staffImported, applicationsImported, awardsImported },
			message: `Imported ${staffImported} staff record(s) and ${applicationsImported} leave application(s).`
		};
	});
}
