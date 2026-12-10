import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

function parseArgs(argv) {
	const args = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--email' && argv[i + 1]) args.email = argv[++i];
		else if (a === '--name' && argv[i + 1]) args.name = argv[++i];
		else if (a === '--password' && argv[i + 1]) args.password = argv[++i];
		else if (a === '--no-force-change') args.noForceChange = true;
	}
	return args;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const email = (args.email || process.env.SUPER_ADMIN_EMAIL || 'admin@agri-experience.com')
		.trim()
		.toLowerCase();
	const name = (args.name || process.env.SUPER_ADMIN_NAME || 'System Super Admin').trim();
	const password =
		args.password ||
		process.env.SUPER_ADMIN_PASSWORD ||
		process.env.DEFAULT_IMPORTED_USER_PASSWORD ||
		'ChangeMeSuperAdmin@2026!';
	const mustChange = args.noForceChange ? 0 : 1;

	if (!email || !password) {
		throw new Error('SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD are required.');
	}

	const conn = await mysql.createConnection({
		host: process.env.DB_HOST || '127.0.0.1',
		port: Number(process.env.DB_PORT || 3306),
		database: process.env.DB_NAME || 'agrileave',
		user: process.env.DB_USER || 'root',
		password: process.env.DB_PASSWORD || ''
	});

	try {
		const passwordHash = await bcrypt.hash(password, 10);
		const now = new Date();
		const nextAccrual = `${now.getFullYear()}-${String(now.getMonth() + 2 > 12 ? 1 : now.getMonth() + 2).padStart(2, '0')}-01`;
		const sickReset = `${now.getFullYear() + 1}-01-01`;

		await conn.execute(
			`INSERT INTO staff (
				email, name, role, department, working_hours_per_day,
				eligible_for_leave, active, password_hash, must_change_password,
				monthly_accrual_rate, next_accrual_date, sick_reset_date
			) VALUES (?, ?, 'admin', 'Administration', 8.000, 1, 1, ?, ?, 1.750, ?, ?)
			ON DUPLICATE KEY UPDATE
				role = 'admin',
				active = 1,
				password_hash = VALUES(password_hash),
				must_change_password = VALUES(must_change_password)`,
			[email, name, passwordHash, mustChange, nextAccrual, sickReset]
		);

		await conn.execute(
			`INSERT INTO audit_logs (action, performed_by, details_json)
			 VALUES ('SEED_SUPER_ADMIN', ?, ?)`,
			[email, JSON.stringify({ email, name, role: 'admin' })]
		);

		console.log(`Super admin seeded successfully: ${email} (role=admin, mustChangePassword=${Boolean(mustChange)})`);
	} finally {
		await conn.end();
	}
}

main().catch((err) => {
	console.error('Failed to seed super admin:', err.message);
	process.exit(1);
});
