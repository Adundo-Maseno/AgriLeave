import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { pool } from '$lib/server/db';

export const GET: RequestHandler = async (event) => {
	const isAdmin = event.locals.user?.role === 'admin';
	const checks: Record<string, unknown> = {
		ok: false,
		dbHostConfigured: Boolean(process.env.DB_HOST),
		dbNameConfigured: Boolean(process.env.DB_NAME),
		dbUserConfigured: Boolean(process.env.DB_USER),
		googleOAuthConfigured: Boolean(
			process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
		),
		superAdminEnvConfigured: Boolean(
			process.env.SUPER_ADMIN_EMAIL?.trim() && process.env.SUPER_ADMIN_PASSWORD?.trim()
		)
	};

	try {
		await pool.query('SELECT 1');
		checks.dbConnected = true;

		const [tables] = await pool.query(
			`SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`
		);
		const tableNames = (tables as Array<{ TABLE_NAME: string }>).map((t) => t.TABLE_NAME);
		checks.tablesCount = tableNames.length;
		checks.hasStaffTable = tableNames.includes('staff');
		checks.hasSessionsTable = tableNames.includes('sessions');

		if (isAdmin && checks.hasStaffTable) {
			const [admins] = await pool.query(
				`SELECT COUNT(*) AS cnt FROM staff WHERE role = 'admin' AND active = 1`
			);
			checks.activeAdminsCount = Number((admins as Array<{ cnt: number }>)[0]?.cnt || 0);
		}

		checks.ok = Boolean(checks.dbConnected && checks.hasStaffTable && checks.hasSessionsTable);
		if (!isAdmin) {
			return json(
				{ ok: checks.ok, dbConnected: Boolean(checks.dbConnected) },
				{ status: checks.ok ? 200 : 503 }
			);
		}
		return json(checks, { status: checks.ok ? 200 : 503 });
	} catch (err) {
		if (!isAdmin) {
			return json({ ok: false, dbConnected: false }, { status: 503 });
		}
		const e = err as { code?: string; message?: string };
		checks.dbConnected = false;
		checks.errorCode = e?.code || 'UNKNOWN';
		checks.error = e?.message || 'Database check failed';
		return json(checks, { status: 503 });
	}
};
