import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

// ============================================================================
// In-Memory Drizzle Mock Store & SQL WHERE Evaluator
// ============================================================================

const TABLE_NAMES = {
	staff: 'staff',
	leave_applications: 'leaveApplications',
	gazetted_holidays: 'gazettedHolidays',
	blackout_periods: 'blackoutPeriods',
	system_config: 'systemConfig',
	annual_reset_logs: 'annualResetLogs',
	audit_logs: 'auditLogs',
	compensation_claims: 'compensationClaims',
	compensation_awards: 'compensationAwards',
	sessions: 'sessions'
};

function createEmptyStore() {
	return {
		staff: [],
		leaveApplications: [],
		gazettedHolidays: [],
		blackoutPeriods: [],
		systemConfig: [],
		annualResetLogs: [],
		auditLogs: [],
		compensationClaims: [],
		compensationAwards: [],
		sessions: []
	};
}

let store = createEmptyStore();
let nextId = 1;

function resetStore() {
	store = createEmptyStore();
	nextId = 1;
}

const { MySqlDialect } = await import('drizzle-orm/mysql-core');
const { getTableName, getTableColumns } = await import('drizzle-orm');
const dialect = new MySqlDialect();

function buildColumnMap(table) {
	const cols = getTableColumns(table);
	const map = new Map();
	for (const [propName, col] of Object.entries(cols)) {
		map.set(col.name, propName);
	}
	return map;
}

function tokenizeSql(sqlStr) {
	const tokens = [];
	let i = 0;
	while (i < sqlStr.length) {
		const ch = sqlStr[i];
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		if (ch === '(' || ch === ')' || ch === ',') {
			tokens.push({ type: ch, value: ch });
			i++;
			continue;
		}
		if (ch === '?') {
			tokens.push({ type: 'PARAM', value: '?' });
			i++;
			continue;
		}
		if (ch === '`') {
			let j = i + 1;
			while (j < sqlStr.length && sqlStr[j] !== '`') j++;
			tokens.push({ type: 'IDENT', value: sqlStr.slice(i + 1, j) });
			i = j + 1;
			continue;
		}
		if (ch === "'") {
			let j = i + 1;
			let val = '';
			while (j < sqlStr.length) {
				if (sqlStr[j] === "'" && sqlStr[j + 1] === "'") {
					val += "'";
					j += 2;
				} else if (sqlStr[j] === "'") {
					break;
				} else {
					val += sqlStr[j++];
				}
			}
			tokens.push({ type: 'STR', value: val });
			i = j + 1;
			continue;
		}
		if (ch === '<' && sqlStr[i + 1] === '>') {
			tokens.push({ type: 'OP', value: '<>' });
			i += 2;
			continue;
		}
		if ((ch === '<' || ch === '>' || ch === '!') && sqlStr[i + 1] === '=') {
			tokens.push({ type: 'OP', value: ch + '=' });
			i += 2;
			continue;
		}
		if (ch === '=' || ch === '<' || ch === '>') {
			tokens.push({ type: 'OP', value: ch });
			i++;
			continue;
		}
		if (ch === '.') {
			tokens.push({ type: 'DOT', value: '.' });
			i++;
			continue;
		}
		const match = sqlStr.slice(i).match(/^[A-Za-z0-9_]+/);
		if (match) {
			const word = match[0];
			if (/^\d+(\.\d+)?$/.test(word)) {
				tokens.push({ type: 'NUM', value: Number(word) });
			} else {
				tokens.push({ type: 'WORD', value: word });
			}
			i += word.length;
			continue;
		}
		i++;
	}
	return tokens;
}

