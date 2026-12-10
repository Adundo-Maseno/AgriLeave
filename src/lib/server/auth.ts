import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Cookies } from '@sveltejs/kit';
import { query, queryOne, type RowDataPacket, type ResultSetHeader } from '$lib/server/db';

export const SESSION_COOKIE_NAME = 'agrileave_session';
const SESSION_TTL_DAYS = 7;

export type UserRole = 'admin' | 'hr' | 'supervisor' | 'staff';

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
	active: boolean;
	mustChangePassword: boolean;
}

interface SessionRow extends RowDataPacket {
	id: number;
	email: string;
	name: string;
	role: string;
	department: string;
	supervisor_email: string | null;
	supervisor_name: string | null;
	working_hours_per_day: number;
	eligible_for_leave: number;
	active: number;
	must_change_password: number;
}

interface StaffAuthRow extends RowDataPacket {
	id: number;
	email: string;
	name: string;
	role: string;
	department: string;
	supervisor_email: string | null;
	supervisor_name: string | null;
	working_hours_per_day: number;
	eligible_for_leave: number;
	active: number;
	password_hash: string | null;
	must_change_password: number;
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
	await query<ResultSetHeader>(
		`INSERT INTO sessions (session_token, staff_id, expires_at)
		 VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
		[sessionToken, staffId, SESSION_TTL_DAYS]
	);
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
	cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
}

export async function getSessionUser(cookies: Cookies): Promise<SessionUser | null> {
	const token = cookies.get(SESSION_COOKIE_NAME);
	if (!token) return null;

	const row = await queryOne<SessionRow>(
		`SELECT st.id, st.email, st.name, st.role, st.department,
		        st.supervisor_email, st.supervisor_name, st.working_hours_per_day,
		        st.eligible_for_leave, st.active, st.must_change_password
		 FROM sessions s
		 INNER JOIN staff st ON st.id = s.staff_id
		 WHERE s.session_token = ?
		   AND s.expires_at > NOW()
		   AND st.active = 1
		 LIMIT 1`,
		[token]
	);

	if (!row) return null;

	// Update last_seen_at non-fatally
	query<ResultSetHeader>(
		`UPDATE sessions SET last_seen_at = NOW() WHERE session_token = ?`,
		[token]
	).catch(() => {});

	return {
		id: Number(row.id),
		email: row.email,
		name: row.name,
		role: normalizeRole(row.role),
		department: row.department,
		supervisorEmail: row.supervisor_email,
		supervisorName: row.supervisor_name,
		workingHoursPerDay: Number(row.working_hours_per_day || 8),
		eligibleForLeave: Boolean(row.eligible_for_leave),
		active: Boolean(row.active),
		mustChangePassword: Boolean(row.must_change_password)
	};
}

export async function deleteSession(cookies: Cookies): Promise<void> {
	const token = cookies.get(SESSION_COOKIE_NAME);
	if (token) {
		await query<ResultSetHeader>(`DELETE FROM sessions WHERE session_token = ?`, [token]);
	}
	clearSessionCookie(cookies);
}

export function normalizeRole(role?: string | null): UserRole {
	const r = (role || 'staff').toLowerCase().trim();
	if (r === 'admin' || r === 'hr' || r === 'supervisor') return r;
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
	const normalizedEmail = (email || '').trim().toLowerCase();
	if (!normalizedEmail || !password) {
		return { success: false, error: 'Email and password are required' };
	}

	const row = await queryOne<StaffAuthRow>(
		`SELECT id, email, name, role, department, supervisor_email, supervisor_name,
		        working_hours_per_day, eligible_for_leave, active, password_hash, must_change_password
		 FROM staff
		 WHERE LOWER(email) = ?
		 LIMIT 1`,
		[normalizedEmail]
	);

	if (!row || !row.active) {
		return { success: false, error: 'Invalid email or password' };
	}

	if (!row.password_hash) {
		return { success: false, error: 'Account password is not set. Please contact HR or Admin.' };
	}

	const valid = await verifyPassword(password, row.password_hash);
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
			supervisorEmail: row.supervisor_email,
			supervisorName: row.supervisor_name,
			workingHoursPerDay: Number(row.working_hours_per_day || 8),
			eligibleForLeave: Boolean(row.eligible_for_leave),
			active: Boolean(row.active),
			mustChangePassword: Boolean(row.must_change_password)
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

	const row = await queryOne<StaffAuthRow>(
		`SELECT id, password_hash, must_change_password FROM staff WHERE id = ? AND active = 1 LIMIT 1`,
		[staffId]
	);
	if (!row) {
		return { success: false, error: 'Staff account not found' };
	}

	if (row.password_hash) {
		const valid = await verifyPassword(currentPassword, row.password_hash);
		if (!valid) {
			return { success: false, error: 'Current password is incorrect' };
		}
	}

	const newHash = await hashPassword(newPassword);
	await query<ResultSetHeader>(
		`UPDATE staff SET password_hash = ?, must_change_password = 0 WHERE id = ?`,
		[newHash, staffId]
	);

	return { success: true };
}
