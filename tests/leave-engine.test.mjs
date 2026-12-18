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
		if (isWord(peek(), 'IS')) {
			consume();
			let negated = false;
			if (isWord(peek(), 'NOT')) {
				consume();
				negated = true;
			}
			if (isWord(peek(), 'NULL')) {
				consume();
				return negated ? left != null : left == null;
			}
		}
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
						if (row.createdAt == null || !(row.createdAt instanceof Date)) row.createdAt = new Date();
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
				},
				then(resolve, reject) {
					try {
						const key = getStoreKey(table);
						const before = store[key].length;
						store[key] = [];
						return Promise.resolve({ affectedRows: before }).then(resolve, reject);
					} catch (err) {
						return Promise.reject(err).then(resolve, reject);
					}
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
	getCompensationClaims,
	processCompensationClaim,
	awardCompensationLeave,
	respondToHandover,
	toggleHandoverTask,
	getPendingApplications,
	checkTeamLeaveClashes,
	getMyHandoverRequests,
	batchProcessDecisions,
	saveBlackoutPeriod,
	triggerDailyHeartbeat,
	reconcileStaffBalances,
	exportApplicationsCsv,
	getSystemConfig,
	saveSystemConfig,
	updateStaff,
	createStaff,
	deleteStaff,
	getLeaveLiabilityReport,
	getTeamAvailability,
	getDashboardData,
	getGazettedHolidays,
	getAllApplications,
	resolveEscalationSupervisor,
	resetStaffPassword,
	clearSystemData
} = await import('../src/lib/server/leave-engine.ts');