function evaluateWhere(whereExpr, table, row) {
	if (!whereExpr) return true;
	const { sql: sqlStr, params } = dialect.sqlToQuery(whereExpr);
	const tokens = tokenizeSql(sqlStr);
	const colMap = buildColumnMap(table);
	let pos = 0;
	let paramIdx = 0;

	function peek() {
		return tokens[pos];
	}
	function consume() {
		return tokens[pos++];
	}
	function isWord(tok, w) {
		return tok && tok.type === 'WORD' && tok.value.toUpperCase() === w;
	}

	function parseOr() {
		let left = parseAnd();
		while (isWord(peek(), 'OR')) {
			consume();
			const right = parseAnd();
			left = left || right;
		}
		return left;
	}

	function parseAnd() {
		let left = parsePredicate();
		while (isWord(peek(), 'AND')) {
			consume();
			const right = parsePredicate();
			left = left && right;
		}
		return left;
	}

	function parsePredicate() {
		if (peek()?.type === '(') {
			// Could be a grouped boolean expression or value; parseOr handles both if we check
			consume();
			const val = parseOr();
			if (peek()?.type === ')') consume();
			if (peek()?.type === 'OP' || isWord(peek(), 'IN')) {
				return finishComparison(val);
			}
			return Boolean(val);
		}
		const left = parseValue();
		return finishComparison(left);
	}

	function finishComparison(left) {
		if (isWord(peek(), 'IN')) {
			consume();
			consume(); // '('
			const items = [];
			while (peek() && peek().type !== ')') {
				if (peek().type === ',') {
					consume();
					continue;
				}
				items.push(parseValue());
			}
			if (peek()?.type === ')') consume();
			return items.includes(left);
		}
		if (peek()?.type === 'OP') {
			const op = consume().value;
			const right = parseValue();
			switch (op) {
				case '=':
					return left === right || (typeof left === 'boolean' && Boolean(right) === left);
				case '<>':
				case '!=':
					return left !== right;
				case '<=':
					return left != null && right != null && left <= right;
				case '>=':
					return left != null && right != null && left >= right;
				case '<':
					return left != null && right != null && left < right;
				case '>':
					return left != null && right != null && left > right;
				default:
					return false;
			}
		}
		return Boolean(left);
	}

	function parseValue() {
		const tok = peek();
		if (!tok) return null;
		if (tok.type === 'PARAM') {
			consume();
			const v = params[paramIdx++];
			return v instanceof Date ? v.toISOString().slice(0, 10) : v;
		}
		if (tok.type === 'STR' || tok.type === 'NUM') {
			consume();
			return tok.value;
		}
		if (isWord(tok, 'LOWER')) {
			consume();
			consume(); // '('
			const inner = parseValue();
			if (peek()?.type === ')') consume();
			return inner == null ? '' : String(inner).toLowerCase();
		}
		if (isWord(tok, 'TRUE')) {
			consume();
			return true;
		}
		if (isWord(tok, 'FALSE')) {
			consume();
			return false;
		}
		if (isWord(tok, 'NULL')) {
			consume();
			return null;
		}
		if (tok.type === 'IDENT') {
			consume();
			let colName = tok.value;
			if (peek()?.type === 'DOT') {
				consume();
				const colTok = consume();
				colName = colTok.value;
			}
			const prop = colMap.get(colName) || colName;
			return row[prop];
		}
		if (tok.type === '(') {
			consume();
			const v = parseOr();
			if (peek()?.type === ')') consume();
			return v;
		}
		consume();
		return null;
	}

	return Boolean(parseOr());
}

function getStoreKey(table) {
	const name = getTableName(table);
	const key = TABLE_NAMES[name];
	if (!key) throw new Error(`Unknown mock table: ${name}`);
	return key;
}

function projectRow(row, projection, table) {
	if (!projection) return { ...row };
	const out = {};
	for (const [k, expr] of Object.entries(projection)) {
		if (expr && typeof expr === 'object' && 'name' in expr) {
			const colMap = buildColumnMap(table);
			const prop = colMap.get(expr.name) || k;
			out[k] = row[prop];
		} else {
			out[k] = row[k];
		}
	}
	return out;
}

function makeSelectBuilder(projection) {
	const state = { table: null, whereExpr: null, limitNum: null };
	const builder = {
		from(table) {
			state.table = table;
			return builder;
		},
		where(expr) {
			state.whereExpr = expr;
			return builder;
		},
		orderBy() {
			return builder;
		},
		limit(n) {
			state.limitNum = n;
			return builder;
		},
		for() {
			return builder;
		},
		then(resolve, reject) {
			try {
				const rows = store[getStoreKey(state.table)];
				let filtered = state.whereExpr
					? rows.filter((r) => evaluateWhere(state.whereExpr, state.table, r))
					: [...rows];

				// Handle aggregate COUNT(*) / COUNT(DISTINCT ...)
				if (projection && typeof projection.cnt === 'object') {
					const { sql: projSql } = dialect.sqlToQuery(projection.cnt);
					if (projSql.toUpperCase().includes('DISTINCT')) {
						const distinctEmails = new Set(filtered.map((r) => String(r.email || '').toLowerCase()));
						return Promise.resolve([{ cnt: distinctEmails.size }]).then(resolve, reject);
					}
					return Promise.resolve([{ cnt: filtered.length }]).then(resolve, reject);
				}

				if (state.limitNum != null) {
					filtered = filtered.slice(0, state.limitNum);
				}
				const result = filtered.map((r) => projectRow(r, projection, state.table));
				return Promise.resolve(result).then(resolve, reject);
			} catch (err) {
				return Promise.reject(err).then(resolve, reject);
			}
		}
	};
	return builder;
}

