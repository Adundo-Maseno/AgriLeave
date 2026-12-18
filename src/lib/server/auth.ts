import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { Cookies } from '@sveltejs/kit';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { db, pool } from '$lib/server/db';
import { auditLogs, sessions, staff } from '$lib/server/schema';

export const SESSION_COOKIE_NAME = 'agrileave_session';
const SESSION_TTL_DAYS = 7;
// Valid cost-10 bcrypt hash used to equalize timing when a login email is unknown/inactive
const DUMMY_PASSWORD_HASH = '$2a$10$D8ithyhPU6m/AcoPqqTYcOYF/dI6E9.epMlg60Jm4GPual8Z.NQUa';

export type UserRole = 'admin' | 'hr' | 'supervisor' | 'staff';

export function getSuperAdminEmail(): string {
	return (process.env.SUPER_ADMIN_EMAIL || 'admin@agri-experience.com').trim().toLowerCase();
}

export function isSuperAdminEmail(email?: string | null): boolean {
	if (!email) return false;
	return email.trim().toLowerCase() === getSuperAdminEmail();
}

export interface SessionUser {
	id: number;
	email: string;
	name: string;
	role: UserRole;
	department: string;
	supervisorEmail: string | null;
	supervisorName: string | null;
	workingHoursPerDay: number;
	eligibleForLeave: boolean;
	isSuperAdmin?: boolean;
	active: boolean;
	mustChangePassword: boolean;
}

export async function hashPassword(pw: string): Promise<string> {
	return bcrypt.hash(pw, 10);
}

export async function verifyPassword(pw: string, hash: string): Promise<boolean> {
	if (!pw || !hash) return false;
	return bcrypt.compare(pw, hash);
}

export async function createSession(staffId: number): Promise<string> {
	const sessionToken = crypto.randomBytes(32).toString('hex');
	const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
	await db.insert(sessions).values({
		sessionToken,
		staffId,
		expiresAt
	});
	return sessionToken;
}

export function setSessionCookie(cookies: Cookies, sessionId: string): void {
	cookies.set(SESSION_COOKIE_NAME, sessionId, {
		httpOnly: true,
		sameSite: 'lax',
		path: '/',
		secure: process.env.NODE_ENV === 'production',
		maxAge: 60 * 60 * 24 * SESSION_TTL_DAYS
	});
}

export function clearSessionCookie(cookies: Cookies): void {
	cookies.delete(SESSION_COOKIE_NAME, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: process.env.NODE_ENV === 'production'
	});
}

export async function getSessionUser(cookies: Cookies): Promise<SessionUser | null> {
	const token = cookies.get(SESSION_COOKIE_NAME);
	if (!token) return null;

	const rows = await db
		.select({
			id: staff.id,
			email: staff.email,
			name: staff.name,
			role: staff.role,
			department: staff.department,
			supervisorEmail: staff.supervisorEmail,
			supervisorName: staff.supervisorName,
			workingHoursPerDay: staff.workingHoursPerDay,
			eligibleForLeave: staff.eligibleForLeave,
			active: staff.active,
			mustChangePassword: staff.mustChangePassword
		})
		.from(sessions)
		.innerJoin(staff, eq(staff.id, sessions.staffId))
		.where(and(eq(sessions.sessionToken, token), gt(sessions.expiresAt, new Date()), eq(staff.active, true)))
		.limit(1);

	const row = rows[0];
	if (!row) return null;

	// Update last_seen_at non-fatally
	db.update(sessions)
		.set({ lastSeenAt: new Date() })
		.where(eq(sessions.sessionToken, token))
		.catch(() => {});

	const isSuper = isSuperAdminEmail(row.email);
	return {
		id: Number(row.id),
		email: row.email,
		name: row.name,
		role: normalizeRole(row.role),
		department: row.department,
		supervisorEmail: row.supervisorEmail,
		supervisorName: row.supervisorName,
		workingHoursPerDay: Number(row.workingHoursPerDay || 8),
		eligibleForLeave: isSuper ? false : Boolean(row.eligibleForLeave),
		isSuperAdmin: isSuper,
		active: Boolean(row.active),
		mustChangePassword: Boolean(row.mustChangePassword)
	};
}

export async function deleteSession(cookies: Cookies): Promise<void> {
	const token = cookies.get(SESSION_COOKIE_NAME);
	if (token) {
		await db.delete(sessions).where(eq(sessions.sessionToken, token));
	}
	clearSessionCookie(cookies);
}

