import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const skipDb = args.includes('--skip-db');
const dirIdx = args.indexOf('--dir');
const jsonDir = dirIdx !== -1 && args[dirIdx + 1] ? args[dirIdx + 1] : '.';

function runStep(label, cmd, cmdArgs) {
	console.log(`\n==> ${label}`);
	const isWin = process.platform === 'win32';
	const res = spawnSync(isWin && cmd === 'npm' ? 'npm.cmd' : cmd, cmdArgs, {
		stdio: 'inherit',
		shell: isWin
	});
	if (res.status !== 0) {
		console.error(`Step failed: ${label} (exit code ${res.status ?? 1})`);
		process.exit(res.status ?? 1);
	}
}

if (!skipDb) {
	runStep('1/4 Running MySQL schema migrations (db:migrate)', 'node', ['scripts/run-migrations.mjs']);
	runStep('2/4 Seeding Super Admin account (db:seed-admin)', 'node', ['scripts/seed-admin.mjs']);

	const hasStaffJson = fs.existsSync(path.resolve(jsonDir, 'staff_data.json'));
	const hasAppsJson = fs.existsSync(path.resolve(jsonDir, 'leave_applications.json'));
	if (hasStaffJson || hasAppsJson) {
		runStep(`3/4 Importing legacy JSON data from "${jsonDir}" (db:import-json)`, 'node', [
			'scripts/migrate-from-json.mjs',
			'--dir',
			jsonDir
		]);
	} else {
		console.log(
			'\n==> 3/4 Skipping CLI JSON import (no staff_data.json or leave_applications.json found; you can also upload them in System Admin UI).'
		);
	}
} else {
	console.log('\n==> Skipping DB steps (--skip-db passed).');
}

runStep('4/4 Building SvelteKit Node.js production bundle (vite build)', 'npm', ['run', 'build']);
console.log('\nAgriLeave Hostinger setup & build complete. Start with: npm start');