function createMockDb() {
	return {
		select(projection) {
			return makeSelectBuilder(projection);
		},
		insert(table) {
			return {
				values(vals) {
					const key = getStoreKey(table);
					const cols = getTableColumns(table);
					const items = Array.isArray(vals) ? vals : [vals];
					for (const item of items) {
						const row = {};
						for (const [prop, col] of Object.entries(cols)) {
							if (item[prop] !== undefined) {
								row[prop] = item[prop];
							} else if (col.hasDefault && col.default !== undefined) {
								row[prop] = typeof col.default === 'function' ? col.default() : col.default;
							} else {
								row[prop] = null;
							}
						}
						if (row.id == null) row.id = nextId++;
						if (row.createdAt == null) row.createdAt = new Date();
						store[key].push(row);
					}
					return Promise.resolve({ insertId: nextId - 1 });
				}
			};
		},
		update(table) {
			return {
				set(patch) {
					return {
						where(expr) {
							const key = getStoreKey(table);
							let affected = 0;
							for (const row of store[key]) {
								if (!expr || evaluateWhere(expr, table, row)) {
									Object.assign(row, patch);
									affected++;
								}
							}
							return Promise.resolve({ affectedRows: affected });
						}
					};
				}
			};
		},
		delete(table) {
			return {
				where(expr) {
					const key = getStoreKey(table);
					const before = store[key].length;
					store[key] = store[key].filter((r) => !evaluateWhere(expr, table, r));
					return Promise.resolve({ affectedRows: before - store[key].length });
				}
			};
		}
	};
}

const mockDb = createMockDb();
globalThis.__mockDb = mockDb;
globalThis.__mockWithDbTransaction = async (fn) => fn(mockDb);

// Register Node 24 module hooks to resolve SvelteKit $lib/* aliases and mock DB/integrations
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === '$lib/server/db') {
			return { url: 'agrileave-mock://db', shortCircuit: true };
		}
		if (specifier === '$lib/server/integrations') {
			return { url: 'agrileave-mock://integrations', shortCircuit: true };
		}
		if (specifier.startsWith('$lib/')) {
			const rel = specifier.slice('$lib/'.length);
			const target = path.join(repoRoot, 'src', 'lib', rel + (rel.endsWith('.ts') ? '' : '.ts'));
			return { url: pathToFileURL(target).href, shortCircuit: true };
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url === 'agrileave-mock://db') {
			return {
				format: 'module',
				shortCircuit: true,
				source: `
					export const db = globalThis.__mockDb;
					export const pool = {};
					export const withDbTransaction = globalThis.__mockWithDbTransaction;
				`
			};
		}
		if (url === 'agrileave-mock://integrations') {
			return {
				format: 'module',
				shortCircuit: true,
				source: `
					const noop = async () => ({ success: true });
					export const notifyApplicationSubmitted = noop;
					export const notifyApplicationApproved = noop;
					export const notifyApplicationDeclined = noop;
					export const notifyHandoverNominated = noop;
					export const notifyHandoverResponded = noop;
					export const notifyHREndorsementRequired = noop;
					export const notifyHRDecision = noop;
					export const syncLeaveToCalendar = async () => 'mock-cal-evt-1';
					export const removeLeaveFromCalendar = noop;
					export const configureVacationResponder = noop;
					export const disableVacationResponder = noop;
				`
			};
		}
		return nextLoad(url, context);
	}
});

