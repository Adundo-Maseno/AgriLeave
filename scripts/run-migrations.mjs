import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'migrations');

async function main() {
	const connection = await mysql.createConnection({
		host: process.env.DB_HOST || '127.0.0.1',
		port: Number(process.env.DB_PORT || '3306'),
		database: process.env.DB_NAME || 'agrileave',
		user: process.env.DB_USER || 'root',
		password: process.env.DB_PASSWORD || '',
		multipleStatements: true
	});

	try {
		await connection.query(`
			CREATE TABLE IF NOT EXISTS schema_migrations (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				filename VARCHAR(255) NOT NULL,
				applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
				PRIMARY KEY (id),
				UNIQUE KEY uq_schema_migrations_filename (filename)
			) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
		`);

		const [appliedRows] = await connection.query('SELECT filename FROM schema_migrations');
		const appliedSet = new Set(appliedRows.map((row) => row.filename));

		const entries = await fs.readdir(MIGRATIONS_DIR, { withFileTypes: true });
		const sqlFiles = entries
			.filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
			.map((entry) => entry.name)
			.sort((a, b) => a.localeCompare(b));

		if (sqlFiles.length === 0) {
			console.log('No migration files found in', MIGRATIONS_DIR);
			return;
		}

		let appliedCount = 0;
		for (const filename of sqlFiles) {
			if (appliedSet.has(filename)) {
				console.log(`Skipping already applied migration: ${filename}`);
				continue;
			}

			const fullPath = path.join(MIGRATIONS_DIR, filename);
			const sql = await fs.readFile(fullPath, 'utf8');
			console.log(`Applying migration: ${filename}...`);
			await connection.query(sql);
			await connection.execute('INSERT INTO schema_migrations (filename) VALUES (?)', [filename]);
			appliedCount++;
			console.log(`Applied migration: ${filename}`);
		}

		console.log(`Migrations complete. ${appliedCount} new migration(s) applied.`);
	} finally {
		await connection.end();
	}
}

main().catch((err) => {
	console.error('Migration failed:', err);
	process.exit(1);
});
