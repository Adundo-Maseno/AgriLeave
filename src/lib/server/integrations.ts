import nodemailer, { type Transporter } from 'nodemailer';
import { google } from 'googleapis';

export interface LeaveNotificationApplication {
	id: string;
	email: string;
	name: string;
	department?: string | null;
	leaveType: string;
	leaveMode?: string | null;
	startDate: string;
	endDate: string;
	hours?: number | null;
	duration: number;
	reason?: string | null;
	supervisorEmail?: string | null;
	supervisorName?: string | null;
	handoverEmail?: string | null;
	handoverName?: string | null;
	handoverNotes?: string | null;
	handoverStatus?: string | null;
	comment?: string | null;
	processedBy?: string | null;
	calendarEventId?: string | null;
}

const ORG_NAME = 'Agri Experience';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'info@agri-experience.com';

function formatDateDisplay(dateStr: string): string {
	if (!dateStr) return '';
	const parts = dateStr.split('T')[0].split('-');
	if (parts.length !== 3) return dateStr;
	const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
	if (isNaN(d.getTime())) return dateStr;
	return d.toLocaleDateString('en-GB', {
		day: '2-digit',
		month: 'short',
		year: 'numeric'
	});
}

function escapeHtml(input: unknown): string {
	const s = input == null ? '' : String(input);
	return s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function getTransporter(): Transporter | null {
	const host = process.env.SMTP_HOST?.trim();
	const user = process.env.SMTP_USER?.trim();
	const pass = process.env.SMTP_PASS?.trim();
	if (!host || !user || !pass) {
		return null;
	}
	const port = Number(process.env.SMTP_PORT || 465);
	const secure =
		process.env.SMTP_SECURE !== undefined
			? process.env.SMTP_SECURE.toLowerCase() === 'true'
			: port === 465;

	return nodemailer.createTransport({
		host,
		port,
		secure,
		auth: { user, pass }
	});
}

function wrapEmailLayout(title: string, accentHex: string, bodyHtml: string): string {
	return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:${accentHex};padding:20px 24px;color:#ffffff;">
              <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">${ORG_NAME} Leave System</div>
              <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">${escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;font-size:14px;line-height:1.6;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#f1f5f9;padding:14px 24px;font-size:12px;color:#64748b;text-align:center;">
              AgriLeave &bull; Automated Notification &bull; Please do not reply directly to this system email.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();
}

export async function sendEmail(to: string | string[], subject: string, html: string): Promise<boolean> {
	const recipients = (Array.isArray(to) ? to : [to]).map((r) => r.trim()).filter(Boolean);
	if (recipients.length === 0) return false;

	const transporter = getTransporter();
	if (!transporter) {
		console.info(`[integrations:smtp-noop] Would send email to=${recipients.join(', ')} subject="${subject}"`);
		return false;
	}

	const from = process.env.SMTP_FROM?.trim() || `"AgriLeave System" <${process.env.SMTP_USER}>`;
	try {
		await transporter.sendMail({
			from,
			to: recipients.join(', '),
			subject,
			html
		});
		return true;
	} catch (err) {
		console.warn('[integrations:smtp-error]', err instanceof Error ? err.message : String(err));
		return false;
	}
}

function detailsTable(app: LeaveNotificationApplication): string {
	const durationLabel =
		app.leaveMode === 'Hourly' && app.hours
			? `${app.hours} hour(s) (${app.duration.toFixed(3)} day)`
			: `${app.duration} business day(s)`;

	return `
<table width="100%" cellpadding="8" cellspacing="0" style="border-collapse:collapse;margin:16px 0;background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0;font-size:13px;">
  <tr><td style="font-weight:600;color:#475569;width:160px;">Application ID</td><td>${escapeHtml(app.id)}</td></tr>
  <tr><td style="font-weight:600;color:#475569;">Staff Member</td><td>${escapeHtml(app.name)} (${escapeHtml(app.email)})</td></tr>
  <tr><td style="font-weight:600;color:#475569;">Department</td><td>${escapeHtml(app.department || 'General')}</td></tr>
  <tr><td style="font-weight:600;color:#475569;">Leave Type</td><td>${escapeHtml(app.leaveType)}</td></tr>
  <tr><td style="font-weight:600;color:#475569;">Dates</td><td>${escapeHtml(formatDateDisplay(app.startDate))} &ndash; ${escapeHtml(formatDateDisplay(app.endDate))}</td></tr>
  <tr><td style="font-weight:600;color:#475569;">Duration</td><td>${escapeHtml(durationLabel)}</td></tr>
  ${app.handoverName || app.handoverEmail ? `<tr><td style="font-weight:600;color:#475569;">Reliever / Handover</td><td>${escapeHtml(app.handoverName || app.handoverEmail)}</td></tr>` : ''}
  ${app.reason ? `<tr><td style="font-weight:600;color:#475569;">Reason</td><td>${escapeHtml(app.reason)}</td></tr>` : ''}
</table>`;
}

export async function notifyApplicationSubmitted(app: LeaveNotificationApplication): Promise<boolean> {
	if (!app.supervisorEmail) return false;
	const html = wrapEmailLayout(
		'New Leave Application Pending Review',
		'#059669',
		`<p>Hello ${escapeHtml(app.supervisorName || 'Supervisor')},</p>
		 <p><strong>${escapeHtml(app.name)}</strong> has submitted a leave application for your review:</p>
		 ${detailsTable(app)}
		 <p>Please log in to AgriLeave to approve or decline this request.</p>`
	);
	return sendEmail(app.supervisorEmail, `[AgriLeave] Leave Request: ${app.name} (${app.leaveType})`, html);
}

export async function notifyApplicationApproved(app: LeaveNotificationApplication): Promise<boolean> {
	const html = wrapEmailLayout(
		'Leave Application Approved',
		'#059669',
		`<p>Hello ${escapeHtml(app.name)},</p>
		 <p>Your leave application has been <strong>approved</strong>${app.processedBy ? ` by ${escapeHtml(app.processedBy)}` : ''}.</p>
		 ${detailsTable(app)}
		 ${app.comment ? `<p><strong>Approver Comment:</strong> ${escapeHtml(app.comment)}</p>` : ''}
		 <p>Enjoy your time off!</p>`
	);
	return sendEmail(app.email, `[AgriLeave] Approved: ${app.leaveType} (${formatDateDisplay(app.startDate)})`, html);
}

export async function notifyApplicationDeclined(app: LeaveNotificationApplication): Promise<boolean> {
	const html = wrapEmailLayout(
		'Leave Application Declined',
		'#dc2626',
		`<p>Hello ${escapeHtml(app.name)},</p>
		 <p>Your leave application has been <strong>declined</strong>${app.processedBy ? ` by ${escapeHtml(app.processedBy)}` : ''}.</p>
		 ${detailsTable(app)}
		 ${app.comment ? `<p><strong>Reason / Comment:</strong> ${escapeHtml(app.comment)}</p>` : ''}
		 <p>Please contact your supervisor or HR if you have any questions.</p>`
	);
	return sendEmail(app.email, `[AgriLeave] Declined: ${app.leaveType} (${formatDateDisplay(app.startDate)})`, html);
}

export async function notifyHREndorsementRequired(
	app: LeaveNotificationApplication,
	hrEmails: string[]
): Promise<boolean> {
	const targets = hrEmails.length > 0 ? hrEmails : [ADMIN_EMAIL];
	const html = wrapEmailLayout(
		'HR Endorsement Required (Tier-2 Approval)',
		'#0284c7',
		`<p>Hello HR Team,</p>
		 <p>A leave application requiring dual-tier approval has been endorsed by the supervisor and now awaits HR final sign-off:</p>
		 ${detailsTable(app)}
		 <p>Please log in to AgriLeave HR Dashboard to complete the final decision.</p>`
	);
	return sendEmail(targets, `[AgriLeave] HR Sign-off Needed: ${app.name} (${app.leaveType})`, html);
}

export async function notifyHRDecision(
	app: LeaveNotificationApplication,
	decisionStatus: string,
	hrEmails: string[]
): Promise<boolean> {
	const targets = hrEmails.length > 0 ? hrEmails : [ADMIN_EMAIL];
	const isApproved = decisionStatus === 'Approved';
	const html = wrapEmailLayout(
		`Leave Application ${decisionStatus}`,
		isApproved ? '#059669' : '#64748b',
		`<p>HR Notification,</p>
		 <p>The following leave application has been marked <strong>${escapeHtml(decisionStatus)}</strong> by ${escapeHtml(app.processedBy || 'System')}:</p>
		 ${detailsTable(app)}
		 ${app.comment ? `<p><strong>Comment:</strong> ${escapeHtml(app.comment)}</p>` : ''}`
	);
	return sendEmail(targets, `[AgriLeave] ${decisionStatus}: ${app.name} (${app.leaveType})`, html);
}

export async function notifyHandoverNominated(app: LeaveNotificationApplication): Promise<boolean> {
	if (!app.handoverEmail) return false;
	const html = wrapEmailLayout(
		'Handover Coverage Request',
		'#0d9488',
		`<p>Hello ${escapeHtml(app.handoverName || 'Colleague')},</p>
		 <p><strong>${escapeHtml(app.name)}</strong> has nominated you as their handover/reliever colleague for an upcoming leave request:</p>
		 ${detailsTable(app)}
		 ${app.handoverNotes ? `<p><strong>Handover Notes:</strong> ${escapeHtml(app.handoverNotes)}</p>` : ''}
		 <p>Please log in to AgriLeave to review and accept or decline this handover request.</p>`
	);
	return sendEmail(app.handoverEmail, `[AgriLeave] Handover Request from ${app.name}`, html);
}

export async function notifyHandoverResponded(
	app: LeaveNotificationApplication,
	accepted: boolean,
	comment?: string
): Promise<boolean> {
	const statusWord = accepted ? 'Accepted' : 'Declined';
	const html = wrapEmailLayout(
		`Handover Request ${statusWord}`,
		accepted ? '#059669' : '#d97706',
		`<p>Hello ${escapeHtml(app.name)},</p>
		 <p><strong>${escapeHtml(app.handoverName || app.handoverEmail || 'Your colleague')}</strong> has <strong>${statusWord.toLowerCase()}</strong> your handover coverage request for ${escapeHtml(app.id)}.</p>
		 ${comment ? `<p><strong>Comment:</strong> ${escapeHtml(comment)}</p>` : ''}`
	);
	return sendEmail(app.email, `[AgriLeave] Handover ${statusWord}: ${app.id}`, html);
}

// =============================================
// GOOGLE WORKSPACE (CALENDAR & GMAIL)
// =============================================

function getGoogleJwtAuth(scopes: string[], subject?: string) {
	const clientEmail = process.env.GOOGLE_CLIENT_EMAIL?.trim();
	const rawKey = process.env.GOOGLE_PRIVATE_KEY;
	if (!clientEmail || !rawKey) return null;

	const privateKey = rawKey.replace(/\\n/g, '\n').trim();
	return new google.auth.JWT({
		email: clientEmail,
		key: privateKey,
		scopes,
		subject
	});
}

function getStaffInitials(name: string): string {
	const parts = (name || '').trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return 'Staff';
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return parts.map((p) => p[0]).join('').toUpperCase();
}

export async function syncLeaveToCalendar(app: LeaveNotificationApplication): Promise<string | null> {
	const auth = getGoogleJwtAuth(['https://www.googleapis.com/auth/calendar']);
	if (!auth) {
		console.info('[integrations:calendar-noop] Google service account not configured; skipping calendar sync.');
		return null;
	}

	const calendarId = process.env.GOOGLE_CALENDAR_ID?.trim() || 'primary';
	const startStr = app.startDate.split('T')[0];
	const endParts = app.endDate.split('T')[0].split('-');
	if (endParts.length !== 3) return null;

	const endExclusive = new Date(
		Date.UTC(Number(endParts[0]), Number(endParts[1]) - 1, Number(endParts[2]) + 1)
	);
	const endExclusiveStr = endExclusive.toISOString().split('T')[0];

	const initials = getStaffInitials(app.name);
	const summary = `${initials} on leave`;
	const description = [
		`Staff: ${app.name}`,
		`Leave Type: ${app.leaveType}`,
		app.handoverName ? `Reliever / Handover: ${app.handoverName}` : ''
	]
		.filter(Boolean)
		.join('\n');

	try {
		const calendar = google.calendar({ version: 'v3', auth });
		const res = await calendar.events.insert({
			calendarId,
			requestBody: {
				summary,
				location: app.department ? `${ORG_NAME} - ${app.department}` : ORG_NAME,
				description,
				start: { date: startStr },
				end: { date: endExclusiveStr }
			}
		});
		return res.data.id || null;
	} catch (err) {
		console.warn('[integrations:calendar-error]', err instanceof Error ? err.message : String(err));
		return null;
	}
}

export async function removeLeaveFromCalendar(eventId?: string | null): Promise<boolean> {
	if (!eventId) return false;
	const auth = getGoogleJwtAuth(['https://www.googleapis.com/auth/calendar']);
	if (!auth) return false;

	const calendarId = process.env.GOOGLE_CALENDAR_ID?.trim() || 'primary';
	try {
		const calendar = google.calendar({ version: 'v3', auth });
		await calendar.events.delete({ calendarId, eventId });
		return true;
	} catch (err) {
		console.warn('[integrations:calendar-delete-error]', err instanceof Error ? err.message : String(err));
		return false;
	}
}

export async function configureVacationResponder(
	app: LeaveNotificationApplication
): Promise<{ success: boolean; reason?: string }> {
	const auth = getGoogleJwtAuth(['https://www.googleapis.com/auth/gmail.settings.basic'], app.email);
	if (!auth) {
		return { success: false, reason: 'Google service account not configured' };
	}

	const startMs = Date.parse(`${app.startDate.split('T')[0]}T00:00:00Z`);
	const endMs = Date.parse(`${app.endDate.split('T')[0]}T23:59:59Z`);
	if (isNaN(startMs) || isNaN(endMs)) {
		return { success: false, reason: 'Invalid leave dates' };
	}

	const formattedStart = formatDateDisplay(app.startDate);
	const formattedEnd = formatDateDisplay(app.endDate);
	const handoverName = app.handoverName || app.handoverEmail || 'our team';
	const handoverEmail = app.handoverEmail || ADMIN_EMAIL;

	const responseSubject = `Out of Office: ${app.name} (${formattedStart} - ${formattedEnd})`;
	const responseBodyHtml = `
<div style="font-family: Arial, sans-serif; font-size: 14px; color: #1f2937; line-height: 1.6;">
  <p>Hello,</p>
  <p>Thank you for reaching out. I am currently away on approved leave from <strong>${escapeHtml(formattedStart)}</strong> to <strong>${escapeHtml(formattedEnd)}</strong> and will have limited access to email.</p>
  <p>For urgent matters or immediate assistance during my absence, please contact my designated coverage colleague: <strong>${escapeHtml(handoverName)}</strong> at <a href="mailto:${escapeHtml(handoverEmail)}">${escapeHtml(handoverEmail)}</a>.</p>
  <p>I will attend to your email upon my return.</p>
  <p>Best regards,<br><strong>${escapeHtml(app.name)}</strong><br>${ORG_NAME}</p>
</div>`.trim();

	try {
		const gmail = google.gmail({ version: 'v1', auth });
		await gmail.users.settings.updateVacation({
			userId: 'me',
			requestBody: {
				enableAutoReply: true,
				responseSubject,
				responseBodyHtml,
				restrictToContacts: false,
				restrictToDomain: false,
				startTime: String(startMs),
				endTime: String(endMs)
			}
		});
		return { success: true };
	} catch (err) {
		console.warn('[integrations:gmail-vacation-error]', err instanceof Error ? err.message : String(err));
		return { success: false, reason: err instanceof Error ? err.message : String(err) };
	}
}

export async function disableVacationResponder(userEmail: string): Promise<boolean> {
	const auth = getGoogleJwtAuth(['https://www.googleapis.com/auth/gmail.settings.basic'], userEmail);
	if (!auth) return false;
	try {
		const gmail = google.gmail({ version: 'v1', auth });
		await gmail.users.settings.updateVacation({
			userId: 'me',
			requestBody: { enableAutoReply: false }
		});
		return true;
	} catch (err) {
		console.warn('[integrations:gmail-disable-error]', err instanceof Error ? err.message : String(err));
		return false;
	}
}
