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
	globalThis.__integrationCalls = [];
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
					const p = Promise.resolve({ insertId: nextId - 1 });
					p.onDuplicateKeyUpdate = ({ set }) => {
						if (key === 'systemConfig') {
							for (const item of items) {
								const existing = store[key].filter((r) => r.configKey === item.configKey);
								if (existing.length > 1) {
									// Remove the newly pushed duplicate and update the original
									store[key].pop();
									Object.assign(existing[0], set);
								}
							}
						}
						return Promise.resolve({ affectedRows: items.length });
					};
					return p;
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
					const record = (name) => async (...args) => {
						if (!globalThis.__integrationCalls) globalThis.__integrationCalls = [];
						globalThis.__integrationCalls.push({ name, args });
						return { success: true };
					};
					export const notifyApplicationSubmitted = record('notifyApplicationSubmitted');
					export const notifyApplicationApproved = record('notifyApplicationApproved');
					export const notifyApplicationDeclined = record('notifyApplicationDeclined');
					export const notifyHandoverNominated = record('notifyHandoverNominated');
					export const notifyHandoverResponded = record('notifyHandoverResponded');
					export const notifyHREndorsementRequired = record('notifyHREndorsementRequired');
					export const notifyHRDecision = record('notifyHRDecision');
					export const syncLeaveToCalendar = async (...args) => {
						if (!globalThis.__integrationCalls) globalThis.__integrationCalls = [];
						globalThis.__integrationCalls.push({ name: 'syncLeaveToCalendar', args });
						return 'mock-cal-evt-1';
					};
					export const removeLeaveFromCalendar = record('removeLeaveFromCalendar');
					export const configureVacationResponder = record('configureVacationResponder');
					export const disableVacationResponder = record('disableVacationResponder');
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
	processYearEndRollover,
	submitCompensationClaim,
	processCompensationClaim,
	awardCompensationLeave,
	respondToHandover,
	toggleHandoverTask,
	triggerDailyHeartbeat,
	reconcileStaffBalances,
	exportApplicationsCsv,
	getSystemConfig,
	saveSystemConfig,
	updateStaff
} = await import('../src/lib/server/leave-engine.ts');