const {
	LEAVE_TYPES,
	LEAVE_STATUS,
	parseLocalDate,
	formatLocalDate,
	calculateEasterDate,
	computeBusinessDays,
	checkLeaveBalance,
	submitLeaveApplication,
	processApplicationDecision,
	amendLeaveDates,
	cancelApplication,
	processMonthlyAccrual,
	processYearEndRollover
} = await import('../src/lib/server/leave-engine.ts');

const { normalizeRole, hashPassword, verifyPassword } = await import('../src/lib/server/auth.ts');

// ============================================================================
// Seed Helpers
// ============================================================================

function seedStaff(overrides = {}) {
	const id = overrides.id ?? nextId++;
	const row = {
		id,
		email: 'jane@agri-experience.com',
		name: 'Jane Doe',
		role: 'staff',
		department: 'Operations',
		supervisorEmail: 'sup@agri-experience.com',
		supervisorName: 'Sam Supervisor',
		workingHoursPerDay: '8.000',
		joinDate: '2024-01-15',
		eligibleForLeave: true,
		active: true,
		passwordHash: 'hashed',
		mustChangePassword: false,
		monthlyAccrualRate: '1.750',
		accruedYearToDate: '10.500',
		usedYearToDate: '0.000',
		availableBalance: '10.500',
		totalAccruedSinceJoin: '21.000',
		lastAccrualDate: '2026-06-01',
		nextAccrualDate: '2026-07-01',
		annualDeficitAmount: '0.000',
		annualDeficitInitialCarried: '0.000',
		annualDeficitFromYear: null,
		annualDeficitRecoveryJson: [],
		bfwDays: '0.000',
		bfwOriginalGrant: '0.000',
		bfwExpiryDate: null,
		bfwYearEarned: null,
		bfwYearExpires: null,
		bfwIsExpired: false,
		bfwNote: null,
		compBalance: '0.000',
		compUsed: '0.000',
		compEarnedYtd: '0.000',
		compLastCredited: null,
		sickUsed: '0.000',
		sickResetDate: '2027-01-01',
		actingSupervisorActive: false,
		actingSupervisorEmail: null,
		actingSupervisorName: null,
		actingSupervisorStartDate: null,
		actingSupervisorEndDate: null,
		actingSupervisorNotes: null,
		leaveHistoryJson: {},
		metadataJson: {},
		deactivatedAt: null,
		deactivatedBy: null,
		createdAt: new Date(),
		...overrides
	};
	store.staff.push(row);
	return row;
}

function toSessionUser(staffRow) {
	return {
		id: staffRow.id,
		email: staffRow.email,
		name: staffRow.name,
		role: normalizeRole(staffRow.role),
		department: staffRow.department,
		supervisorEmail: staffRow.supervisorEmail,
		supervisorName: staffRow.supervisorName,
		workingHoursPerDay: Number(staffRow.workingHoursPerDay || 8),
		eligibleForLeave: Boolean(staffRow.eligibleForLeave),
		active: Boolean(staffRow.active),
		mustChangePassword: Boolean(staffRow.mustChangePassword)
	};
}

function addDaysIso(daysFromToday) {
	const d = new Date();
	d.setDate(d.getDate() + daysFromToday);
	return formatLocalDate(d);
}

/** Find next Monday at least `minDaysAhead` days from today so tests never hit weekends. */
function nextWeekdayRange(businessDaysCount, minDaysAhead = 14) {
	const cur = new Date();
	cur.setDate(cur.getDate() + minDaysAhead);
	// Advance to Monday
	while (cur.getDay() !== 1) cur.setDate(cur.getDate() + 1);
	const start = new Date(cur.getTime());
	let counted = 0;
	const end = new Date(cur.getTime());
	while (counted < businessDaysCount) {
		const res = computeBusinessDays(start, end, new Map());
		counted = res.businessDays;
		if (counted < businessDaysCount) {
			end.setDate(end.getDate() + 1);
		}
	}
	return { startDate: formatLocalDate(start), endDate: formatLocalDate(end) };
}

// ============================================================================
// 1. Date, Easter, & Business Days (Kenya Holidays)
// ============================================================================