const { normalizeRole, hashPassword, verifyPassword, changeUserPassword } = await import(
	'../src/lib/server/auth.ts'
);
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

	test('checkLeaveBalance executes 4-tier waterfall: Brought Forward -> Compensation -> Annual -> Deficit', async () => {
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

		// Partial 4-day request must drain expiring BFW (3d) BEFORE non-expiring TOIL (1d)
		const partial = await checkLeaveBalance('waterfall@agri-experience.com', LEAVE_TYPES.ANNUAL, 4);
		assert.equal(partial.success, true);
		assert.deepEqual(partial.data.deductions, {
			broughtForward: 3,
			compensation: 1,
			annual: 0,
			sick: 0
		});

		// Full 12-day request: 3 bfw + 2 comp + 5 annual + 2 borrowed deficit (within 6-month cap of 10.5)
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

	test('Maternity (90d) and Paternity (14d) count calendar days per Kenya Employment Act, and Compassionate/HR allow backdating', async () => {
		const sup = seedStaff({
			email: 'sup-cal@agri-experience.com',
			name: 'Supervisor Cal',
			role: 'supervisor'
		});
		const hr = seedStaff({
			email: 'hr-cal@agri-experience.com',
			name: 'HR Cal',
			role: 'hr'
		});
		const emp = seedStaff({
			email: 'emp-cal@agri-experience.com',
			name: 'Emp Cal',
			role: 'staff',
			supervisorEmail: sup.email,
			supervisorName: sup.name
		});

		// 15 calendar days Paternity (2027-07-01 to 2027-07-15) = 11 business days, must be BLOCKED (> 14 calendar days)
		const patTooLong = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.PATERNITY,
			startDate: '2027-07-01',
			endDate: '2027-07-15',
			reason: 'Paternity leave exceeding 14 calendar days test'
		});
		assert.equal(patTooLong.success, false);
		assert.match(patTooLong.error, /14 calendar days/i);

		// 14 calendar days Paternity (2027-07-01 to 2027-07-14) must SUCCEED with duration === 14
		const patOk = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.PATERNITY,
			startDate: '2027-07-01',
			endDate: '2027-07-14',
			reason: 'Paternity leave exactly 14 calendar days test'
		});
		assert.equal(patOk.success, true);
		assert.equal(patOk.data.duration, 14);

		// Backdated Compassionate Leave allowed for normal staff
		const compPast = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.COMPASSIONATE,
			startDate: '2025-02-03',
			endDate: '2025-02-05',
			reason: 'Family bereavement backdated entry test'
		});
		assert.equal(compPast.success, true);

		// Backdated Annual Leave blocked for regular staff, allowed for HR/Admin override
		const annualPastStaff = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: '2025-03-03',
			endDate: '2025-03-04',
			reason: 'Backdated annual leave by regular staff'
		});
		assert.equal(annualPastStaff.success, false);

		const annualPastHr = await submitLeaveApplication(toSessionUser(hr), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: '2025-03-03',
			endDate: '2025-03-04',
			reason: 'Backdated annual leave HR admin override'
		});
		assert.equal(annualPastHr.success, true);
	});

	test('Submission & approval guards: blocks self-handover, escalates blank supervisor, requires decline reason, preserves stage-1 comment', async () => {
		const hr = seedStaff({
			email: 'hr-guard@agri-experience.com',
			name: 'HR Guard',
			role: 'hr'
		});
		const sup = seedStaff({
			email: 'sup-guard@agri-experience.com',
			name: 'Sup Guard',
			role: 'supervisor'
		});
		const orphanEmp = seedStaff({
			email: 'orphan@agri-experience.com',
			name: 'Orphan Staff',
			role: 'staff',
			supervisorEmail: null,
			supervisorName: null
		});
		const emp = seedStaff({
			email: 'emp-guard@agri-experience.com',
			name: 'Emp Guard',
			role: 'staff',
			supervisorEmail: sup.email,
			supervisorName: sup.name
		});

		// 1. Self-handover must be blocked
		const selfHo = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: '2027-08-02',
			endDate: '2027-08-03',
			reason: 'Self handover test reason',
			handoverEmail: emp.email
		});
		assert.equal(selfHo.success, false);
		assert.match(selfHo.error, /cannot nominate yourself/i);

		// 2. Blank supervisorEmail must escalate to active HR/Admin
		const orphanSub = await submitLeaveApplication(toSessionUser(orphanEmp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: '2027-08-02',
			endDate: '2027-08-03',
			reason: 'Testing blank supervisor escalation fallback'
		});
		assert.equal(orphanSub.success, true);
		const orphanRow = store.leaveApplications.find((a) => a.appId === orphanSub.data.applicationId);
		assert.equal(orphanRow.supervisorEmail, hr.email);

		// 3. Declining without a reason (<5 chars) must be rejected
		const dualSub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: '2027-08-09',
			endDate: '2027-08-18', // > 5 days -> dual-tier
			reason: 'Dual tier comment preservation test'
		});
		assert.equal(dualSub.success, true);
		const emptyDecline = await processApplicationDecision(toSessionUser(sup), dualSub.data.applicationId, 'decline', 'no');
		assert.equal(emptyDecline.success, false);
		assert.match(emptyDecline.error, /minimum 5 characters/i);

		// 4. HR Stage-2 decision must preserve Supervisor Stage-1 endorsement comment
		const st1 = await processApplicationDecision(toSessionUser(sup), dualSub.data.applicationId, 'approve', 'Coverage verified');
		assert.equal(st1.success, true);
		const st2 = await processApplicationDecision(toSessionUser(hr), dualSub.data.applicationId, 'approve', 'Policy checked');
		assert.equal(st2.success, true);
		const finalRow = store.leaveApplications.find((a) => a.appId === dualSub.data.applicationId);
		assert.match(finalRow.comment, /Supervisor Approved: Coverage verified/);
		assert.match(finalRow.comment, /HR Approved: Policy checked/);
	});

	test('updateStaff supports joinDate, eligibleForLeave, and audit-logged balance calibration with mandatory reason', async () => {
		const hr = seedStaff({
			email: 'hr-cal2@agri-experience.com',
			name: 'HR Calibrator',
			role: 'hr'
		});
		const emp = seedStaff({
			email: 'emp-cal2@agri-experience.com',
			name: 'Emp Calibrate',
			role: 'staff',
			accruedYearToDate: '5.250',
			usedYearToDate: '1.000',
			sickUsed: '0.000',
			bfwDays: '0.000',
			compBalance: '0.000'
		});

		// Balance change without reason must fail
		const noReason = await updateStaff(toSessionUser(hr), emp.email, {
			sickUsed: 2
		});
		assert.equal(noReason.success, false);
		assert.match(noReason.error, /calibration reason/i);

		// Balance change with reason succeeds, updates balances + joinDate, and writes CALIBRATE_STAFF_BALANCES audit log
		const ok = await updateStaff(toSessionUser(hr), emp.email, {
			joinDate: '2025-03-01',
			eligibleForLeave: true,
			accruedYearToDate: 10.5,
			usedYearToDate: 2,
			sickUsed: 2,
			bfwDays: 3,
			bfwExpiryDate: '2027-03-28',
			compBalance: 1.5,
			balanceAdjustmentReason: 'Mid-year onboarding balance migration'
		});
		assert.equal(ok.success, true);
		const updated = store.staff.find((s) => s.email === emp.email);
		assert.equal(updated.joinDate, '2025-03-01');
		assert.equal(Number(updated.accruedYearToDate), 10.5);
		assert.equal(Number(updated.availableBalance), 8.5);
		assert.equal(Number(updated.sickUsed), 2);
		assert.equal(Number(updated.bfwDays), 3);
		assert.equal(Number(updated.compBalance), 1.5);
		const calLog = store.auditLogs.find((l) => l.action === 'CALIBRATE_STAFF_BALANCES');
		assert.ok(calLog);
		assert.equal(calLog.detailsJson.reason, 'Mid-year onboarding balance migration');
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

		// Supervisor endorses both Stage 1 -> HR approves first (6 days) -> succeeds
		const sup1 = await processApplicationDecision(toSessionUser(sup), sub1.data.applicationId, 'approve', 'Sup 1');
		assert.equal(sup1.success, true);
		const app1 = await processApplicationDecision(toSessionUser(hr), sub1.data.applicationId, 'approve', 'Approved 1');
		assert.equal(app1.success, true);

		// Supervisor endorses second Stage 1 -> HR approve second (6 days) -> must fail on re-checked borrowing cap (6 + 6 = 12 > 10.5)
		const sup2 = await processApplicationDecision(toSessionUser(sup), sub2.data.applicationId, 'approve', 'Sup 2');
		assert.equal(sup2.success, true);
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
			supervisorEmail: hr.email,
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

	test('Dual-tier HR guard: supervisor and acting supervisor cannot self-finalize pending_hr applications', async () => {
		const sup = seedStaff({
			email: 'sup-tier2@agri-experience.com',
			name: 'Sam Supervisor',
			role: 'supervisor',
			actingSupervisorActive: true,
			actingSupervisorEmail: 'acting-tier2@agri-experience.com',
			actingSupervisorStartDate: addDaysIso(-1),
			actingSupervisorEndDate: addDaysIso(5)
		});
		const acting = seedStaff({
			email: 'acting-tier2@agri-experience.com',
			name: 'Alex Acting',
			role: 'staff'
		});
		const hr = seedStaff({
			email: 'hr-tier2@agri-experience.com',
			name: 'Hannah HR',
			role: 'hr'
		});
		const emp = seedStaff({
			email: 'emp-tier2@agri-experience.com',
			name: 'Eve Employee',
			role: 'staff',
			supervisorEmail: sup.email,
			supervisorName: sup.name,
			accruedYearToDate: '15.000'
		});

		const { startDate, endDate } = nextWeekdayRange(7);
		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Seven day annual leave requiring dual approval'
		});
		assert.equal(sub.success, true);
		const appId = sub.data.applicationId;

		// Stage 1: Primary supervisor endorses -> pending_hr
		const stage1 = await processApplicationDecision(toSessionUser(sup), appId, 'approve', 'Endorsed');
		assert.equal(stage1.success, true);
		assert.equal(stage1.data.approvalStage, 'pending_hr');
		assert.equal(stage1.data.status, LEAVE_STATUS.PENDING);

		// Stage 2 bypass attempt by primary supervisor must fail
		const supBypass = await processApplicationDecision(toSessionUser(sup), appId, 'approve', 'Self-finalizing');
		assert.equal(supBypass.success, false);
		assert.match(supBypass.error, /final HR sign-off/i);

		// Stage 2 bypass attempt by acting supervisor must also fail
		const actingBypass = await processApplicationDecision(toSessionUser(acting), appId, 'approve', 'Acting bypass');
		assert.equal(actingBypass.success, false);
		assert.match(actingBypass.error, /final HR sign-off/i);

		// Application must remain Pending at pending_hr with 0 balance deducted
		const appRow = store.leaveApplications.find((a) => a.appId === appId);
		assert.equal(appRow.status, LEAVE_STATUS.PENDING);
		assert.equal(appRow.approvalStage, 'pending_hr');
		assert.equal(Number(store.staff.find((s) => s.id === emp.id).usedYearToDate), 0);

		// Stage 2 by HR succeeds and finalizes approval
		const stage2 = await processApplicationDecision(toSessionUser(hr), appId, 'approve', 'HR approved');
		assert.equal(stage2.success, true);
		assert.equal(stage2.data.status, LEAVE_STATUS.APPROVED);
	});

	test('getPendingApplications allows staff-role active acting supervisor to view delegated pending apps', async () => {
		const sup = seedStaff({
			email: 'sup-del@agri-experience.com',
			name: 'Sam Supervisor',
			role: 'supervisor',
			actingSupervisorActive: true,
			actingSupervisorEmail: 'delegate-staff@agri-experience.com',
			actingSupervisorStartDate: addDaysIso(-2),
			actingSupervisorEndDate: addDaysIso(5)
		});
		const expiredSup = seedStaff({
			email: 'sup-exp@agri-experience.com',
			name: 'Expired Supervisor',
			role: 'supervisor',
			actingSupervisorActive: true,
			actingSupervisorEmail: 'delegate-staff@agri-experience.com',
			actingSupervisorStartDate: addDaysIso(-10),
			actingSupervisorEndDate: addDaysIso(-3)
		});
		const delegate = seedStaff({
			email: 'delegate-staff@agri-experience.com',
			name: 'Dana Delegate',
			role: 'staff'
		});
		const regularStaff = seedStaff({
			email: 'regular-staff@agri-experience.com',
			name: 'Reg Staff',
			role: 'staff'
		});
		const emp1 = seedStaff({
			email: 'emp-del1@agri-experience.com',
			name: 'Emp One',
			role: 'staff',
			supervisorEmail: sup.email,
			supervisorName: sup.name
		});
		const emp2 = seedStaff({
			email: 'emp-del2@agri-experience.com',
			name: 'Emp Two',
			role: 'staff',
			supervisorEmail: expiredSup.email,
			supervisorName: expiredSup.name
		});

		const { startDate, endDate } = nextWeekdayRange(2);
		const sub1 = await submitLeaveApplication(toSessionUser(emp1), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Leave under active delegation'
		});
		const sub2 = await submitLeaveApplication(toSessionUser(emp2), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Leave under expired delegation'
		});
		assert.equal(sub1.success, true);
		assert.equal(sub2.success, true);

		// Staff-role active acting supervisor sees emp1's pending app, NOT emp2's expired delegation
		const delPending = await getPendingApplications(toSessionUser(delegate));
		assert.equal(delPending.success, true);
		assert.equal(delPending.data.length, 1);
		assert.equal(delPending.data[0].id, sub1.data.applicationId);

		// Non-delegated staff still gets []
		const regPending = await getPendingApplications(toSessionUser(regularStaff));
		assert.equal(regPending.success, true);
		assert.deepEqual(regPending.data, []);
	});

	test('Unpaid Leave deducts 0 from TOIL, BFW, Annual, and Deficit pools on check and approval', async () => {
		assert.equal(LEAVE_TYPES.UNPAID, 'Unpaid Leave');
		const sup = seedStaff({ email: 'sup-unpaid@agri-experience.com', role: 'supervisor' });
		const emp = seedStaff({
			email: 'emp-unpaid@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email,
			compBalance: '2.000',
			bfwDays: '3.000',
			bfwYearEarned: 2028,
			bfwIsExpired: false,
			accruedYearToDate: '5.000',
			usedYearToDate: '0.000'
		});

		const check = await checkLeaveBalance(emp.email, LEAVE_TYPES.UNPAID, 4);
		assert.equal(check.success, true);
		assert.deepEqual(check.data.deductions, {
			annual: 0,
			broughtForward: 0,
			sick: 0,
			compensation: 0
		});
		assert.equal(check.data.willBorrow, 0);

		const { startDate, endDate } = nextWeekdayRange(3);
		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.UNPAID,
			startDate,
			endDate,
			reason: 'Personal unpaid leave request for three days'
		});
		assert.equal(sub.success, true);

		const dec = await processApplicationDecision(toSessionUser(sup), sub.data.applicationId, 'approve', 'Approved');
		assert.equal(dec.success, true);

		const updatedEmp = store.staff.find((s) => s.id === emp.id);
		assert.equal(Number(updatedEmp.compBalance), 2);
		assert.equal(Number(updatedEmp.bfwDays), 3);
		assert.equal(Number(updatedEmp.usedYearToDate), 0);
		assert.equal(Number(updatedEmp.availableBalance), 10.5);
	});

	test('amendLeaveDates enforces 5-day Compassionate cap on newDuration and saveBlackoutPeriod validates dates', async () => {
		const hr = seedStaff({ email: 'hr-cap@agri-experience.com', role: 'hr' });
		const sup = seedStaff({ email: 'sup-cap@agri-experience.com', role: 'supervisor' });
		const emp = seedStaff({
			email: 'emp-cap@agri-experience.com',
			role: 'staff',
			supervisorEmail: sup.email
		});

		// Submit & approve a 4-day Compassionate leave
		const range4 = nextWeekdayRange(4);
		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.COMPASSIONATE,
			startDate: range4.startDate,
			endDate: range4.endDate,
			reason: 'Family bereavement compassionate leave'
		});
		assert.equal(sub.success, true);
		const dec = await processApplicationDecision(toSessionUser(sup), sub.data.applicationId, 'approve', 'Approved');
		assert.equal(dec.success, true);

		// Amending to 6 business days (diff = +2, which is <= 5, but newDuration = 6 > 5) must fail even for HR
		const range6 = nextWeekdayRange(6);
		const badAmend = await amendLeaveDates(
			toSessionUser(hr),
			sub.data.applicationId,
			range6.startDate,
			range6.endDate,
			'Extending beyond 5-day cap'
		);
		assert.equal(badAmend.success, false);
		assert.match(badAmend.error, /Compassionate leave cannot exceed 5 working days/);

		// saveBlackoutPeriod rejects invalid dates and endDate < startDate
		const invalidDateRes = await saveBlackoutPeriod(toSessionUser(hr), {
			name: 'Bad Dates',
			startDate: 'not-a-date',
			endDate: '2026-08-10'
		});
		assert.equal(invalidDateRes.success, false);

		const reversedDateRes = await saveBlackoutPeriod(toSessionUser(hr), {
			name: 'Reversed Dates',
			startDate: '2026-08-15',
			endDate: '2026-08-10'
		});
		assert.equal(reversedDateRes.success, false);
		assert.match(reversedDateRes.error, /End date must be on or after start date/);
	});

	test('API contract shapes: checkTeamLeaveClashes, toggleHandoverTask, getMyHandoverRequests, batchProcessDecisions', async () => {
		const sup = seedStaff({ email: 'sup-shape@agri-experience.com', role: 'supervisor', department: 'Agronomy' });
		const emp = seedStaff({
			email: 'emp-shape@agri-experience.com',
			name: 'Eli Shape',
			role: 'staff',
			department: 'Agronomy',
			supervisorEmail: sup.email
		});
		const colleague = seedStaff({
			email: 'col-shape@agri-experience.com',
			name: 'Cara Colleague',
			role: 'staff',
			department: 'Agronomy',
			supervisorEmail: sup.email
		});

		const { startDate, endDate } = nextWeekdayRange(2);
		const sub = await submitLeaveApplication(toSessionUser(emp), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Testing API response contract shapes',
			handoverEmail: colleague.email,
			handoverName: colleague.name,
			handoverTasks: ['Cover field reports']
		});
		assert.equal(sub.success, true);
		const appId = sub.data.applicationId;

		// 1. checkTeamLeaveClashes returns { clashes, clashCount }
		const clashRes = await checkTeamLeaveClashes('Agronomy', startDate, endDate);
		assert.equal(clashRes.success, true);
		assert.ok(Array.isArray(clashRes.data.clashes));
		assert.equal(clashRes.data.clashCount, 1);
		assert.equal(clashRes.data.clashes[0].id, appId);

		// 2. getMyHandoverRequests includes name & email alongside applicantName & applicantEmail
		const hoRes = await getMyHandoverRequests(toSessionUser(colleague));
		assert.equal(hoRes.success, true);
		assert.equal(hoRes.data.length, 1);
		assert.equal(hoRes.data[0].name, emp.name);
		assert.equal(hoRes.data[0].email, emp.email);
		assert.equal(hoRes.data[0].applicantName, emp.name);
		assert.equal(hoRes.data[0].applicantEmail, emp.email);

		// 3. toggleHandoverTask returns handoverTasks alongside tasks
		const taskId = hoRes.data[0].handoverTasks[0].id;
		const toggleRes = await toggleHandoverTask(toSessionUser(colleague), appId, taskId, true);
		assert.equal(toggleRes.success, true);
		assert.ok(Array.isArray(toggleRes.data.handoverTasks));
		assert.equal(toggleRes.data.handoverTasks[0].completed, true);
		assert.deepEqual(toggleRes.data.handoverTasks, toggleRes.data.tasks);

		// 4. batchProcessDecisions returns processed & clear error when succeeded === 0
		const failBatch = await batchProcessDecisions(toSessionUser(colleague), [
			{ appId, decision: 'approve', comment: 'Unauthorized' }
		]);
		assert.equal(failBatch.success, false);
		assert.ok(failBatch.error && failBatch.error.length > 0);
		assert.equal(failBatch.data.processed, 0);
		assert.equal(failBatch.data.succeeded, 0);
		assert.equal(failBatch.data.failed, 1);

		const okBatch = await batchProcessDecisions(toSessionUser(sup), [
			{ appId, decision: 'approve', comment: 'Batch OK' }
		]);
		assert.equal(okBatch.success, true);
		assert.equal(okBatch.data.processed, 1);
		assert.equal(okBatch.data.succeeded, 1);
		assert.equal(okBatch.data.failed, 0);
	});

	test('getTeamAvailability returns monthly Staff x Day matrix with holidays, leaves, handovers, and 2+ dept overlaps', async () => {
		const hrUser = seedStaff({
			id: 230,
			email: 'hrwall@agri-experience.com',
			name: 'HR Wall',
			role: 'hr',
			department: 'HR'
		});
		const s1 = seedStaff({
			id: 231,
			email: 'agro1@agri-experience.com',
			name: 'Alice Agro',
			role: 'staff',
			department: 'Agronomy'
		});
		const s2 = seedStaff({
			id: 232,
			email: 'agro2@agri-experience.com',
			name: 'Bob Agro',
			role: 'staff',
			department: 'Agronomy'
		});
		const s3 = seedStaff({
			id: 233,
			email: 'cover@agri-experience.com',
			name: 'Carol Cover',
			role: 'staff',
			department: 'Operations'
		});

		store.leaveApplications.push(
			{
				id: nextId++,
				appId: 'APP-WC-1',
				email: s1.email,
				name: s1.name,
				department: 'Agronomy',
				role: 'staff',
				leaveType: LEAVE_TYPES.ANNUAL,
				leaveMode: 'Daily',
				startDate: '2026-12-14',
				endDate: '2026-12-15',
				duration: '2.000',
				calendarDays: 2,
				reason: 'Break',
				status: LEAVE_STATUS.APPROVED,
				handoverEmail: s3.email,
				handoverName: s3.name,
				handoverStatus: 'Accepted',
				handoverTasksJson: [],
				requiresDualApproval: false
			},
			{
				id: nextId++,
				appId: 'APP-WC-2',
				email: s2.email,
				name: s2.name,
				department: 'Agronomy',
				role: 'staff',
				leaveType: LEAVE_TYPES.SICK,
				leaveMode: 'Daily',
				startDate: '2026-12-14',
				endDate: '2026-12-14',
				duration: '1.000',
				calendarDays: 1,
				reason: 'Checkup',
				status: LEAVE_STATUS.PENDING,
				handoverStatus: 'Not Required',
				handoverTasksJson: [],
				requiresDualApproval: false
			}
		);

		const res = await getTeamAvailability(toSessionUser(hrUser), {
			year: 2026,
			month: 12,
			scope: 'hr'
		});
		assert.equal(res.success, true);
		assert.equal(res.data.daysInMonth, 31);
		assert.ok(res.data.holidays.some((h) => h.date === '2026-12-25'));

		const row1 = res.data.matrix.find((r) => r.email === s1.email);
		const row2 = res.data.matrix.find((r) => r.email === s2.email);
		const row3 = res.data.matrix.find((r) => r.email === s3.email);
		assert.equal(row1.days[13].status, 'leave');
		assert.equal(row1.days[13].code, 'AN');
		assert.equal(row1.days[24].status, 'holiday');
		assert.equal(row2.days[13].status, 'pending');
		assert.equal(row3.days[13].status, 'handover');

		const overlap14 = res.data.deptOverlaps.find((o) => o.day === 14);
		assert.ok(overlap14);
		assert.equal(overlap14.conflicts[0].department, 'Agronomy');
		assert.equal(overlap14.conflicts[0].count, 2);
	});

	test('processMonthlyAccrual blocks January accrual before Year-End Rollover and succeeds after rollover', async () => {
		const janDate = new Date(2027, 0, 2); // Jan 2, 2027
		const emp = seedStaff({
			id: 240,
			email: 'jan-guard@agri-experience.com',
			accruedYearToDate: '21.000',
			usedYearToDate: '5.000',
			availableBalance: '16.000',
			totalAccruedSinceJoin: '21.000',
			lastAccrualDate: '2026-12-01',
			nextAccrualDate: '2027-01-01'
		});

		// Without 2026 rollover log, January 2027 accrual must be blocked without mutating balances
		const blocked = await processMonthlyAccrual('admin@agri-experience.com', janDate);
		assert.equal(blocked.success, false);
		assert.match(blocked.error, /Year-End Rollover for 2026 must be completed before running January 2027 monthly accrual/);
		assert.equal(emp.accruedYearToDate, '21.000');
		assert.equal(emp.availableBalance, '16.000');
		assert.equal(emp.lastAccrualDate, '2026-12-01');

		// Once 2026 -> 2027 Year-End Rollover runs, January 2027 accrual succeeds cleanly
		const rollover = await processYearEndRollover('admin@agri-experience.com', 2027);
		assert.equal(rollover.success, true);
		assert.equal(emp.bfwDays, '16.000');
		assert.equal(emp.accruedYearToDate, '0.000');

		const allowed = await processMonthlyAccrual('admin@agri-experience.com', janDate);
		assert.equal(allowed.success, true);
		assert.equal(allowed.data.processedCount, 1);
		assert.equal(emp.accruedYearToDate, '1.750');
		assert.equal(emp.availableBalance, '1.750');
		assert.equal(emp.lastAccrualDate, '2027-01-01');
		assert.equal(emp.nextAccrualDate, '2027-02-01');
	});

	test('getDashboardData filters upcoming holidays before slicing so December holidays (Christmas Day, Boxing Day) are never chopped off', async () => {
		const emp = seedStaff({
			id: 241,
			email: 'holidays-check@agri-experience.com',
			role: 'staff'
		});
		const year = new Date().getFullYear();
		const allRes = await getGazettedHolidays();
		assert.equal(allRes.success, true);
		const allNames = allRes.data.map((h) => h.name);
		assert.ok(allNames.includes('Christmas Day'), 'getGazettedHolidays must include Christmas Day');
		assert.ok(allNames.includes('Boxing Day'), 'getGazettedHolidays must include Boxing Day');

		const dashRes = await getDashboardData(toSessionUser(emp));
		assert.equal(dashRes.success, true);
		const todayStr = formatLocalDate(new Date());
		const upcoming = dashRes.data.upcomingHolidays;
		assert.ok(upcoming.every((h) => h.date >= todayStr), 'upcomingHolidays must only contain today or future dates');
		if (todayStr <= `${year}-12-25`) {
			assert.ok(
				upcoming.some((h) => h.name === 'Christmas Day' && h.date === `${year}-12-25`),
				'Christmas Day must appear in upcomingHolidays on or before Dec 25'
			);
		}
		if (todayStr <= `${year}-12-26`) {
			assert.ok(
				upcoming.some((h) => h.name === 'Boxing Day' && h.date === `${year}-12-26`),
				'Boxing Day must appear in upcomingHolidays on or before Dec 26'
			);
		}
	});

	test('Separation-of-duties guard: HR/Admin cannot self-approve leave or TOIL when another HR/Admin is active, but sole admin can act', async () => {
		const hr1 = seedStaff({
			id: 250,
			email: 'hr1@agri-experience.com',
			name: 'HR One',
			role: 'hr',
			department: 'HR',
			supervisorEmail: 'hr2@agri-experience.com',
			supervisorName: 'HR Two'
		});
		const hr2 = seedStaff({
			id: 251,
			email: 'hr2@agri-experience.com',
			name: 'HR Two',
			role: 'admin',
			department: 'Executive',
			supervisorEmail: 'hr1@agri-experience.com',
			supervisorName: 'HR One'
		});

		const { startDate, endDate } = nextWeekdayRange(2, 14);
		const submitRes = await submitLeaveApplication(toSessionUser(hr1), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Personal annual leave request for family event'
		});
		assert.equal(submitRes.success, true);
		const appId = submitRes.data.applicationId;

		// HR1 cannot approve or decline their own leave application while HR2 is active
		const selfApprove = await processApplicationDecision(toSessionUser(hr1), appId, 'approve', 'self');
		assert.equal(selfApprove.success, false);
		assert.match(selfApprove.error, /Separation of duties/);

		const selfDecline = await processApplicationDecision(toSessionUser(hr1), appId, 'decline', 'self');
		assert.equal(selfDecline.success, false);
		assert.match(selfDecline.error, /Separation of duties/);

		// Peer HR2 CAN approve HR1's leave application
		const peerApprove = await processApplicationDecision(toSessionUser(hr2), appId, 'approve', 'Peer approved');
		assert.equal(peerApprove.success, true);
		assert.equal(peerApprove.data.status, LEAVE_STATUS.APPROVED);

		// Same separation-of-duties guard for TOIL claims
		const toilRes = await submitCompensationClaim(toSessionUser(hr1), {
			dateWorked: addDaysIso(-3),
			hoursWorked: 8,
			reason: 'Weekend field audit coverage'
		});
		assert.equal(toilRes.success, true);
		const claimId = toilRes.data.claimId;

		const selfToil = await processCompensationClaim(toSessionUser(hr1), claimId, 'approve', 'self');
		assert.equal(selfToil.success, false);
		assert.match(selfToil.error, /Separation of duties/);

		// Deactivate HR2 so HR1 is the sole active HR/Admin -> single-admin fallback allows processing
		hr2.active = false;
		const soleAdminToil = await processCompensationClaim(toSessionUser(hr1), claimId, 'approve', 'Sole admin fallback');
		assert.equal(soleAdminToil.success, true);
		assert.equal(soleAdminToil.data.status, LEAVE_STATUS.APPROVED);

		// Sole admin can also process their own leave application without deadlocking
		const range2 = nextWeekdayRange(2, 28);
		const submitRes2 = await submitLeaveApplication(toSessionUser(hr1), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: range2.startDate,
			endDate: range2.endDate,
			reason: 'Second leave request while sole active admin'
		});
		assert.equal(submitRes2.success, true);
		const soleAdminLeave = await processApplicationDecision(
			toSessionUser(hr1),
			submitRes2.data.applicationId,
			'approve',
			'Sole admin fallback'
		);
		assert.equal(soleAdminLeave.success, true);
		assert.equal(soleAdminLeave.data.status, LEAVE_STATUS.APPROVED);
	});

	test('Dynamic escalation fallback: self-supervision resolves to active peer HR/Admin or configured escalation_supervisor_email instead of hardcoded jayne', async () => {
		const selfSup = seedStaff({
			id: 260,
			email: 'director@agri-experience.com',
			name: 'Director Self',
			role: 'admin',
			department: 'Executive',
			supervisorEmail: 'director@agri-experience.com',
			supervisorName: 'Director Self'
		});
		const peerHr = seedStaff({
			id: 261,
			email: 'peer-hr@agri-experience.com',
			name: 'Peer HR Reviewer',
			role: 'hr',
			department: 'HR'
		});
		const configuredEsc = seedStaff({
			id: 262,
			email: 'board-chair@agri-experience.com',
			name: 'Board Chair',
			role: 'supervisor',
			department: 'Board'
		});

		// Without system_config override, resolves to active peer HR/Admin (NOT jayne@agri-experience.com)
		const { startDate, endDate } = nextWeekdayRange(2, 14);
		const leaveRes = await submitLeaveApplication(toSessionUser(selfSup), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate,
			endDate,
			reason: 'Executive annual leave testing dynamic escalation'
		});
		assert.equal(leaveRes.success, true);
		const savedApp = store.leaveApplications.find((a) => a.appId === leaveRes.data.applicationId);
		assert.equal(savedApp.supervisorEmail, peerHr.email);
		assert.equal(savedApp.supervisorName, peerHr.name);
		assert.notEqual(savedApp.supervisorEmail, 'jayne@agri-experience.com');

		// With system_config escalation_supervisor_email configured, resolves to configured active staff
		store.systemConfig.push({
			id: nextId++,
			configKey: 'escalation_supervisor_email',
			configValue: configuredEsc.email,
			updatedBy: 'admin@agri-experience.com'
		});
		const resolved = await resolveEscalationSupervisor(mockDb, selfSup.email);
		assert.deepEqual(resolved, { email: configuredEsc.email, name: configuredEsc.name });

		const toilRes = await submitCompensationClaim(toSessionUser(selfSup), {
			dateWorked: addDaysIso(-2),
			hoursWorked: 8,
			reason: 'Weekend board prep work'
		});
		assert.equal(toilRes.success, true);
		const savedClaim = store.compensationClaims.find((c) => c.claimId === toilRes.data.claimId);
		assert.equal(savedClaim.supervisorEmail, configuredEsc.email);
		assert.notEqual(savedClaim.supervisorEmail, 'jayne@agri-experience.com');
	});

	test('getAllApplications and exportApplicationsCsv support year-scoped filtering', async () => {
		const hr = seedStaff({
			id: 270,
			email: 'reports-hr@agri-experience.com',
			name: 'Reports HR',
			role: 'hr',
			department: 'HR'
		});
		store.leaveApplications.push(
			{
				id: nextId++,
				appId: 'APP-YR-2024',
				email: 'a@agri-experience.com',
				name: 'Alice',
				department: 'Operations',
				role: 'staff',
				leaveType: LEAVE_TYPES.ANNUAL,
				leaveMode: 'Daily',
				startDate: '2024-06-10',
				endDate: '2024-06-12',
				duration: '3.000',
				calendarDays: 3,
				reason: '2024 leave',
				status: LEAVE_STATUS.APPROVED,
				dateApplied: '2024-06-01',
				createdAt: new Date('2024-06-01T08:00:00Z')
			},
			{
				id: nextId++,
				appId: 'APP-YR-2025',
				email: 'b@agri-experience.com',
				name: 'Bob',
				department: 'Agronomy',
				role: 'staff',
				leaveType: LEAVE_TYPES.ANNUAL,
				leaveMode: 'Daily',
				startDate: '2025-03-10',
				endDate: '2025-03-14',
				duration: '5.000',
				calendarDays: 5,
				reason: '2025 leave',
				status: LEAVE_STATUS.APPROVED,
				dateApplied: '2025-03-01',
				createdAt: new Date('2025-03-01T08:00:00Z')
			},
			{
				id: nextId++,
				appId: 'APP-YR-2025-NULLSTART',
				email: 'c@agri-experience.com',
				name: 'Carol',
				department: 'Agronomy',
				role: 'staff',
				leaveType: LEAVE_TYPES.SICK,
				leaveMode: 'Daily',
				startDate: null,
				endDate: null,
				duration: '1.000',
				calendarDays: 1,
				reason: 'Legacy row with null startDate',
				status: LEAVE_STATUS.APPROVED,
				dateApplied: '2025-08-15',
				createdAt: new Date('2025-08-15T08:00:00Z')
			}
		);

		const res2024 = await getAllApplications({ year: 2024 });
		assert.equal(res2024.success, true);
		assert.deepEqual(
			res2024.data.map((a) => a.id),
			['APP-YR-2024']
		);

		// Also verify 2-arg (user, filters) overload works identically
		const res2025 = await getAllApplications(toSessionUser(hr), { year: 2025 });
		assert.equal(res2025.success, true);
		assert.deepEqual(
			res2025.data.map((a) => a.id).sort(),
			['APP-YR-2025', 'APP-YR-2025-NULLSTART']
		);

		const csv2024 = await exportApplicationsCsv(toSessionUser(hr), { year: 2024 });
		assert.ok(csv2024.includes('APP-YR-2024'));
		assert.ok(!csv2024.includes('APP-YR-2025'));
	});

	test('askLeaveAssistant injects Kenya local date and compact pending queue items without leaking private reason prose', async () => {
		resetGeminiModelCacheForTest();
		const hr = seedStaff({
			id: 280,
			email: 'ai-hr@agri-experience.com',
			name: 'AI HR',
			role: 'hr',
			department: 'HR'
		});
		store.leaveApplications.push({
			id: nextId++,
			appId: 'APP-AI-QUEUE-1',
			email: 'staff@agri-experience.com',
			name: 'Staff Member',
			department: 'Operations',
			role: 'staff',
			leaveType: LEAVE_TYPES.SICK,
			leaveMode: 'Daily',
			startDate: '2026-07-06',
			endDate: '2026-07-07',
			duration: '2.000',
			calendarDays: 2,
			reason: 'PRIVATE_MEDICAL_DIAGNOSIS_SECRET',
			status: LEAVE_STATUS.PENDING,
			approvalStage: 'pending_hr',
			handoverStatus: 'Accepted',
			createdAt: new Date()
		});

		let capturedSystemPrompt = '';
		const mockFetch = async (url, init) => {
			if (String(url).includes('/models?key=')) {
				return {
					ok: true,
					json: async () => ({
						models: [{ name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] }]
					})
				};
			}
			const body = JSON.parse(init.body);
			capturedSystemPrompt = body.system_instruction.parts[0].text;
			return {
				ok: true,
				json: async () => ({
					candidates: [{ content: { parts: [{ text: '- **Pending Queue:** 1 item' }] } }]
				})
			};
		};

		const res = await askLeaveAssistant(toSessionUser(hr), 'What requests are pending?', [], {
			fetchImpl: mockFetch,
			apiKeyOverride: 'test-key',
			configOverride: { feature_ai_assistant: 'true' },
			now: () => new Date(2026, 6, 1, 10, 0, 0).getTime()
		});
		assert.equal(res.success, true);
		assert.ok(capturedSystemPrompt.includes('Current Date (Kenya Local): 2026-07-01'));
		assert.ok(capturedSystemPrompt.includes('APP-AI-QUEUE-1'));
		assert.ok(
			!capturedSystemPrompt.includes('PRIVATE_MEDICAL_DIAGNOSIS_SECRET'),
			'Team/HR pending queue context must omit private reason prose'
		);
	});

	test('resetStaffPassword updates passwordHash, enforces mustChangePassword, revokes active sessions, and logs RESET_STAFF_PASSWORD without plaintext password', async () => {
		const hr = seedStaff({
			id: 290,
			email: 'hr-reset@agri-experience.com',
			name: 'HR Officer',
			role: 'hr',
			department: 'HR'
		});
		const target = seedStaff({
			id: 291,
			email: 'staff-reset@agri-experience.com',
			name: 'Target Staff',
			role: 'staff',
			department: 'Operations',
			passwordHash: await hashPassword('OldPassword123!'),
			mustChangePassword: false
		});
		const bystander = seedStaff({
			id: 292,
			email: 'other-staff@agri-experience.com',
			name: 'Other Staff',
			role: 'staff',
			department: 'Operations'
		});

		const futureExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
		store.sessions.push(
			{ id: nextId++, sessionToken: 'tok-target-1', staffId: target.id, expiresAt: futureExpiry },
			{ id: nextId++, sessionToken: 'tok-target-2', staffId: target.id, expiresAt: futureExpiry },
			{ id: nextId++, sessionToken: 'tok-other-1', staffId: bystander.id, expiresAt: futureExpiry }
		);

		const res = await resetStaffPassword(toSessionUser(hr), 'STAFF-RESET@agri-experience.com');
		assert.equal(res.success, true);
		assert.equal(res.data.email, target.email);
		assert.equal(typeof res.data.temporaryPassword, 'string');
		assert.ok(res.data.temporaryPassword.length >= 12);

		const updated = store.staff.find((s) => s.id === target.id);
		assert.equal(updated.mustChangePassword, true);
		assert.equal(await verifyPassword(res.data.temporaryPassword, updated.passwordHash), true);
		assert.equal(await verifyPassword('OldPassword123!', updated.passwordHash), false);

		// Target's active sessions must be revoked while bystander's session remains intact
		assert.equal(store.sessions.filter((s) => s.staffId === target.id).length, 0);
		assert.equal(store.sessions.filter((s) => s.staffId === bystander.id).length, 1);

		// Audit log must record RESET_STAFF_PASSWORD without ever storing the plaintext temporary password
		const resetLog = store.auditLogs.find((l) => l.action === 'RESET_STAFF_PASSWORD');
		assert.ok(resetLog, 'Expected RESET_STAFF_PASSWORD audit log');
		assert.equal(resetLog.performedBy, hr.email);
		assert.equal(resetLog.detailsJson.targetEmail, target.email);
		assert.ok(
			!JSON.stringify(resetLog).includes(res.data.temporaryPassword),
			'Audit log must never contain plaintext temporary password'
		);

		// Also verify changeUserPassword writes CHANGE_PASSWORD audit log without plaintext password
		const chgRes = await changeUserPassword(target.id, res.data.temporaryPassword, 'BrandNewSecret!2026');
		assert.equal(chgRes.success, true);
		const chgLog = store.auditLogs.find((l) => l.action === 'CHANGE_PASSWORD');
		assert.ok(chgLog, 'Expected CHANGE_PASSWORD audit log');
		assert.equal(chgLog.performedBy, target.email);
		assert.ok(!JSON.stringify(chgLog).includes('BrandNewSecret!2026'));
		assert.ok(!JSON.stringify(chgLog).includes(res.data.temporaryPassword));
	});

	test('resetStaffPassword blocks HR from resetting an Admin account password while allowing Admin to reset Admin', async () => {
		const hr = seedStaff({
			id: 295,
			email: 'hr-guard@agri-experience.com',
			name: 'HR Guard',
			role: 'hr',
			department: 'HR'
		});
		const admin1 = seedStaff({
			id: 296,
			email: 'admin1@agri-experience.com',
			name: 'Admin One',
			role: 'admin',
			department: 'Administration',
			passwordHash: 'original-admin-hash',
			mustChangePassword: false
		});
		const admin2 = seedStaff({
			id: 297,
			email: 'admin2@agri-experience.com',
			name: 'Admin Two',
			role: 'admin',
			department: 'Administration'
		});

		const futureExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
		store.sessions.push({
			id: nextId++,
			sessionToken: 'tok-admin1',
			staffId: admin1.id,
			expiresAt: futureExpiry
		});

		const blocked = await resetStaffPassword(toSessionUser(hr), admin1.email, 'NewAdminPass123!');
		assert.equal(blocked.success, false);
		assert.match(blocked.error, /Only System Administrators can reset another Administrator's password/i);
		assert.equal(store.staff.find((s) => s.id === admin1.id).passwordHash, 'original-admin-hash');
		assert.equal(store.sessions.filter((s) => s.staffId === admin1.id).length, 1);

		// Short custom password is rejected even for Admin
		const tooShort = await resetStaffPassword(toSessionUser(admin2), admin1.email, 'short');
		assert.equal(tooShort.success, false);
		assert.match(tooShort.error, /at least 8 characters/i);

		// Admin resetting another Admin succeeds
		const allowed = await resetStaffPassword(toSessionUser(admin2), admin1.email, 'ValidAdminReset#2026');
		assert.equal(allowed.success, true);
		assert.equal(allowed.data.temporaryPassword, 'ValidAdminReset#2026');
		assert.equal(store.sessions.filter((s) => s.staffId === admin1.id).length, 0);
	});

	test('clearSystemData enforces Super Admin, exact phrase, and password verification before wiping', async () => {
		const superPwHash = await hashPassword('SuperSecret#2026');
		const otherPwHash = await hashPassword('OtherAdmin#2026');
		const prevSuperEnv = process.env.SUPER_ADMIN_EMAIL;
		process.env.SUPER_ADMIN_EMAIL = 'super@agri-experience.com';

		try {
			const superAdmin = seedStaff({
				id: 310,
				email: 'super@agri-experience.com',
				name: 'System Super Admin',
				role: 'admin',
				passwordHash: superPwHash
			});
			const otherAdmin = seedStaff({
				id: 311,
				email: 'other-admin@agri-experience.com',
				name: 'Secondary Admin',
				role: 'admin',
				passwordHash: otherPwHash
			});
			const staffUser = seedStaff({
				id: 312,
				email: 'employee@agri-experience.com',
				name: 'Regular Staff',
				role: 'staff'
			});

			// Non-super-admin (even secondary admin) is rejected
			const blockedSecondary = await clearSystemData(toSessionUser(otherAdmin), {
				confirmationPhrase: 'CLEAR ALL DATA',
				currentPassword: 'OtherAdmin#2026'
			});
			assert.equal(blockedSecondary.success, false);
			assert.match(blockedSecondary.error, /Super Admin/i);

			// Wrong confirmation phrase is rejected
			const badPhrase = await clearSystemData(toSessionUser(superAdmin), {
				confirmationPhrase: 'clear all data',
				currentPassword: 'SuperSecret#2026'
			});
			assert.equal(badPhrase.success, false);
			assert.match(badPhrase.error, /CLEAR ALL DATA/);

			// Wrong password is rejected
			const badPw = await clearSystemData(toSessionUser(superAdmin), {
				confirmationPhrase: 'CLEAR ALL DATA',
				currentPassword: 'WrongPassword!'
			});
			assert.equal(badPw.success, false);
			assert.match(badPw.error, /password is incorrect/i);

			// Nothing was deleted
			assert.equal(store.staff.length, 3);
			assert.ok(store.staff.some((s) => s.id === staffUser.id));
		} finally {
			if (prevSuperEnv === undefined) delete process.env.SUPER_ADMIN_EMAIL;
			else process.env.SUPER_ADMIN_EMAIL = prevSuperEnv;
		}
	});

	test('clearSystemData wipes all transactional and other staff data while preserving Super Admin, active session, system_config, and gazetted_holidays', async () => {
		const superPwHash = await hashPassword('SuperSecret#2026');
		const prevSuperEnv = process.env.SUPER_ADMIN_EMAIL;
		process.env.SUPER_ADMIN_EMAIL = 'super@agri-experience.com';

		try {
			const superAdmin = seedStaff({
				id: 320,
				email: 'super@agri-experience.com',
				name: 'System Super Admin',
				role: 'admin',
				passwordHash: superPwHash,
				accruedYearToDate: '12.250',
				usedYearToDate: '4.000',
				availableBalance: '8.250',
				bfwDays: '5.000',
				compBalance: '2.000',
				sickUsed: '1.000'
			});
			const emp = seedStaff({
				id: 321,
				email: 'emp-wipe@agri-experience.com',
				name: 'Employee To Clear',
				role: 'staff'
			});

			const futureExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
			store.sessions.push(
				{ id: nextId++, sessionToken: 'super-tok', staffId: superAdmin.id, expiresAt: futureExpiry },
				{ id: nextId++, sessionToken: 'emp-tok', staffId: emp.id, expiresAt: futureExpiry }
			);
			store.leaveApplications.push({
				id: nextId++,
				appId: 'APP-WIPE-1',
				email: emp.email,
				name: emp.name,
				department: 'Operations',
				role: 'staff',
				leaveType: LEAVE_TYPES.ANNUAL,
				leaveMode: 'Daily',
				startDate: '2026-07-01',
				endDate: '2026-07-03',
				duration: '3.000',
				calendarDays: 3,
				reason: 'Test wipe',
				status: LEAVE_STATUS.APPROVED
			});
			store.compensationClaims.push({
				id: nextId++,
				claimId: 'TOIL-WIPE-1',
				staffId: emp.id,
				email: emp.email,
				name: emp.name,
				department: 'Operations',
				dateWorked: '2026-06-14',
				hoursWorked: '8.000',
				daysEarned: '1.000',
				reason: 'Weekend',
				status: 'Pending'
			});
			store.compensationAwards.push({
				id: nextId++,
				awardId: 'AWD-WIPE-1',
				staffId: emp.id,
				email: emp.email,
				awardDate: '2026-06-15',
				days: '1.000',
				reason: 'Award',
				awardedBy: superAdmin.email
			});
			store.blackoutPeriods.push({
				id: nextId++,
				periodId: 'BP-WIPE-1',
				name: 'Q4 Freeze',
				department: 'All',
				startDate: '2026-12-01',
				endDate: '2026-12-15',
				severity: 'warning',
				minimumStaffing: 2
			});
			store.annualResetLogs.push({
				id: nextId++,
				sourceYear: 2025,
				targetYear: 2026,
				easterDate: '2026-04-05',
				performedBy: superAdmin.email,
				processedCount: 2
			});
			store.systemConfig.push({
				id: nextId++,
				configKey: 'feature_ai_assistant',
				configValue: 'true',
				updatedBy: superAdmin.email
			});
			store.gazettedHolidays.push({
				id: nextId++,
				holidayId: 'HOL-KEEP-1',
				name: 'Eid al-Fitr',
				holidayDate: '2026-03-20',
				isRecurring: false,
				addedBy: superAdmin.email
			});

			const res = await clearSystemData(toSessionUser(superAdmin), {
				confirmationPhrase: 'CLEAR ALL DATA',
				currentPassword: 'SuperSecret#2026'
			});
			assert.equal(res.success, true);
			assert.equal(res.data.preservedSuperAdmin, superAdmin.email);

			// Only super admin remains in staff, with counters reset
			assert.equal(store.staff.length, 1);
			assert.equal(store.staff[0].email, superAdmin.email);
			assert.equal(store.staff[0].accruedYearToDate, '0.000');
			assert.equal(store.staff[0].availableBalance, '0.000');
			assert.equal(store.staff[0].bfwDays, '0.000');
			assert.equal(store.staff[0].compBalance, '0.000');
			assert.equal(store.staff[0].sickUsed, '0.000');

			// Super admin session preserved; other staff sessions removed
			assert.equal(store.sessions.length, 1);
			assert.equal(store.sessions[0].staffId, superAdmin.id);

			// All transactional tables cleared
			assert.equal(store.leaveApplications.length, 0);
			assert.equal(store.compensationClaims.length, 0);
			assert.equal(store.compensationAwards.length, 0);
			assert.equal(store.blackoutPeriods.length, 0);
			assert.equal(store.annualResetLogs.length, 0);

			// Preserved tables untouched
			assert.equal(store.systemConfig.length, 1);
			assert.equal(store.gazettedHolidays.length, 1);
			assert.equal(store.gazettedHolidays[0].holidayId, 'HOL-KEEP-1');

			// Fresh CLEAR_SYSTEM_DATA audit log recorded
			assert.equal(store.auditLogs.length, 1);
			assert.equal(store.auditLogs[0].action, 'CLEAR_SYSTEM_DATA');
		} finally {
			if (prevSuperEnv === undefined) delete process.env.SUPER_ADMIN_EMAIL;
			else process.env.SUPER_ADMIN_EMAIL = prevSuperEnv;
		}
	});

	test('Strict leave approval scoping: Super Admin and HR cannot see or approve Stage 1 requests for non-direct reports, and only HR can sign off Stage 2 (pending_hr)', async () => {
		const superAdmin = seedStaff({
			id: 400,
			email: 'admin@agri-experience.com',
			name: 'System Super Admin',
			role: 'admin',
			department: 'Administration',
			supervisorEmail: null,
			supervisorName: null
		});
		const hrUser = seedStaff({
			id: 401,
			email: 'hr@agri-experience.com',
			name: 'HR Manager',
			role: 'hr',
			department: 'HR',
			supervisorEmail: 'admin@agri-experience.com',
			supervisorName: 'System Super Admin'
		});
		const supA = seedStaff({
			id: 402,
			email: 'sup.a@agri-experience.com',
			name: 'Supervisor A',
			role: 'supervisor',
			department: 'Field Ops',
			supervisorEmail: 'admin@agri-experience.com',
			supervisorName: 'System Super Admin'
		});
		const staffUnderSupA = seedStaff({
			id: 403,
			email: 'alice@agri-experience.com',
			name: 'Alice Field',
			role: 'staff',
			department: 'Field Ops',
			supervisorEmail: 'sup.a@agri-experience.com',
			supervisorName: 'Supervisor A',
			accruedYearToDate: '15.000',
			availableBalance: '15.000'
		});
		const staffUnderAdmin = seedStaff({
			id: 404,
			email: 'bob@agri-experience.com',
			name: 'Bob Direct',
			role: 'staff',
			department: 'Administration',
			supervisorEmail: 'admin@agri-experience.com',
			supervisorName: 'System Super Admin',
			accruedYearToDate: '15.000',
			availableBalance: '15.000'
		});

		// 1. Alice (under Sup A) submits a 7-day dual-approval leave request
		const range1 = nextWeekdayRange(7, 10);
		const aliceSub = await submitLeaveApplication(toSessionUser(staffUnderSupA), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: range1.startDate,
			endDate: range1.endDate,
			reason: 'Family holiday trip'
		});
		assert.equal(aliceSub.success, true);
		const aliceAppId = aliceSub.data.applicationId;

		// 2. Bob (under Super Admin) submits a 7-day dual-approval leave request
		const range2 = nextWeekdayRange(7, 25);
		const bobSub = await submitLeaveApplication(toSessionUser(staffUnderAdmin), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: range2.startDate,
			endDate: range2.endDate,
			reason: 'Annual rest period'
		});
		assert.equal(bobSub.success, true);
		const bobAppId = bobSub.data.applicationId;

		// Queue visibility at Stage 1:
		// - Super Admin sees ONLY Bob's request (not Alice's)
		const adminQueue = await getPendingApplications(toSessionUser(superAdmin));
		assert.equal(adminQueue.success, true);
		assert.deepEqual(
			adminQueue.data.map((a) => a.id),
			[bobAppId]
		);

		// - HR sees NEITHER at Stage 1 (neither Alice nor Bob reports to HR)
		const hrQueue1 = await getPendingApplications(toSessionUser(hrUser));
		assert.equal(hrQueue1.success, true);
		assert.deepEqual(hrQueue1.data, []);

		// - Supervisor A sees ONLY Alice's request
		const supAQueue = await getPendingApplications(toSessionUser(supA));
		assert.equal(supAQueue.success, true);
		assert.deepEqual(
			supAQueue.data.map((a) => a.id),
			[aliceAppId]
		);

		// Stage 1 authorization:
		// - Super Admin CANNOT approve or decline Alice's request
		const adminBypassAlice = await processApplicationDecision(
			toSessionUser(superAdmin),
			aliceAppId,
			'approve',
			'Attempting bypass'
		);
		assert.equal(adminBypassAlice.success, false);
		assert.match(adminBypassAlice.error, /assigned supervisor/i);

		// - HR CANNOT approve or decline Alice's request at Stage 1
		const hrBypassAlice = await processApplicationDecision(
			toSessionUser(hrUser),
			aliceAppId,
			'approve',
			'Attempting Stage 1 bypass'
		);
		assert.equal(hrBypassAlice.success, false);
		assert.match(hrBypassAlice.error, /assigned supervisor/i);

		// - Super Admin CAN endorse Bob's dual-approval request at Stage 1, and it MUST forward to pending_hr (not skip HR)
		const adminEndorseBob = await processApplicationDecision(
			toSessionUser(superAdmin),
			bobAppId,
			'approve',
			'Direct supervisor endorsed'
		);
		assert.equal(adminEndorseBob.success, true);
		assert.equal(adminEndorseBob.data.status, LEAVE_STATUS.PENDING);
		assert.equal(adminEndorseBob.data.approvalStage, 'pending_hr');

		// - Supervisor A endorses Alice's request -> moves to pending_hr
		const supAEndorseAlice = await processApplicationDecision(
			toSessionUser(supA),
			aliceAppId,
			'approve',
			'Coverage arranged'
		);
		assert.equal(supAEndorseAlice.success, true);
		assert.equal(supAEndorseAlice.data.approvalStage, 'pending_hr');

		// Stage 2 (pending_hr) authorization & visibility:
		// - Super Admin CANNOT see or finalize pending_hr applications
		const adminQueueStage2 = await getPendingApplications(toSessionUser(superAdmin));
		assert.deepEqual(adminQueueStage2.data, []);

		const adminFinalizeAlice = await processApplicationDecision(
			toSessionUser(superAdmin),
			aliceAppId,
			'approve',
			'Trying Stage 2 as admin'
		);
		assert.equal(adminFinalizeAlice.success, false);
		assert.match(adminFinalizeAlice.error, /HR/i);

		const adminFinalizeBob = await processApplicationDecision(
			toSessionUser(superAdmin),
			bobAppId,
			'approve',
			'Trying Stage 2 as admin'
		);
		assert.equal(adminFinalizeBob.success, false);
		assert.match(adminFinalizeBob.error, /HR/i);

		// - HR sees both pending_hr applications and CAN finalize them
		const hrQueue2 = await getPendingApplications(toSessionUser(hrUser));
		assert.equal(hrQueue2.success, true);
		assert.equal(hrQueue2.data.length, 2);

		const hrApproveAlice = await processApplicationDecision(
			toSessionUser(hrUser),
			aliceAppId,
			'approve',
			'HR verified'
		);
		assert.equal(hrApproveAlice.success, true);
		assert.equal(hrApproveAlice.data.status, LEAVE_STATUS.APPROVED);
	});

	test('Strict TOIL claim scoping: only assigned supervisor or active acting supervisor can view/process pending TOIL claims', async () => {
		const superAdmin = seedStaff({
			id: 410,
			email: 'admin@agri-experience.com',
			name: 'System Super Admin',
			role: 'admin',
			department: 'Administration'
		});
		const hrUser = seedStaff({
			id: 411,
			email: 'hr@agri-experience.com',
			name: 'HR Manager',
			role: 'hr',
			department: 'HR'
		});
		const sup = seedStaff({
			id: 412,
			email: 'sup@agri-experience.com',
			name: 'Field Supervisor',
			role: 'supervisor',
			department: 'Field Ops',
			actingSupervisorActive: true,
			actingSupervisorEmail: 'delegate@agri-experience.com',
			actingSupervisorName: 'Acting Delegate',
			actingSupervisorStartDate: addDaysIso(-2),
			actingSupervisorEndDate: addDaysIso(5)
		});
		const delegate = seedStaff({
			id: 413,
			email: 'delegate@agri-experience.com',
			name: 'Acting Delegate',
			role: 'staff',
			department: 'Field Ops',
			supervisorEmail: 'admin@agri-experience.com'
		});
		const worker = seedStaff({
			id: 414,
			email: 'worker@agri-experience.com',
			name: 'Field Worker',
			role: 'staff',
			department: 'Field Ops',
			supervisorEmail: 'sup@agri-experience.com',
			supervisorName: 'Field Supervisor'
		});

		const claimRes = await submitCompensationClaim(toSessionUser(worker), {
			dateWorked: addDaysIso(-3),
			hoursWorked: 8,
			reason: 'Sunday harvest supervision'
		});
		assert.equal(claimRes.success, true);
		const claimId = claimRes.data.claimId;

		// Neither Super Admin nor HR sees this pending TOIL claim
		const adminPending = await getCompensationClaims(toSessionUser(superAdmin), 'pending');
		assert.deepEqual(adminPending.data, []);
		const hrPending = await getCompensationClaims(toSessionUser(hrUser), 'pending');
		assert.deepEqual(hrPending.data, []);

		// Neither Super Admin nor HR can approve it
		const adminTry = await processCompensationClaim(toSessionUser(superAdmin), claimId, 'approve', 'Bypass');
		assert.equal(adminTry.success, false);
		assert.match(adminTry.error, /assigned supervisor/i);

		const hrTry = await processCompensationClaim(toSessionUser(hrUser), claimId, 'approve', 'Bypass');
		assert.equal(hrTry.success, false);
		assert.match(hrTry.error, /assigned supervisor/i);

		// Assigned supervisor AND active acting supervisor can see it
		const supPending = await getCompensationClaims(toSessionUser(sup), 'pending');
		assert.equal(supPending.data.length, 1);
		const delPending = await getCompensationClaims(toSessionUser(delegate), 'pending');
		assert.equal(delPending.data.length, 1);

		// Active acting supervisor CAN approve it
		const delApprove = await processCompensationClaim(toSessionUser(delegate), claimId, 'approve', 'Verified by acting');
		assert.equal(delApprove.success, true);
		assert.equal(delApprove.data.status, LEAVE_STATUS.APPROVED);
	});

	test('Super Admin is strictly ineligible for leave, TOIL, accrual, rollover, and liability reports even if DB row has eligibleForLeave=true', async () => {
		const superAdmin = seedStaff({
			id: 420,
			email: 'admin@agri-experience.com',
			name: 'System Super Admin',
			role: 'admin',
			department: 'Administration',
			eligibleForLeave: true,
			accruedYearToDate: '5.000',
			availableBalance: '5.000',
			lastAccrualDate: null,
			nextAccrualDate: '2026-01-01'
		});
		const regular = seedStaff({
			id: 421,
			email: 'regular@agri-experience.com',
			name: 'Regular Staff',
			role: 'staff',
			department: 'Operations',
			eligibleForLeave: true,
			accruedYearToDate: '5.000',
			availableBalance: '5.000',
			lastAccrualDate: null,
			nextAccrualDate: '2026-01-01'
		});

		// Super Admin cannot check balance, apply for leave, or submit TOIL
		const bal = await checkLeaveBalance(superAdmin.email, LEAVE_TYPES.ANNUAL, 2, false);
		assert.equal(bal.success, false);
		assert.match(bal.error, /Super Admin|system management/i);

		const range = nextWeekdayRange(2, 10);
		const sub = await submitLeaveApplication(toSessionUser(superAdmin), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: range.startDate,
			endDate: range.endDate,
			reason: 'Testing super admin block'
		});
		assert.equal(sub.success, false);
		assert.match(sub.error, /Super Admin|system management/i);

		const toil = await submitCompensationClaim(toSessionUser(superAdmin), {
			dateWorked: addDaysIso(-2),
			hoursWorked: 8,
			reason: 'Weekend maintenance'
		});
		assert.equal(toil.success, false);
		assert.match(toil.error, /Super Admin|system management/i);

		// updateStaff blocks enabling eligibleForLeave on Super Admin
		const toggleAttempt = await updateStaff(toSessionUser(superAdmin), superAdmin.email, {
			eligibleForLeave: true
		});
		assert.equal(toggleAttempt.success, false);
		assert.match(toggleAttempt.error, /Super Admin/i);

		// Monthly accrual skips Super Admin and accrues only regular staff
		const acc = await processMonthlyAccrual(superAdmin.email, new Date('2026-06-05T09:00:00Z'));
		assert.equal(acc.success, true);
		assert.equal(acc.data.processedCount, 1);
		assert.equal(Number(superAdmin.accruedYearToDate), 5);
		assert.equal(Number(regular.accruedYearToDate), 6.75);

		// Leave liability report excludes Super Admin
		const liab = await getLeaveLiabilityReport(toSessionUser(superAdmin));
		assert.equal(liab.success, true);
		assert.deepEqual(
			liab.data.staffRecords.map((s) => s.email),
			[regular.email]
		);

		// Year-end rollover skips Super Admin
		const roll = await processYearEndRollover(superAdmin.email, 2027);
		assert.equal(roll.success, true);
		assert.equal(roll.data.processedCount, 1);
	});

	test('createStaff honors eligibleForLeave=false and blocks leave/TOIL/accrual until re-enabled', async () => {
		const admin = seedStaff({
			id: 430,
			email: 'admin@agri-experience.com',
			name: 'System Super Admin',
			role: 'admin',
			eligibleForLeave: false
		});

		const created = await createStaff(toSessionUser(admin), {
			email: 'intern@agri-experience.com',
			name: 'Intern User',
			role: 'staff',
			department: 'Field Ops',
			eligibleForLeave: false
		});
		assert.equal(created.success, true);
		const internRow = store.staff.find((s) => s.email === 'intern@agri-experience.com');
		assert.equal(internRow.eligibleForLeave, false);

		// Ineligible intern cannot submit TOIL or leave
		const toilBlocked = await submitCompensationClaim(toSessionUser(internRow), {
			dateWorked: addDaysIso(-2),
			hoursWorked: 8,
			reason: 'Weekend event'
		});
		assert.equal(toilBlocked.success, false);
		assert.match(toilBlocked.error, /not eligible/i);

		const range = nextWeekdayRange(2, 12);
		const leaveBlocked = await submitLeaveApplication(toSessionUser(internRow), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: range.startDate,
			endDate: range.endDate,
			reason: 'Personal days'
		});
		assert.equal(leaveBlocked.success, false);
		assert.match(leaveBlocked.error, /not eligible/i);

		// Re-enable via updateStaff -> now accrues and can apply
		const enabled = await updateStaff(toSessionUser(admin), internRow.email, {
			eligibleForLeave: true
		});
		assert.equal(enabled.success, true);
		assert.equal(internRow.eligibleForLeave, true);
	});

	test('deleteStaff permanently deletes non-admin staff (Admin only), blocks HR/self/SuperAdmin, and preserves historical leave/TOIL records', async () => {
		const superAdmin = seedStaff({
			id: 440,
			email: 'admin@agri-experience.com',
			name: 'System Super Admin',
			role: 'admin',
			eligibleForLeave: false
		});
		const hrUser = seedStaff({
			id: 441,
			email: 'hr@agri-experience.com',
			name: 'HR Manager',
			role: 'hr'
		});
		const peerAdmin = seedStaff({
			id: 442,
			email: 'ops.admin@agri-experience.com',
			name: 'Ops Admin',
			role: 'admin'
		});
		const departed = seedStaff({
			id: 443,
			email: 'departed@agri-experience.com',
			name: 'Departed Staff',
			role: 'staff',
			supervisorEmail: 'hr@agri-experience.com'
		});
		const delegator = seedStaff({
			id: 444,
			email: 'sup.del@agri-experience.com',
			name: 'Delegating Sup',
			role: 'supervisor',
			actingSupervisorActive: true,
			actingSupervisorEmail: departed.email,
			actingSupervisorName: departed.name
		});

		store.sessions.push({
			id: nextId++,
			sessionToken: 'tok-departed',
			staffId: departed.id,
			expiresAt: new Date(Date.now() + 86400000)
		});
		store.leaveApplications.push({
			id: nextId++,
			appId: 'APP-HIST-1',
			staffId: departed.id,
			email: departed.email,
			name: departed.name,
			department: departed.department,
			role: departed.role,
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Daily',
			startDate: '2026-05-04',
			endDate: '2026-05-05',
			duration: '2.000',
			reason: 'Past leave',
			status: LEAVE_STATUS.APPROVED,
			approvalStage: 'approved',
			dateApplied: '2026-05-01'
		});
		store.compensationClaims.push({
			id: nextId++,
			claimId: 'TOIL-HIST-1',
			staffId: departed.id,
			email: departed.email,
			name: departed.name,
			department: departed.department,
			dateWorked: '2026-04-12',
			hoursWorked: '8.000',
			daysEarned: '1.000',
			reason: 'Past weekend work',
			status: LEAVE_STATUS.APPROVED
		});

		// HR cannot permanently delete staff
		const hrDel = await deleteStaff(toSessionUser(hrUser), departed.email);
		assert.equal(hrDel.success, false);
		assert.match(hrDel.error, /Admin/i);

		// Cannot delete own account
		const selfDel = await deleteStaff(toSessionUser(peerAdmin), peerAdmin.email);
		assert.equal(selfDel.success, false);
		assert.match(selfDel.error, /own account/i);

		// Cannot delete Super Admin account
		const superDel = await deleteStaff(toSessionUser(peerAdmin), superAdmin.email);
		assert.equal(superDel.success, false);
		assert.match(superDel.error, /Super Admin/i);

		// Admin permanently deletes departed staff -> staff & sessions removed, delegation cleared, history preserved with staffId=null
		const okDel = await deleteStaff(toSessionUser(superAdmin), departed.email);
		assert.equal(okDel.success, true);
		assert.equal(store.staff.some((s) => s.email === departed.email), false);
		assert.equal(store.sessions.some((s) => s.staffId === departed.id), false);
		assert.equal(delegator.actingSupervisorActive, false);
		assert.equal(delegator.actingSupervisorEmail, null);
		assert.equal(store.leaveApplications.length, 1);
		assert.equal(store.leaveApplications[0].staffId, null);
		assert.equal(store.compensationClaims.length, 1);
		assert.equal(store.compensationClaims[0].staffId, null);
		assert.equal(store.auditLogs.some((l) => l.action === 'DELETE_STAFF'), true);
	});

	test('cancelApplication sets approvalStage=cancelled and amendLeaveDates blocks amending past approved leaves', async () => {
		const admin = seedStaff({
			id: 450,
			email: 'moses@agri-experience.com',
			name: 'Moses Admin',
			role: 'admin',
			supervisorEmail: 'hr@agri-experience.com',
			accruedYearToDate: '12.000',
			availableBalance: '12.000'
		});
		const hr = seedStaff({
			id: 451,
			email: 'hr@agri-experience.com',
			name: 'HR Manager',
			role: 'hr'
		});

		// 1. Cancel a pending application -> approvalStage must become 'cancelled' (not stay 'pending_single')
		const future = nextWeekdayRange(2, 10);
		const sub = await submitLeaveApplication(toSessionUser(admin), {
			leaveType: LEAVE_TYPES.ANNUAL,
			startDate: future.startDate,
			endDate: future.endDate,
			reason: 'Testing cancel stage reset'
		});
		assert.equal(sub.success, true);
		const cancelled = await cancelApplication(toSessionUser(admin), sub.data.applicationId, 'No longer needed');
		assert.equal(cancelled.success, true);
		const appRow = store.leaveApplications.find((a) => a.appId === sub.data.applicationId);
		assert.equal(appRow.status, LEAVE_STATUS.CANCELLED);
		assert.equal(appRow.approvalStage, 'cancelled');

		// Re-cancelling must fail
		const recancel = await cancelApplication(toSessionUser(admin), sub.data.applicationId, 'Again');
		assert.equal(recancel.success, false);

		// 2. Past approved leave cannot be amended even by Admin or HR
		store.leaveApplications.push({
			id: nextId++,
			appId: 'APP-PAST-AMEND-1',
			staffId: admin.id,
			email: admin.email,
			name: admin.name,
			department: admin.department,
			role: admin.role,
			leaveType: LEAVE_TYPES.ANNUAL,
			leaveMode: 'Daily',
			startDate: '2026-08-06',
			endDate: '2026-08-07',
			duration: '2.000',
			reason: 'Past completed leave',
			status: LEAVE_STATUS.APPROVED,
			approvalStage: 'approved',
			dateApplied: '2026-08-01',
			supervisorEmail: hr.email
		});
		const pastAmend = await amendLeaveDates(
			toSessionUser(admin),
			'APP-PAST-AMEND-1',
			future.startDate,
			future.endDate,
			'Trying to amend past leave'
		);
		assert.equal(pastAmend.success, false);
		assert.match(pastAmend.error, /end date has passed/i);
	});
});