const { normalizeRole, hashPassword, verifyPassword } = await import('../src/lib/server/auth.ts');
const { askLeaveAssistant, resetGeminiModelCacheForTest, WORKING_MODEL_TTL_MS } = await import(
	'../src/lib/server/ai-assistant.ts'
);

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

	test('Hourly leave: validates NaN/weekends, preserves Hourly mode on amend, and respects feature_hourly_leave', async () => {
		const sup = seedStaff({ email: 'sup-hr@agri-experience.com', role: 'supervisor' });
		const emp = seedStaff({
			email: 'emp-hr@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email,
			accruedYearToDate: '5.000',
			workingHoursPerDay: '8.000'
		});

		const { startDate } = nextWeekdayRange(1);
		const nextDayRange = nextWeekdayRange(2);
		const secondWeekday = nextDayRange.endDate;

		// NaN hours rejected
		const nanRes = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Hourly',
			hourlyDate: startDate,
			hours: Number.NaN,
			reason: 'Medical appointment in town'
		});
		assert.equal(nanRes.success, false);

		// Weekend hourly leave rejected (find next Saturday)
		const sat = parseLocalDate(startDate);
		while (sat.getDay() !== 6) sat.setDate(sat.getDate() + 1);
		const wkndRes = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Hourly',
			hourlyDate: formatLocalDate(sat),
			hours: 4,
			reason: 'Weekend hourly leave attempt'
		});
		assert.equal(wkndRes.success, false);
		assert.match(wkndRes.error, /weekends or public holidays/);

		// Valid 4-hour leave = 0.500 days
		const ok = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Hourly',
			hourlyDate: startDate,
			hours: 4,
			reason: 'Dentist appointment for half day'
		});
		assert.equal(ok.success, true);
		assert.equal(ok.data.duration, 0.5);

		await processApplicationDecision(toSessionUser(sup), ok.data.applicationId, 'approve', 'OK');
		assert.equal(emp.usedYearToDate, '0.500');

		// Amend date preserves Hourly mode and 0.500 duration
		const amended = await amendLeaveDates(
			toSessionUser(emp),
			ok.data.applicationId,
			secondWeekday,
			secondWeekday,
			'Rescheduled dentist'
		);
		assert.equal(amended.success, true);
		assert.equal(amended.data.duration, 0.5);
		const storedApp = store.leaveApplications.find((a) => a.appId === ok.data.applicationId);
		assert.equal(storedApp.leaveMode, 'Hourly');
		assert.equal(emp.usedYearToDate, '0.500');
	});

	test('TOIL claims & awards: submit, approve, award, and feature_compensation_leave enforcement', async () => {
		const sup = seedStaff({ email: 'sup-toil@agri-experience.com', role: 'supervisor' });
		const emp = seedStaff({
			email: 'emp-toil@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email,
			accruedYearToDate: '0.000',
			annualDeficitAmount: '-1.000',
			annualDeficitInitialCarried: '-1.000',
			annualDeficitFromYear: 2025,
			compBalance: '0.000'
		});

		const todayStr = formatLocalDate(new Date());
		const claim = await submitCompensationClaim(toSessionUser(emp), {
			dateWorked: todayStr,
			hoursWorked: 8,
			reason: 'Weekend harvest dispatch'
		});
		assert.equal(claim.success, true);
		assert.equal(claim.data.daysEarned, 1);

		const proc = await processCompensationClaim(toSessionUser(sup), claim.data.claimId, 'approve', 'Verified');
		assert.equal(proc.success, true);
		assert.equal(proc.data.deficitOffset, 1);
		assert.equal(emp.annualDeficitAmount, '0.000');

		const award = await awardCompensationLeave(toSessionUser(sup), {
			email: emp.email,
			days: 2,
			reason: 'Field audit overtime'
		});
		assert.equal(award.success, true);
		assert.equal(emp.compBalance, '2.000');

		// Disable feature_compensation_leave and verify enforcement
		const admin = seedStaff({ email: 'admin-toil@agri-experience.com', role: 'admin' });
		await saveSystemConfig(toSessionUser(admin), { feature_compensation_leave: 'false' });

		const blockedAward = await awardCompensationLeave(toSessionUser(sup), {
			email: emp.email,
			days: 1,
			reason: 'Should fail'
		});
		assert.equal(blockedAward.success, false);
		assert.match(blockedAward.error, /disabled by policy/);
	});

	test('Handover tasks: respondToHandover, toggleHandoverTask, and feature_handover_tasks enforcement', async () => {
		const emp = seedStaff({ email: 'emp-ho@agri-experience.com', role: 'staff' });
		const colleague = seedStaff({ email: 'colleague-ho@agri-experience.com', role: 'staff' });
		const { startDate, endDate } = nextWeekdayRange(2);

		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Family travel with handover',
			handoverEmail: colleague.email,
			handoverTasks: ['Cover morning standup', 'Monitor inbox']
		});
		assert.equal(sub.success, true);

		const resp = await respondToHandover(toSessionUser(colleague), sub.data.applicationId, 'accept', 'Happy to cover');
		assert.equal(resp.success, true);
		assert.equal(resp.data.handoverStatus, 'Accepted');

		const toggle = await toggleHandoverTask(toSessionUser(colleague), sub.data.applicationId, 'ht_1', true);
		assert.equal(toggle.success, true);
		assert.equal(toggle.data.completed, true);

		// Disable feature_handover_tasks
		const admin = seedStaff({ email: 'admin-ho@agri-experience.com', role: 'admin' });
		await saveSystemConfig(toSessionUser(admin), { feature_handover_tasks: 'false' });

		const blockedToggle = await toggleHandoverTask(toSessionUser(colleague), sub.data.applicationId, 'ht_2', true);
		assert.equal(blockedToggle.success, false);
		assert.match(blockedToggle.error, /disabled by policy/);
	});

	test('Acting supervisor: can approve and amend direct-report applications', async () => {
		const today = new Date();
		const yesterday = new Date(today);
		yesterday.setDate(today.getDate() - 1);
		const nextWeek = new Date(today);
		nextWeek.setDate(today.getDate() + 7);

		const sup = seedStaff({
			email: 'primary-sup@agri-experience.com',
			role: 'supervisor',
			actingSupervisorActive: true,
			actingSupervisorEmail: 'acting-sup@agri-experience.com',
			actingSupervisorStartDate: formatLocalDate(yesterday),
			actingSupervisorEndDate: formatLocalDate(nextWeek)
		});
		const acting = seedStaff({
			email: 'acting-sup@agri-experience.com',
			role: 'staff'
		});
		const emp = seedStaff({
			email: 'emp-act@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email,
			accruedYearToDate: '10.000'
		});

		const { startDate, endDate } = nextWeekdayRange(2);
		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Short leave while supervisor away'
		});
		assert.equal(sub.success, true);

		const dec = await processApplicationDecision(toSessionUser(acting), sub.data.applicationId, 'approve', 'Acting OK');
		assert.equal(dec.success, true);
		assert.match(dec.data.processedBy, /Acting Supervisor/);

		const range3 = nextWeekdayRange(3);
		const amend = await amendLeaveDates(
			toSessionUser(acting),
			sub.data.applicationId,
			range3.startDate,
			range3.endDate,
			'Extended by acting supervisor'
		);
		assert.equal(amend.success, true);
		assert.equal(amend.data.duration, 3);
	});

	test('Overlapping applications & concurrent pending approvals borrowing cap guard', async () => {
		const sup = seedStaff({ email: 'sup-ov@agri-experience.com', role: 'supervisor' });
		const hr = seedStaff({ email: 'hr-ov@agri-experience.com', role: 'hr' });
		const emp = seedStaff({
			email: 'emp-ov@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email,
			accruedYearToDate: '0.000',
			monthlyAccrualRate: '1.750' // 6-month borrowing cap = 10.5 days
		});

		// Range 1: 6 days (valid, borrows 6 days)
		const r1 = nextWeekdayRange(6);
		const sub1 = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: r1.startDate,
			endDate: r1.endDate,
			reason: 'First long leave request'
		});
		assert.equal(sub1.success, true);

		// Overlapping submission blocked
		const ovRes = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: r1.startDate,
			endDate: r1.endDate,
			reason: 'Duplicate overlapping request'
		});
		assert.equal(ovRes.success, false);
		assert.match(ovRes.error, /overlaps/);

		// Non-overlapping Range 2: another 6 days (6 + 6 = 12 > 10.5 cap)
		const r2Start = parseLocalDate(r1.endDate);
		r2Start.setDate(r2Start.getDate() + 1);
		while (r2Start.getDay() === 0 || r2Start.getDay() === 6) r2Start.setDate(r2Start.getDate() + 1);
		const r2End = new Date(r2Start);
		let added = 1;
		while (added < 6) {
			r2End.setDate(r2End.getDate() + 1);
			if (r2End.getDay() !== 0 && r2End.getDay() !== 6) added++;
		}
		const sub2 = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: formatLocalDate(r2Start),
			endDate: formatLocalDate(r2End),
			reason: 'Second pending request before first approved'
		});
		assert.equal(sub2.success, true);

		// Approve first (6 days) -> succeeds
		const app1 = await processApplicationDecision(toSessionUser(hr), sub1.data.applicationId, 'approve', 'Approved 1');
		assert.equal(app1.success, true);

		// Approve second (6 days) -> must fail on re-checked borrowing cap (6 + 6 = 12 > 10.5)
		const app2 = await processApplicationDecision(toSessionUser(hr), sub2.data.applicationId, 'approve', 'Approved 2');
		assert.equal(app2.success, false);
		assert.match(app2.error, /Cannot borrow more than 10\.500 days ahead/);
	});

	test('triggerDailyHeartbeat expires BFW & zeroes bfwDays; rollback skips expired BFW & decrements leaveHistoryJson', async () => {
		const emp = seedStaff({
			email: 'bfw-exp@agri-experience.com',
			bfwDays: '5.000',
			bfwYearEarned: 2020,
			bfwExpiryDate: '2021-04-04',
			bfwIsExpired: false,
			accruedYearToDate: '10.000',
			usedYearToDate: '0.000'
		});

		const hb = await triggerDailyHeartbeat('system');
		assert.equal(hb.success, true);
		assert.equal(hb.data.expiredBfwUpdated, 1);
		assert.equal(emp.bfwIsExpired, true);
		assert.equal(emp.bfwDays, '0.000');

		// Check future startDate past Easter also skips BFW
		const futureEmp = seedStaff({
			email: 'bfw-future@agri-experience.com',
			bfwDays: '4.000',
			bfwExpiryDate: '2026-04-05',
			bfwIsExpired: false,
			accruedYearToDate: '10.000'
		});
		const balFuture = await checkLeaveBalance(
			futureEmp.email,
			LEAVE_TYPES.ANNUAL,
			3,
			false,
			undefined,
			'2099-05-01'
		);
		assert.equal(balFuture.success, true);
		assert.equal(balFuture.data.deductions.broughtForward, 0);
		assert.equal(balFuture.data.deductions.annual, 3);

		// Approve a leave that used BFW, then expire BFW, then cancel -> BFW must NOT be refunded & leaveHistoryJson decremented
		const hr = seedStaff({ email: 'hr-bfw@agri-experience.com', role: 'hr' });
		const emp2 = seedStaff({
			email: 'bfw-cancel@agri-experience.com',
			bfwDays: '2.000',
			bfwExpiryDate: '2099-04-05',
			bfwIsExpired: false,
			accruedYearToDate: '10.000'
		});
		const { startDate, endDate } = nextWeekdayRange(3);
		const sub = await submitLeaveApplication(toSessionUser(emp2), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Using BFW before Easter'
		});
		assert.equal(sub.success, true);
		await processApplicationDecision(toSessionUser(hr), sub.data.applicationId, 'approve', 'OK');
		assert.equal(emp2.bfwDays, '0.000');
		assert.equal(emp2.usedYearToDate, '1.000');
		const yr = String(new Date().getFullYear());
		assert.equal(emp2.leaveHistoryJson[yr].totalUsed, 3);

		// Expire BFW before cancel
		emp2.bfwIsExpired = true;
		const cancel = await cancelApplication(toSessionUser(emp2), sub.data.applicationId, 'Plans changed');
		assert.equal(cancel.success, true);
		assert.equal(emp2.bfwDays, '0.000'); // Not refunded!
		assert.equal(emp2.usedYearToDate, '0.000'); // Annual portion refunded
		assert.equal(emp2.leaveHistoryJson[yr].totalUsed, 0);
	});

	test('reconcileStaffBalances aligns with annualDeficitFromYear guard', async () => {
		const admin = seedStaff({ email: 'admin-rec@agri-experience.com', role: 'admin' });
		const emp = seedStaff({
			email: 'emp-rec@agri-experience.com',
			accruedYearToDate: '8.000',
			usedYearToDate: '2.000',
			availableBalance: '99.000', // stale
			annualDeficitFromYear: null,
			annualDeficitInitialCarried: '-5.000' // should be ignored when annualDeficitFromYear is null
		});

		const res = await reconcileStaffBalances(toSessionUser(admin), emp.email);
		assert.equal(res.success, true);
		assert.equal(res.data.updatedCount, 1);
		assert.equal(emp.availableBalance, '6.000');
		assert.equal(emp.annualDeficitAmount, '0.000');
	});

	test('CSV formula escaping neutralizes leading =, +, -, @, \\t, \\r', async () => {
		const emp = seedStaff({
			email: 'csv@agri-experience.com',
			name: '=CMD("calc")'
		});
		store.leaveApplications.push({
			id: 1,
			appId: 'APP-CSV-1',
			staffId: emp.id,
			email: emp.email,
			name: emp.name,
			department: '+Operations',
			role: 'staff',
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Daily',
			startDate: '2026-07-06',
			endDate: '2026-07-07',
			duration: '2.000',
			reason: '@SUM(A1:A2)',
			status: 'Pending',
			approvalStage: 'pending_single',
			dateApplied: '2026-07-01',
			processedBy: '-admin',
			createdAt: new Date()
		});
		store.leaveApplications.push({
			id: 2,
			appId: 'APP-CSV-2',
			staffId: emp.id,
			email: emp.email,
			name: '\tinjected',
			department: '\rinjected',
			role: 'staff',
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Daily',
			startDate: '2026-07-08',
			endDate: '2026-07-09',
			duration: '2.000',
			reason: 'Normal reason',
			status: 'Pending',
			approvalStage: 'pending_single',
			dateApplied: '2026-07-01',
			processedBy: 'admin',
			createdAt: new Date()
		});

		const csv = await exportApplicationsCsv();
		assert.ok(csv.includes("'=CMD"));
		assert.ok(csv.includes("'+Operations"));
		assert.ok(csv.includes("'@SUM(A1:A2)"));
		assert.ok(csv.includes("'-admin"));
		assert.ok(csv.includes("'\tinjected"));
		assert.ok(csv.includes('"\'\rinjected"'));
	});

	test('Governance toggles, attachmentUrl validation, updateStaff bounds, and amendLeaveDates policy guards', async () => {
		const admin = seedStaff({ email: 'admin-gov@agri-experience.com', role: 'admin' });
		const sup = seedStaff({ email: 'sup-gov@agri-experience.com', role: 'supervisor' });
		const emp = seedStaff({
			email: 'emp-gov@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email,
			accruedYearToDate: '20.000'
		});

		// feature_ai_assistant in getConfigMap defaults
		const cfgRes = await getSystemConfig();
		assert.equal(cfgRes.success, true);
		assert.equal(cfgRes.data.feature_ai_assistant, 'true');

		// updateStaff rejects workingHoursPerDay <= 0 or NaN
		const badHours = await updateStaff(toSessionUser(admin), emp.email, { workingHoursPerDay: 0 });
		assert.equal(badHours.success, false);
		const nanHours = await updateStaff(toSessionUser(admin), emp.email, { workingHoursPerDay: Number.NaN });
		assert.equal(nanHours.success, false);

		// attachmentUrl validation rejects javascript: URI
		const { startDate, endDate } = nextWeekdayRange(2);
		const badAtt = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Testing attachment validation',
			attachmentUrl: 'javascript:alert(1)'
		});
		assert.equal(badAtt.success, false);
		assert.match(badAtt.error, /Invalid attachment URL/);

		// Disable calendar sync, vacation responder, and applicant alert; approve leave -> integrations skipped
		await saveSystemConfig(toSessionUser(admin), {
			feature_calendar_sync: 'false',
			feature_vacation_responder: 'false',
			alert_applicant_status: 'false'
		});
		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Testing governance toggles',
			attachmentUrl: '/api/uploads/doc.pdf'
		});
		assert.equal(sub.success, true);

		globalThis.__integrationCalls = [];
		const dec = await processApplicationDecision(toSessionUser(sup), sub.data.applicationId, 'approve', 'OK');
		assert.equal(dec.success, true);
		const callNames = globalThis.__integrationCalls.map((c) => c.name);
		assert.ok(!callNames.includes('syncLeaveToCalendar'));
		assert.ok(!callNames.includes('configureVacationResponder'));
		assert.ok(!callNames.includes('notifyApplicationApproved'));

		// Owner cannot amend <=5 day approved leave to >5 days without HR/Admin approval
		const range7 = nextWeekdayRange(7);
		const blockedAmend = await amendLeaveDates(
			toSessionUser(emp),
			sub.data.applicationId,
			range7.startDate,
			range7.endDate,
			'Trying to bypass HR'
		);
		assert.equal(blockedAmend.success, false);
		assert.match(blockedAmend.error, /HR\/Admin approval/);
	});

	test('Gemini assistant discovers available models, loops on failures, and caches working model for >= 6 hours', async () => {
		resetGeminiModelCacheForTest();
		const emp = seedStaff({ id: 210, email: 'aiuser@agri-experience.com', name: 'AI User' });
		const calls = [];
		let nowMs = 1_700_000_000_000;

		const mockFetch = async (url, opts) => {
			calls.push({ url: String(url), method: opts?.method || 'GET' });
			if (String(url).includes('/v1beta/models?key=')) {
				return new Response(
					JSON.stringify({
						models: [
							{ name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
							{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
							{ name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] }
						]
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			}
			if (String(url).includes('gemini-2.5-flash-lite:generateContent')) {
				return new Response('Not Found', { status: 404 });
			}
			if (String(url).includes('gemini-2.5-flash:generateContent')) {
				return new Response(
					JSON.stringify({
						candidates: [{ content: { parts: [{ text: 'You have 21 days available.' }] } }]
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			}
			return new Response('Unavailable', { status: 503 });
		};

		// 1st call: ListModels -> tries gemini-2.5-flash-lite (404) -> loops to gemini-2.5-flash (200) -> saves for 6h
		const res1 = await askLeaveAssistant(toSessionUser(emp), 'What is my balance?', [], {
			fetchImpl: mockFetch,
			now: () => nowMs,
			skipDashboard: true,
			apiKeyOverride: 'test-key',
			configOverride: {}
		});
		assert.equal(res1.success, true);
		assert.equal(res1.data.model, 'gemini-2.5-flash');
		assert.equal(res1.data.answer, 'You have 21 days available.');

		// Verify persisted in system_config with >= 6h expiry
		const cfgRows = store.systemConfig;
		const savedModel = cfgRows.find((r) => r.configKey === 'gemini_working_model');
		const savedExp = cfgRows.find((r) => r.configKey === 'gemini_working_model_expires_at');
		assert.equal(savedModel?.configValue, 'gemini-2.5-flash');
		assert.ok(Number(savedExp?.configValue) >= nowMs + WORKING_MODEL_TTL_MS);

		// 2nd call at +5h 59m: uses saved working model immediately without re-hitting 404 model or ListModels
		calls.length = 0;
		nowMs += WORKING_MODEL_TTL_MS - 60_000;
		const res2 = await askLeaveAssistant(toSessionUser(emp), 'Still working?', [], {
			fetchImpl: mockFetch,
			now: () => nowMs,
			skipDashboard: true,
			apiKeyOverride: 'test-key',
			configOverride: {}
		});
		assert.equal(res2.success, true);
		assert.equal(res2.data.model, 'gemini-2.5-flash');
		assert.equal(calls.length, 1);
		assert.ok(calls[0].url.includes('gemini-2.5-flash:generateContent'));
	});

	test('processMonthlyAccrual skips staff whose lastAccrualDate is already in the current month even if nextAccrualDate is null', async () => {
		const now = new Date();
		const firstOfMonth = formatLocalDate(new Date(now.getFullYear(), now.getMonth(), 1));
		const prevMonth = formatLocalDate(new Date(now.getFullYear(), now.getMonth() - 1, 1));

		const alreadyRun = seedStaff({
			id: 211,
			email: 'already@agri-experience.com',
			lastAccrualDate: firstOfMonth,
			nextAccrualDate: null,
			accruedYearToDate: '5.250'
		});
		const dueNullNext = seedStaff({
			id: 212,
			email: 'duenull@agri-experience.com',
			lastAccrualDate: prevMonth,
			nextAccrualDate: null,
			accruedYearToDate: '3.500'
		});

		const res = await processMonthlyAccrual('system-scheduler');
		assert.equal(res.success, true);
		assert.equal(res.data.processedCount, 1);

		const s1 = store.staff.find((s) => s.id === alreadyRun.id);
		const s2 = store.staff.find((s) => s.id === dueNullNext.id);
		assert.equal(Number(s1.accruedYearToDate), 5.25);
		assert.equal(Number(s2.accruedYearToDate), 5.25);
		assert.equal(s2.lastAccrualDate, firstOfMonth);
	});

	test('processMonthlyAccrual self-heals unaccrued staff with 0 accrued and null lastAccrualDate even if nextAccrualDate is next month', async () => {
		const seededAdmin = seedStaff({
			id: 213,
			email: 'unaccrued@agri-experience.com',
			lastAccrualDate: null,
			nextAccrualDate: addDaysIso(22),
			accruedYearToDate: '0.000',
			totalAccruedSinceJoin: '0.000'
		});

		const res = await processMonthlyAccrual('cron-job');
		assert.equal(res.success, true);
		assert.equal(res.data.processedCount, 1);

		const updated = store.staff.find((s) => s.id === seededAdmin.id);
		assert.equal(Number(updated.accruedYearToDate), 1.75);
		assert.equal(Number(updated.availableBalance), 1.75);
		assert.ok(updated.lastAccrualDate);
	});
});