describe('Date helpers & Kenya business-day calculator', () => {
	test('parseLocalDate and formatLocalDate handle ISO strings, Date objects, and invalid inputs', () => {
		const d1 = parseLocalDate('2026-04-05');
		assert.ok(d1 instanceof Date);
		assert.equal(formatLocalDate(d1), '2026-04-05');

		const d2 = parseLocalDate('2026-12-25T14:30:00.000Z');
		assert.equal(formatLocalDate(d2), '2026-12-25');

		assert.equal(parseLocalDate('2026-02-30'), null);
		assert.equal(parseLocalDate('not-a-date'), null);
		assert.equal(parseLocalDate(null), null);
		assert.equal(formatLocalDate(null), '');
	});

	test('calculateEasterDate computes exact Gregorian Easter Sundays', () => {
		assert.equal(formatLocalDate(calculateEasterDate(2025)), '2025-04-20');
		assert.equal(formatLocalDate(calculateEasterDate(2026)), '2026-04-05');
		assert.equal(formatLocalDate(calculateEasterDate(2027)), '2027-03-28');
	});

	test('computeBusinessDays excludes weekends and Kenya statutory holidays (Good Friday & Easter Monday)', () => {
		// 2026 Easter is Sun 2026-04-05 -> Good Friday 2026-04-03, Easter Monday 2026-04-06
		// Mon 2026-03-30 to Fri 2026-04-10 = 12 calendar days, 2 weekend days (Apr 4, 5), 2 Easter holidays -> 8 business days
		const res = computeBusinessDays('2026-03-30', '2026-04-10', new Map());
		assert.equal(res.calendarDays, 12);
		assert.equal(res.businessDays, 8);
		assert.deepEqual(res.holidaysExcluded, ['Good Friday', 'Easter Monday']);
	});

	test('computeBusinessDays handles observed Sunday holidays (Christmas 2022 & Boxing Day 2021)', () => {
		// In 2022, Christmas Day (Dec 25) was a Sunday -> Dec 26 is Boxing Day, Dec 27 is Christmas Day (Observed)
		const dec2022 = computeBusinessDays('2022-12-23', '2022-12-28', new Map());
		// Fri Dec 23 (work), Sat 24 (wknd), Sun 25 (wknd), Mon 26 (Boxing Day), Tue 27 (Christmas Observed), Wed 28 (work) => 2 business days
		assert.equal(dec2022.businessDays, 2);
		assert.deepEqual(dec2022.holidaysExcluded, ['Boxing Day', 'Christmas Day (Observed)']);

		// In 2021, Boxing Day (Dec 26) was a Sunday -> Mon Dec 27 is Boxing Day (Observed)
		const dec2021 = computeBusinessDays('2021-12-24', '2021-12-28', new Map());
		// Fri 24 (work), Sat 25 (wknd), Sun 26 (wknd), Mon 27 (Boxing Day Observed), Tue 28 (work) => 2 business days
		assert.equal(dec2021.businessDays, 2);
		assert.deepEqual(dec2021.holidaysExcluded, ['Boxing Day (Observed)']);
	});

	test('computeBusinessDays excludes custom gazetted holidays (e.g., Eid al-Fitr)', () => {
		const custom = new Map([['2026-03-20', 'Eid al-Fitr']]); // Friday
		const res = computeBusinessDays('2026-03-19', '2026-03-23', custom);
		// Thu 19 (work), Fri 20 (Eid), Sat 21 (wknd), Sun 22 (wknd), Mon 23 (work) => 2 business days
		assert.equal(res.businessDays, 2);
		assert.deepEqual(res.holidaysExcluded, ['Eid al-Fitr']);
	});
});

// ============================================================================
// 2. Role Normalization & 3. Password Hashing
// ============================================================================

describe('Auth utilities: normalizeRole, hashPassword, verifyPassword', () => {
	test('normalizeRole maps legacy and canonical role strings accurately', () => {
		assert.equal(normalizeRole('admin'), 'admin');
		assert.equal(normalizeRole('Super Admin'), 'admin');
		assert.equal(normalizeRole('System Admin'), 'admin');
		assert.equal(normalizeRole('hr'), 'hr');
		assert.equal(normalizeRole('Human Resources'), 'hr');
		assert.equal(normalizeRole('HR Manager'), 'hr');
		assert.equal(normalizeRole('supervisor'), 'supervisor');
		assert.equal(normalizeRole('Manager'), 'supervisor');
		assert.equal(normalizeRole('staff'), 'staff');
		assert.equal(normalizeRole(null), 'staff');
		assert.equal(normalizeRole(''), 'staff');
	});

	test('hashPassword and verifyPassword perform bcryptjs round-trip', async () => {
		const hash = await hashPassword('AgriLeave@2026!');
		assert.ok(hash.startsWith('$2'));
		assert.equal(await verifyPassword('AgriLeave@2026!', hash), true);
		assert.equal(await verifyPassword('WrongPassword', hash), false);
		assert.equal(await verifyPassword('', hash), false);
		assert.equal(await verifyPassword('AgriLeave@2026!', ''), false);
	});
});