export async function pruneExpiredSessions(): Promise<number> {
	const res = await db.delete(sessions).where(lte(sessions.expiresAt, new Date()));
	const header = Array.isArray(res) ? res[0] : res;
	return Number((header as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
}

export function normalizeRole(role?: string | null): UserRole {
	const r = (role || 'staff').toLowerCase().trim();
	if (r === 'admin' || r.includes('admin')) return 'admin';
	if (r === 'hr' || r.includes('human resource') || r.startsWith('hr ')) return 'hr';
	if (r === 'supervisor' || r.includes('supervisor') || r.includes('manager')) return 'supervisor';
	return 'staff';
}

export function isAdminOrHR(user: SessionUser | null | undefined): boolean {
	if (!user) return false;
	return user.role === 'admin' || user.role === 'hr';
}

export function isSupervisorOrAbove(user: SessionUser | null | undefined): boolean {
	if (!user) return false;
	return user.role === 'admin' || user.role === 'hr' || user.role === 'supervisor';
}

export async function authenticateUser(
	email: string,
	password: string
): Promise<{ success: true; user: SessionUser } | { success: false; error: string }> {
	await ensureSuperAdminSeeded();
	const normalizedEmail = (email || '').trim().toLowerCase();
	if (!normalizedEmail || !password) {
		return { success: false, error: 'Email and password are required' };
	}

	const rows = await db
		.select({
			id: staff.id,
			email: staff.email,
			name: staff.name,
			role: staff.role,
			department: staff.department,
			supervisorEmail: staff.supervisorEmail,
			supervisorName: staff.supervisorName,
			workingHoursPerDay: staff.workingHoursPerDay,
			eligibleForLeave: staff.eligibleForLeave,
			active: staff.active,
			passwordHash: staff.passwordHash,
			mustChangePassword: staff.mustChangePassword
		})
		.from(staff)
		.where(sql`LOWER(${staff.email}) = ${normalizedEmail}`)
		.limit(1);

	const row = rows[0];
	if (!row || !row.active || !row.passwordHash) {
		// Perform a dummy bcrypt comparison to prevent email-enumeration timing attacks
		await verifyPassword(password, DUMMY_PASSWORD_HASH);
		return { success: false, error: 'Invalid email or password' };
	}

	const valid = await verifyPassword(password, row.passwordHash);
	if (!valid) {
		return { success: false, error: 'Invalid email or password' };
	}

	return {
		success: true,
		user: {
			id: Number(row.id),
			email: row.email,
			name: row.name,
			role: normalizeRole(row.role),
			department: row.department,
			supervisorEmail: row.supervisorEmail,
			supervisorName: row.supervisorName,
			workingHoursPerDay: Number(row.workingHoursPerDay || 8),
			eligibleForLeave: Boolean(row.eligibleForLeave),
			active: Boolean(row.active),
			mustChangePassword: Boolean(row.mustChangePassword)
		}
	};
}

export async function changeUserPassword(
	staffId: number,
	currentPassword: string,
	newPassword: string
): Promise<{ success: boolean; error?: string }> {
	if (!newPassword || newPassword.length < 8) {
		return { success: false, error: 'New password must be at least 8 characters long' };
	}
	if (newPassword.length > 72 || Buffer.byteLength(newPassword, 'utf8') > 72) {
		return { success: false, error: 'New password must be 72 characters or fewer' };
	}

	const rows = await db
		.select({
			id: staff.id,
			email: staff.email,
			passwordHash: staff.passwordHash,
			mustChangePassword: staff.mustChangePassword
		})
		.from(staff)
		.where(and(eq(staff.id, staffId), eq(staff.active, true)))
		.limit(1);

	const row = rows[0];
	if (!row) {
		return { success: false, error: 'Staff account not found' };
	}

	if (row.passwordHash) {
		const valid = await verifyPassword(currentPassword, row.passwordHash);
		if (!valid) {
			return { success: false, error: 'Current password is incorrect' };
		}
	}

	const newHash = await hashPassword(newPassword);
	await db
		.update(staff)
		.set({ passwordHash: newHash, mustChangePassword: false })
		.where(eq(staff.id, staffId));
	await db.delete(sessions).where(eq(sessions.staffId, staffId));
	await db.insert(auditLogs).values({
		action: 'CHANGE_PASSWORD',
		performedBy: row.email,
		detailsJson: {
			staffId: Number(row.id),
			email: row.email,
			wasForcedChange: Boolean(row.mustChangePassword)
		}
	});

	return { success: true };
}

let _adminSeedChecked = false;

async function ensureSchemaTablesExist(): Promise<void> {
	const migrationPath = path.resolve(process.cwd(), 'migrations', '001_init_schema.sql');
	if (!fs.existsSync(migrationPath)) return;
	const sqlText = fs.readFileSync(migrationPath, 'utf8');
	const statements = sqlText
		.split(/;\s*(?:\r?\n|$)/)
		.map((s) => s.replace(/^(?:\s*--[^\r\n]*(?:\r?\n|$))+/g, '').trim())
		.filter((s) => s.length > 0);
	for (const stmt of statements) {
		await pool.query(stmt);
	}
}

export async function ensureSuperAdminSeeded(): Promise<void> {
	if (_adminSeedChecked) return;
	try {
		const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
		const password = process.env.SUPER_ADMIN_PASSWORD?.trim();

		if (email && password) {
			let targetRows: { id: number; role: string }[];
			try {
				targetRows = await db
					.select({ id: staff.id, role: staff.role })
					.from(staff)
					.where(sql`LOWER(${staff.email}) = ${email}`)
					.limit(1);
			} catch (err) {
				const e = err as { code?: string; errno?: number };
				if (e?.code === 'ER_NO_SUCH_TABLE' || e?.errno === 1146) {
					await ensureSchemaTablesExist();
					targetRows = await db
						.select({ id: staff.id, role: staff.role })
						.from(staff)
						.where(sql`LOWER(${staff.email}) = ${email}`)
						.limit(1);
				} else {
					throw err;
				}
			}

			if (targetRows.length > 0) {
				if (normalizeRole(targetRows[0].role) !== 'admin') {
					await db
						.update(staff)
						.set({ role: 'admin', active: true })
						.where(eq(staff.id, targetRows[0].id));
				}
				_adminSeedChecked = true;
				return;
			}

			const name = process.env.SUPER_ADMIN_NAME?.trim() || 'System Super Admin';
			const passwordHash = await hashPassword(password);
			const now = new Date();
			const currentMonth = now.getMonth() + 1;
			const currentYear = now.getFullYear();

			await db
				.insert(staff)
				.values({
					email,
					name,
					role: 'admin',
					department: 'Administration',
					workingHoursPerDay: '8.000',
					eligibleForLeave: true,
					active: true,
					passwordHash,
					mustChangePassword: true,
					monthlyAccrualRate: '1.750',
					nextAccrualDate: `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`,
					sickResetDate: `${currentYear + 1}-01-01`
				})
				.onDuplicateKeyUpdate({
					set: {
						role: 'admin',
						active: true,
						passwordHash: sql`COALESCE(${staff.passwordHash}, ${passwordHash})`
					}
				});

			_adminSeedChecked = true;
			return;
		}

		// Fallback if SUPER_ADMIN_EMAIL / PASSWORD are not configured
		const existingAdmin = await db
			.select({ id: staff.id })
			.from(staff)
			.where(and(eq(staff.role, 'admin'), eq(staff.active, true)))
			.limit(1);
		if (existingAdmin.length > 0) {
			_adminSeedChecked = true;
		}
	} catch (err) {
		console.error('[auth] ensureSuperAdminSeeded error:', err);
	}
}

export async function findActiveStaffByEmail(email: string): Promise<SessionUser | null> {
	await ensureSuperAdminSeeded();
	const normalizedEmail = (email || '').trim().toLowerCase();
	if (!normalizedEmail) return null;

	const rows = await db
		.select({
			id: staff.id,
			email: staff.email,
			name: staff.name,
			role: staff.role,
			department: staff.department,
			supervisorEmail: staff.supervisorEmail,
			supervisorName: staff.supervisorName,
			workingHoursPerDay: staff.workingHoursPerDay,
			eligibleForLeave: staff.eligibleForLeave,
			active: staff.active,
			mustChangePassword: staff.mustChangePassword
		})
		.from(staff)
		.where(and(sql`LOWER(${staff.email}) = ${normalizedEmail}`, eq(staff.active, true)))
		.limit(1);

	const row = rows[0];
	if (!row) return null;

	const isSuper = isSuperAdminEmail(row.email);
	return {
		id: Number(row.id),
		email: row.email,
		name: row.name,
		role: normalizeRole(row.role),
		department: row.department,
		supervisorEmail: row.supervisorEmail,
		supervisorName: row.supervisorName,
		workingHoursPerDay: Number(row.workingHoursPerDay || 8),
		eligibleForLeave: isSuper ? false : Boolean(row.eligibleForLeave),
		isSuperAdmin: isSuper,
		active: Boolean(row.active),
		mustChangePassword: Boolean(row.mustChangePassword)
	};
}

export async function clearMustChangePassword(staffId: number): Promise<void> {
	await db.update(staff).set({ mustChangePassword: false }).where(eq(staff.id, staffId));
}