// ============================================================================
// 4. Core Leave Engine Logic (Mocked Drizzle Store)
// ============================================================================

describe('Leave Engine: 4-tier waterfall, approvals, amend, cancel, accrual, rollover', () => {
	beforeEach(() => {
		resetStore();
	});

	test('checkLeaveBalance executes 4-tier waterfall: Compensation -> Brought Forward -> Annual -> Deficit', async () => {
		seedStaff({
			email: 'waterfall@agri-experience.com',
			compBalance: '2.000',
			bfwDays: '3.000',
			bfwYearEarned: 2028, // Not expired
			bfwYearExpires: 2029,
			bfwIsExpired: false,
			accruedYearToDate: '5.000',
			usedYearToDate: '0.000',
			monthlyAccrualRate: '1.750'
		});

		// Request 12 days: 2 comp + 3 bfw + 5 annual + 2 borrowed deficit (within 6-month cap of 10.5)
		const res = await checkLeaveBalance('waterfall@agri-experience.com', LEAVE_TYPES.ANNUAL, 12);
		assert.equal(res.success, true);
		assert.deepEqual(res.data.deductions, {
			compensation: 2,
			broughtForward: 3,
			annual: 7,
			sick: 0
		});
		assert.equal(res.data.willBorrow, 2);
		assert.equal(res.data.projectedDeficit, 2);
		assert.equal(res.data.monthsToRepay, 2);
	});

	test('checkLeaveBalance enforces 6-month borrowing cap and skips expired BFW', async () => {
		seedStaff({
			email: 'cap@agri-experience.com',
			compBalance: '0.000',
			bfwDays: '4.000',
			bfwYearEarned: 2020, // Expired (Easter 2021)
			bfwIsExpired: true,
			accruedYearToDate: '2.000',
			usedYearToDate: '0.000',
			monthlyAccrualRate: '1.750' // 6-month cap = 10.500
		});

		// Max total = 2 available + 10.5 borrow = 12.5 days. Requesting 13 must fail.
		const failRes = await checkLeaveBalance('cap@agri-experience.com', LEAVE_TYPES.ANNUAL, 13);
		assert.equal(failRes.success, false);
		assert.match(failRes.error, /Cannot borrow more than 10\.500 days ahead/);

		// Requesting 12.5 must succeed with 0 BFW used
		const okRes = await checkLeaveBalance('cap@agri-experience.com', LEAVE_TYPES.ANNUAL, 12.5);
		assert.equal(okRes.success, true);
		assert.equal(okRes.data.deductions.broughtForward, 0);
		assert.equal(okRes.data.willBorrow, 10.5);
	});

	test('submitLeaveApplication + dual-tier approval (>5 days or Study/Maternity/Paternity)', async () => {
		const sup = seedStaff({
			email: 'sup@agri-experience.com',
			name: 'Sam Supervisor',
			role: 'supervisor'
		});
		const hr = seedStaff({
			email: 'hr@agri-experience.com',
			name: 'Hannah HR',
			role: 'hr'
		});
		const emp = seedStaff({
			email: 'emp@agri-experience.com',
			name: 'Eve Employee',
			role: 'staff',
			supervisorEmail: sup.email,
			supervisorName: sup.name,
			compBalance: '1.000',
			bfwDays: '2.000',
			bfwYearEarned: 2028,
			bfwIsExpired: false,
			accruedYearToDate: '10.000',
			usedYearToDate: '0.000'
		});

		const { startDate, endDate } = nextWeekdayRange(7);
		const submitRes = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Daily',
			startDate,
			endDate,
			reason: 'Family annual vacation trip upcountry'
		});
		assert.equal(submitRes.success, true);
		assert.equal(submitRes.data.duration, 7);
		assert.equal(submitRes.data.requiresDualApproval, true);
		assert.equal(submitRes.data.approvalStage, 'pending_supervisor');
		assert.deepEqual(submitRes.data.deductions, {
			compensation: 1,
			broughtForward: 2,
			annual: 4,
			sick: 0
		});

		const appId = submitRes.data.applicationId;

		// Stage 1: Supervisor endorses -> moves to pending_hr, balances NOT deducted yet
		const stage1 = await processApplicationDecision(toSessionUser(sup), appId, 'approve', 'Looks good');
		assert.equal(stage1.success, true);
		assert.equal(stage1.data.status, LEAVE_STATUS.PENDING);
		assert.equal(stage1.data.approvalStage, 'pending_hr');
		assert.equal(emp.usedYearToDate, '0.000');

		// Stage 2: HR approves -> Approved and balances deducted
		const stage2 = await processApplicationDecision(toSessionUser(hr), appId, 'approve', 'Final sign-off');
		assert.equal(stage2.success, true);
		assert.equal(stage2.data.status, LEAVE_STATUS.APPROVED);
		assert.equal(stage2.data.approvalStage, 'approved');
		assert.equal(emp.compBalance, '0.000');
		assert.equal(emp.bfwDays, '0.000');
		assert.equal(emp.usedYearToDate, '4.000');
		assert.equal(emp.availableBalance, '6.000');
	});

	test('submitLeaveApplication flags Study/Maternity/Paternity <=5 days as dual-tier and blocks strict blackouts', async () => {
		const sup = seedStaff({ email: 'sup2@agri-experience.com', role: 'supervisor' });
		const emp = seedStaff({
			email: 'emp2@agri-experience.com',
			role: 'staff',
			department: 'Finance',
			supervisorEmail: sup.email
		});

		const { startDate, endDate } = nextWeekdayRange(3);
		store.blackoutPeriods.push({
			id: 1,
			name: 'Year-End Audit Freeze',
			startDate,
			endDate,
			department: 'Finance',
			severity: 'strict',
			reason: 'Audit week',
			minimumStaffing: 2
		});

		const blocked = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.STUDY,
			startDate,
			endDate,
			reason: 'Sitting CPA final examination papers'
		});
		assert.equal(blocked.success, false);
		assert.match(blocked.error, /strict company blackout period/);

		// Remove blackout and verify Study Leave (3 days) requires dual approval
		store.blackoutPeriods = [];
		const ok = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.STUDY,
			startDate,
			endDate,
			reason: 'Sitting CPA final examination papers'
		});
		assert.equal(ok.success, true);
		assert.equal(ok.data.requiresDualApproval, true);
		assert.equal(ok.data.approvalStage, 'pending_supervisor');
	});

	test('amendLeaveDates adjusts deductions on extend & shorten, and cancelApplication restores balances', async () => {
		const sup = seedStaff({ email: 'sup3@agri-experience.com', role: 'supervisor' });
		const emp = seedStaff({
			email: 'emp3@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email,
			accruedYearToDate: '10.000',
			usedYearToDate: '0.000'
		});

		const { startDate, endDate } = nextWeekdayRange(3);
		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Short personal break away'
		});
		assert.equal(sub.success, true);
		assert.equal(sub.data.requiresDualApproval, false);

		const appId = sub.data.applicationId;
		const appRes = await processApplicationDecision(toSessionUser(sup), appId, 'approve', 'Approved');
		assert.equal(appRes.data.status, LEAVE_STATUS.APPROVED);
		assert.equal(emp.usedYearToDate, '3.000');

		// Extend from 3 days to 5 days
		const range5 = nextWeekdayRange(5);
		const amendExtend = await amendLeaveDates(
			toSessionUser(emp),
			appId,
			range5.startDate,
			range5.endDate,
			'Extended travel'
		);
		assert.equal(amendExtend.success, true);
		assert.equal(amendExtend.data.duration, 5);
		assert.equal(emp.usedYearToDate, '5.000');

		// Shorten from 5 days to 2 days
		const range2 = nextWeekdayRange(2);
		const amendShorten = await amendLeaveDates(
			toSessionUser(emp),
			appId,
			range2.startDate,
			range2.endDate,
			'Returned early'
		);
		assert.equal(amendShorten.success, true);
		assert.equal(amendShorten.data.duration, 2);
		assert.equal(emp.usedYearToDate, '2.000');

		// Cancel approved application -> restores remaining 2 days
		const cancelRes = await cancelApplication(toSessionUser(emp), appId, 'Trip postponed');
		assert.equal(cancelRes.success, true);
		assert.equal(cancelRes.data.balanceRestored, true);
		assert.equal(emp.usedYearToDate, '0.000');
		assert.equal(emp.availableBalance, '10.000');
	});

	test('processMonthlyAccrual accrues 1.75 days, recovers deficit, and skips future nextAccrualDate', async () => {
		const s1 = seedStaff({
			email: 'acc1@agri-experience.com',
			accruedYearToDate: '1.750',
			usedYearToDate: '5.000',
			availableBalance: '0.000',
			annualDeficitAmount: '-3.250',
			nextAccrualDate: addDaysIso(-1) // Due
		});
		const s2 = seedStaff({
			email: 'acc2@agri-experience.com',
			accruedYearToDate: '3.500',
			usedYearToDate: '0.000',
			availableBalance: '3.500',
			nextAccrualDate: addDaysIso(20) // Not yet due
		});

		const res = await processMonthlyAccrual('admin@agri-experience.com');
		assert.equal(res.success, true);
		assert.equal(res.data.processedCount, 1);
		assert.equal(res.data.totalAccrued, 1.75);
		assert.equal(res.data.deficitRecovered, 1.75);

		assert.equal(s1.accruedYearToDate, '3.500');
		assert.equal(s1.annualDeficitAmount, '-1.500');
		assert.equal(s1.availableBalance, '0.000');
		assert.equal(s1.annualDeficitRecoveryJson.length, 1);
		assert.equal(s2.accruedYearToDate, '3.500'); // Unchanged
	});

	test('processYearEndRollover carries forward up to 21 days, carries deficit, and blocks duplicates', async () => {
		const surplus = seedStaff({
			email: 'surplus@agri-experience.com',
			accruedYearToDate: '25.000',
			usedYearToDate: '1.000', // Net +24 -> capped at 21
			compBalance: '2.500',
			sickUsed: '3.000'
		});
		const deficit = seedStaff({
			email: 'deficit@agri-experience.com',
			accruedYearToDate: '5.000',
			usedYearToDate: '8.500', // Net -3.5
			compBalance: '0.000'
		});

		const res = await processYearEndRollover('admin@agri-experience.com', 2027);
		assert.equal(res.success, true);
		assert.equal(res.data.sourceYear, 2026);
		assert.equal(res.data.targetYear, 2027);
		assert.equal(res.data.easterDate, '2027-03-28');
		assert.equal(res.data.totalCarriedForward, 21);
		assert.equal(res.data.totalAnnualDeficit, 3.5);

		assert.equal(surplus.bfwDays, '21.000');
		assert.equal(surplus.bfwExpiryDate, '2027-03-28');
		assert.equal(surplus.accruedYearToDate, '0.000');
		assert.equal(surplus.sickUsed, '0.000');

		assert.equal(deficit.annualDeficitAmount, '-3.500');
		assert.equal(deficit.annualDeficitInitialCarried, '-3.500');
		assert.equal(deficit.annualDeficitFromYear, 2026);

		// Duplicate rollover for same targetYear must fail
		const dup = await processYearEndRollover('admin@agri-experience.com', 2027);
		assert.equal(dup.success, false);
		assert.match(dup.error, /already been processed/);
	});

	test('JSON importer field mapping script maps legacy GAS staff_data & leave_applications fields', async () => {
		const scriptPath = path.join(repoRoot, 'scripts', 'migrate-from-json.mjs');
		const source = await fs.readFile(scriptPath, 'utf8');

		// Verify key legacy GAS -> MySQL schema mappings are present in migrate-from-json.mjs
		const expectedMappings = [
			'LeaveAccrual',
			'annualDeficit',
			'LeaveBroughtForward',
			'CompensationLeave',
			'SickLeave',
			'ActingSupervisor',
			'daysCarriedFromPreviousYear',
			'initialCarried',
			'WorkingHoursPerDay',
			'EligibleForLeave',
			'must_change_password',
			'deduct_from_annual',
			'deduct_from_brought_forward',
			'deduct_from_sick',
			'deduct_from_compensation'
		];
		for (const field of expectedMappings) {
			assert.ok(source.includes(field), `Expected JSON importer to map legacy field: ${field}`);
		}
	});
});
