import { db } from '$lib/server/db';
import { systemConfig } from '$lib/server/schema';
import type { SessionUser } from '$lib/server/auth';
import {
	formatLocalDate,
	getBlackoutPeriods,
	getDashboardData,
	getHRDashboard,
	getMyApplications,
	getPendingApplications,
	getSystemConfig
} from '$lib/server/leave-engine';

const MAX_QUESTION_LENGTH = 2000;
const MAX_HISTORY_ITEMS = 12;

export const WORKING_MODEL_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours minimum
export const AVAILABLE_MODELS_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const NOT_FOUND_MODEL_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

const CONFIG_KEY_WORKING_MODEL = 'gemini_working_model';
const CONFIG_KEY_WORKING_EXPIRES = 'gemini_working_model_expires_at';

export const GEMINI_MODEL_FALLBACK_CHAIN = [
	'gemini-2.5-flash-lite',
	'gemini-2.5-flash',
	'gemini-2.0-flash-lite',
	'gemini-2.0-flash',
	'gemini-3.5-flash-lite',
	'gemini-3.5-flash',
	'gemini-3.7-flash',
	'gemini-3.8-flash'
] as const;

export interface ChatTurn {
	role: 'user' | 'model';
	text: string;
}

export interface AiAssistantResult {
	success: boolean;
	data?: {
		answer: string;
		model: string;
	};
	error?: string;
}

interface CachedEntry<T> {
	value: T;
	expiresAt: number;
}

const modelCacheState: {
	workingModel: CachedEntry<string> | null;
	availableModels: CachedEntry<string[]> | null;
	notFoundModels: Map<string, number>;
} = {
	workingModel: null,
	availableModels: null,
	notFoundModels: new Map()
};

export interface PolicyChunk {
	id: string;
	category: string;
	title: string;
	keywords: string[];
	content: string;
}

export const POLICY_KNOWLEDGE_CHUNKS: PolicyChunk[] = [
	{
		id: 'annual_leave_accrual',
		category: 'Annual Leave',
		title: 'Annual Leave Entitlement, Accrual & Borrowing Cap',
		keywords: ['annual', 'leave', 'days', 'balance', 'accrual', 'rate', 'allocation', 'month', 'monthly', 'earn', 'borrow', 'deficit'],
		content:
			'Full-time staff earn 21 working days of Annual Leave per year (1.75 days/month accrual). Staff may take partial-day or hourly leave (1–8 hours when enabled). Deduction waterfall for Annual Leave: (1) Brought Forward (expiring at Easter) -> (2) Compensation/TOIL -> (3) Annual Accrual -> (4) Borrowing ahead up to 6 months accrual (10.5 days max deficit). Maternity (90 calendar days) and Paternity (14 calendar days) are counted in calendar days per the Kenya Employment Act. Backdating is permitted for Sick Leave, Compassionate Leave, and HR/Admin overrides.'
	},
	{
		id: 'sick_leave_policy',
		category: 'Sick Leave',
		title: 'Sick Leave Entitlement & Medical Certificates',
		keywords: ['sick', 'illness', 'doctor', 'certificate', 'medical', 'hospital', 'health', 'unwell', 'note', 'upload', 'attachment'],
		content:
			'Staff are allocated 7 working days of paid Sick Leave per calendar year (resets Jan 1). Sick leave for 2 or more consecutive days should be supported by an uploaded medical certificate.'
	},
	{
		id: 'carry_forward_policy',
		category: 'Carry Forward',
		title: 'Brought Forward Leave & Easter Sunday Expiry',
		keywords: ['carry', 'forward', 'brought', 'forfeit', 'expire', 'unused', 'year', 'balance', 'easter', 'bfw'],
		content:
			'Up to 21 unutilized annual leave days may be carried forward into the new year as Brought Forward (BFW) leave. All Brought Forward leave expires on Easter Sunday of the new year (computed dynamically each year). Unused BFW days after Easter Sunday are forfeited automatically.'
	},
	{
		id: 'year_end_processing_policy',
		category: 'Year-End Processing',
		title: 'Automatic Year-End Rollover & Daily Scheduler',
		keywords: ['year-end', 'year', 'end', 'processing', 'reset', 'rollover', 'january', 'scheduler', 'automatic', 'cron', 'heartbeat'],
		content:
			'AgriLeave runs an automatic daily scheduler: (1) Year-End Rollover runs automatically in January (carries up to 21 BFW days with Easter expiry, carries negative annual deficit into the new year for monthly recovery, resets sick leave to 7 days, preserves TOIL); (2) Monthly Accrual credits 1.75 days when due; (3) Daily Heartbeat expires past-Easter BFW balances.'
	},
	{
		id: 'compensation_leave',
		category: 'Compensation Leave',
		title: 'Compensation Leave (TOIL) & Overtime Claims',
		keywords: ['compensation', 'comp', 'toil', 'overtime', 'claim', 'weekend', 'holiday', 'hours', 'extra'],
		content:
			'Staff working approved weekends or public holidays can submit a Compensation/TOIL claim under Handover & TOIL specifying date, hours worked, and reason. Once approved, TOIL days are credited and never expire at year-end.'
	},
	{
		id: 'maternity_paternity_leave',
		category: 'Parental Leave',
		title: 'Maternity & Paternity Leave',
		keywords: ['maternity', 'paternity', 'baby', 'child', 'birth', 'delivery', 'mother', 'father', 'parental'],
		content:
			'Maternity Leave provides up to 90 calendar days; Paternity Leave provides up to 14 calendar days. Both require dual-tier approval (Supervisor endorsement + HR final approval).'
	},
	{
		id: 'compassionate_leave',
		category: 'Compassionate Leave',
		title: 'Compassionate (Bereavement) Leave',
		keywords: ['compassionate', 'bereavement', 'death', 'funeral', 'family', 'mourning', 'loss'],
		content: 'Staff may request up to 5 working days of paid Compassionate Leave for immediate family bereavement.'
	},
	{
		id: 'study_leave',
		category: 'Study Leave',
		title: 'Study & Examination Leave',
		keywords: ['study', 'exam', 'examination', 'school', 'course', 'training', 'professional'],
		content: 'Study Leave requires Supervisor endorsement followed by HR final approval (dual-tier).'
	},
	{
		id: 'handover_protocol',
		category: 'Handover',
		title: 'Handover Colleague Protocol & Tasks',
		keywords: ['handover', 'colleague', 'delegate', 'responsibilities', 'tasks', 'coverage', 'replacement', 'acting'],
		content:
			'Staff can nominate a Handover Colleague and checklist tasks on their leave application. The colleague accepts or declines from Handover & TOIL. Supervisors can also delegate an Acting Supervisor for a date range in Team Approvals.'
	},
	{
		id: 'cancellation_amendment',
		category: 'Cancellation & Amendment',
		title: 'Cancelling or Amending Leave Applications',
		keywords: ['cancel', 'cancellation', 'amend', 'modify', 'dates', 'revoke', 'withdraw', 'change', 'refund'],
		content:
			'Pending or upcoming Approved applications can be amended (dates adjusted with automatic balance delta) or cancelled (restoring deducted days) from My Applications. Expanding an approved leave beyond 5 days requires HR/Admin approval.'
	},
	{
		id: 'blackout_periods',
		category: 'Blackout Periods',
		title: 'Departmental Blackout Periods & Minimum Staffing',
		keywords: ['blackout', 'restricted', 'freeze', 'peak', 'busy', 'prohibited', 'staffing', 'clash'],
		content:
			'Strict blackout periods block leave submissions in affected departments; warning blackouts display an advisory notice. Supervisors can check team leave clashes before approving.'
	},
	{
		id: 'gazetted_holidays',
		category: 'Holidays',
		title: 'Kenya Gazetted Public Holidays',
		keywords: ['holiday', 'public', 'gazetted', 'calendar', 'national', 'christmas', 'easter', 'eid', 'jamhuri', 'madaraka', 'mashujaa'],
		content:
			'Weekends and Kenya Gazetted Public Holidays (including Sunday-to-Monday observed holidays, Good Friday, Easter Monday, and HR-added holidays) are excluded from Daily leave duration.'
	}
];

export function getRelevantPolicyChunks(question: string, maxChunks = 4): string {
	const tokens = (question || '')
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w.length > 2);

	if (tokens.length === 0) {
		return POLICY_KNOWLEDGE_CHUNKS.slice(0, maxChunks)
			.map((c) => `[${c.category} - ${c.title}]\n${c.content}`)
			.join('\n\n');
	}

	const scored = POLICY_KNOWLEDGE_CHUNKS.map((chunk) => {
		const haystack = `${chunk.title} ${chunk.category} ${chunk.keywords.join(' ')} ${chunk.content}`.toLowerCase();
		let matches = 0;
		for (const t of tokens) {
			if (haystack.includes(t)) matches++;
		}
		return { chunk, score: matches / tokens.length };
	}).sort((a, b) => b.score - a.score);

	return scored
		.slice(0, maxChunks)
		.map((s) => `[${s.chunk.category} - ${s.chunk.title}]\n${s.chunk.content}`)
		.join('\n\n');
}

export function resetGeminiModelCacheForTest(): void {
	modelCacheState.workingModel = null;
	modelCacheState.availableModels = null;
	modelCacheState.notFoundModels.clear();
}

function isFlashCandidate(modelName: string): boolean {
	const lower = modelName.toLowerCase();
	return lower.includes('gemini') && lower.includes('flash') && !lower.includes('thinking');
}

async function saveWorkingModelConfig(model: string, expiresAt: number): Promise<void> {
	modelCacheState.workingModel = { value: model, expiresAt };
	try {
		const entries: [string, string][] = [
			[CONFIG_KEY_WORKING_MODEL, model],
			[CONFIG_KEY_WORKING_EXPIRES, String(expiresAt)]
		];
		for (const [configKey, configValue] of entries) {
			await db
				.insert(systemConfig)
				.values({ configKey, configValue, updatedBy: 'ai-assistant' })
				.onDuplicateKeyUpdate({
					set: { configValue, updatedBy: 'ai-assistant' }
				});
		}
	} catch {
		// DB persistence is best-effort; in-memory 6h cache remains active
	}
}

async function clearWorkingModelConfig(): Promise<void> {
	modelCacheState.workingModel = null;
	try {
		await db
			.insert(systemConfig)
			.values({ configKey: CONFIG_KEY_WORKING_EXPIRES, configValue: '0', updatedBy: 'ai-assistant' })
			.onDuplicateKeyUpdate({
				set: { configValue: '0', updatedBy: 'ai-assistant' }
			});
	} catch {
		// ignore
	}
}

export async function resolveAvailableGeminiModels(
	apiKey: string,
	fetchImpl: typeof fetch = fetch,
	now = Date.now()
): Promise<string[]> {
	if (modelCacheState.availableModels && modelCacheState.availableModels.expiresAt > now) {
		return modelCacheState.availableModels.value;
	}

	try {
		const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
		const res = await fetchImpl(url, { method: 'GET' });
		if (!res.ok) return [];

		const data = (await res.json()) as {
			models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
		};

		if (!Array.isArray(data.models)) return [];

		const usable = data.models
			.filter(
				(m) =>
					typeof m?.name === 'string' &&
					Array.isArray(m.supportedGenerationMethods) &&
					m.supportedGenerationMethods.includes('generateContent')
			)
			.map((m) => m.name!.replace(/^models\//, '').trim())
			.filter(Boolean);

		modelCacheState.availableModels = {
			value: usable,
			expiresAt: now + AVAILABLE_MODELS_TTL_MS
		};
		return usable;
	} catch {
		return [];
	}
}

export async function getOrderedGeminiModelsToTry(
	apiKey: string,
	cfg: Record<string, string> = {},
	fetchImpl: typeof fetch = fetch,
	now = Date.now()
): Promise<string[]> {
	const ordered: string[] = [];
	const deferred404: string[] = [];

	const addCandidate = (model: string, allow404 = false) => {
		const clean = model.trim();
		if (!clean || ordered.includes(clean) || deferred404.includes(clean)) return;
		const notFoundUntil = modelCacheState.notFoundModels.get(clean);
		if (!allow404 && notFoundUntil && notFoundUntil > now) {
			deferred404.push(clean);
			return;
		}
		ordered.push(clean);
	};

	// 1. Cached working model (in-memory first, then persisted system_config) if still within >= 6h TTL
	if (modelCacheState.workingModel && modelCacheState.workingModel.expiresAt > now) {
		addCandidate(modelCacheState.workingModel.value, true);
	} else {
		const cfgModel = (cfg[CONFIG_KEY_WORKING_MODEL] || '').trim();
		const cfgExpires = Number(cfg[CONFIG_KEY_WORKING_EXPIRES] || 0);
		if (cfgModel && Number.isFinite(cfgExpires) && cfgExpires > now) {
			modelCacheState.workingModel = { value: cfgModel, expiresAt: cfgExpires };
			addCandidate(cfgModel, true);
		}
	}

	// 2. Discover live available models from Google ListModels (cached 6h)
	const available = await resolveAvailableGeminiModels(apiKey, fetchImpl, now);
	const availableSet = new Set(available);

	// 3. Prioritized fallback chain (preferring models confirmed by ListModels first if ListModels succeeded)
	if (available.length > 0) {
		for (const m of GEMINI_MODEL_FALLBACK_CHAIN) {
			if (availableSet.has(m)) addCandidate(m);
		}
		for (const m of available) {
			if (isFlashCandidate(m)) addCandidate(m);
		}
		for (const m of available) {
			addCandidate(m);
		}
	}

	for (const m of GEMINI_MODEL_FALLBACK_CHAIN) {
		addCandidate(m);
	}

	// 4. Last-resort fallback for models previously marked 404
	for (const m of deferred404) {
		if (!ordered.includes(m)) ordered.push(m);
	}

	return ordered;
}

function toCompactPendingItem(item: Record<string, unknown>) {
	return {
		id: item.id,
		name: item.name,
		department: item.department,
		leaveType: item.leaveType,
		startDate: item.startDate,
		endDate: item.endDate,
		duration: item.duration,
		approvalStage: item.approvalStage ?? null,
		handoverStatus: item.handoverStatus ?? 'None'
	};
}

export async function askLeaveAssistant(
	user: SessionUser,
	question: string,
	history: ChatTurn[] = [],
	deps?: {
		fetchImpl?: typeof fetch;
		now?: () => number;
		skipDashboard?: boolean;
		apiKeyOverride?: string;
		configOverride?: Record<string, string>;
	}
): Promise<AiAssistantResult> {
	const fetchImpl = deps?.fetchImpl ?? fetch;
	const nowFn = deps?.now ?? Date.now;
	const cleanQuestion = (question || '').trim();
	if (!cleanQuestion) {
		return { success: false, error: 'Question is required' };
	}
	if (cleanQuestion.length > MAX_QUESTION_LENGTH) {
		return {
			success: false,
			error: `Question must be ${MAX_QUESTION_LENGTH} characters or fewer`
		};
	}

	const cfg =
		deps?.configOverride ??
		(await (async () => {
			const cfgRes = await getSystemConfig();
			return cfgRes.success && cfgRes.data ? (cfgRes.data as Record<string, string>) : {};
		})());

	if (String(cfg.feature_ai_assistant ?? '').trim().toLowerCase() === 'false') {
		return {
			success: false,
			error: 'AI assistant is currently disabled by administrator settings.'
		};
	}

	const apiKey = (deps?.apiKeyOverride ?? process.env.GEMINI_API_KEY ?? '').trim();
	if (!apiKey) {
		return {
			success: false,
			error: 'GEMINI_API_KEY is not configured on the server.'
		};
	}

	const todayLocal = formatLocalDate(new Date(nowFn()));
	let dashData: Record<string, unknown> | null = null;
	let myPendingLines = '';
	let blackoutLines = '';
	let roleQueueLines = '';
	if (!deps?.skipDashboard) {
		const [dashRes, blackoutRes, myPendingRes] = await Promise.all([
			getDashboardData(user),
			getBlackoutPeriods(),
			getMyApplications(user, { status: 'Pending' })
		]);
		dashData = dashRes.success ? (dashRes.data as Record<string, unknown>) : null;
		const myPendingRaw =
			myPendingRes.success && Array.isArray(myPendingRes.data)
				? (myPendingRes.data as Array<Record<string, unknown>>)
				: Array.isArray(dashData?.recentApplications)
					? (dashData.recentApplications as Array<Record<string, unknown>>).filter(
							(a) => String(a.status || '') === 'Pending'
						)
					: [];
		const myPendingCompact = myPendingRaw.slice(0, 12).map(toCompactPendingItem);
		myPendingLines =
			myPendingCompact.length > 0
				? `My Pending Applications (${myPendingRaw.length}): ${JSON.stringify(myPendingCompact)}`
				: 'My Pending Applications: none';

		const blackouts = (blackoutRes.success && Array.isArray(blackoutRes.data)
			? blackoutRes.data
			: []) as Array<{ name?: string; department?: string; startDate?: string; endDate?: string; severity?: string }>;
		const upcomingBlackouts = blackouts.filter((b) => (b.endDate || '') >= todayLocal).slice(0, 5);
		if (upcomingBlackouts.length > 0) {
			blackoutLines = `Active/Upcoming Blackout Periods: ${JSON.stringify(upcomingBlackouts)}`;
		}

		const roleLower = user.role.toLowerCase();
		if (['supervisor', 'hr', 'admin'].includes(roleLower)) {
			const teamRes = await getPendingApplications(user);
			const teamPending =
				teamRes.success && Array.isArray(teamRes.data)
					? (teamRes.data as Array<Record<string, unknown>>)
					: [];
			roleQueueLines += `Pending Team Approvals Count: ${teamPending.length}`;
			if (teamPending.length > 0) {
				roleQueueLines += `\nPending Team Queue (up to 12): ${JSON.stringify(teamPending.slice(0, 12).map(toCompactPendingItem))}`;
			}
		}
		if (['hr', 'admin'].includes(roleLower)) {
			const hrRes = await getHRDashboard(user);
			const hrData = hrRes.success
				? (hrRes.data as { tier2Queue?: Array<Record<string, unknown>>; activeStaffCount?: number })
				: null;
			if (hrData) {
				const tier2List = Array.isArray(hrData.tier2Queue) ? hrData.tier2Queue : [];
				roleQueueLines += `\nHR Tier-2 Endorsement Queue: ${tier2List.length}, Active Staff: ${hrData.activeStaffCount ?? 0}`;
				if (tier2List.length > 0) {
					roleQueueLines += `\nHR Tier-2 Queue Items (up to 12): ${JSON.stringify(tier2List.slice(0, 12).map(toCompactPendingItem))}`;
				}
			}
			if (cfg.last_daily_automation_date) {
				roleQueueLines += `\nLast Daily Scheduler Run: ${cfg.last_daily_automation_date}`;
			}
		}
	}

	const relevantPolicy = getRelevantPolicyChunks(cleanQuestion, 4);

	const systemInstruction = [
		'You are AgriLeave AI, the helpful HR & Leave Policy assistant for Agri Experience Limited (Kenya).',
		'Answer concisely, accurately, and politely using ONLY the retrieved policy sections and live user context below.',
		'Strict Grounding Rules: Never fabricate, estimate, or guess leave balances, dates, staff names, or application statuses that are not explicitly present in the context below. If requested data is not in context, say so clearly.',
		'Formatting Guidelines: Use clean, scannable Markdown. Use bullet lists formatted as `- **Label:** value` for breakdowns or status summaries, **bold** key numbers and dates, and keep responses concise.',
		'',
		'Relevant AgriLeave Policy Sections:',
		relevantPolicy,
		'',
		`Current Date (Kenya Local): ${todayLocal}`,
		`Current User: ${user.name} (${user.email}), Role: ${user.role}, Department: ${user.department}`,
		dashData ? `Live Balances: ${JSON.stringify(dashData.balances)}` : 'Live Balances: unavailable',
		dashData ? `Upcoming Kenya Holidays: ${JSON.stringify(dashData.upcomingHolidays)}` : '',
		dashData && Array.isArray(dashData.absenceDigest) && dashData.absenceDigest.length > 0
			? `Who Is Away Today: ${JSON.stringify(dashData.absenceDigest)}`
			: '',
		myPendingLines,
		dashData ? `Recent Applications: ${JSON.stringify(dashData.recentApplications)}` : '',
		blackoutLines,
		roleQueueLines
	]
		.filter(Boolean)
		.join('\n');

	const contents = [
		...history
			.filter(
				(t) =>
					t &&
					typeof t.text === 'string' &&
					t.text.trim() &&
					(t.role === 'user' || t.role === 'model')
			)
			.slice(-MAX_HISTORY_ITEMS)
			.map((t) => ({
				role: t.role,
				parts: [{ text: t.text.slice(0, MAX_QUESTION_LENGTH) }]
			})),
		{
			role: 'user',
			parts: [{ text: cleanQuestion }]
		}
	];

	const requestBody = {
		system_instruction: {
			parts: [{ text: systemInstruction }]
		},
		contents,
		generationConfig: {
			temperature: 0.3,
			maxOutputTokens: 1024
		}
	};

	const modelsToTry = await getOrderedGeminiModelsToTry(apiKey, cfg, fetchImpl, nowFn());
	let lastError = 'Gemini API request failed';

	for (const model of modelsToTry) {
		const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
		try {
			const res = await fetchImpl(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(requestBody)
			});

			if (!res.ok) {
				const errText = await res.text();
				console.error(
					`[ai-assistant] Gemini model ${model} returned ${res.status}:`,
					errText.slice(0, 500)
				);
				if (res.status === 404) {
					modelCacheState.notFoundModels.set(model, nowFn() + NOT_FOUND_MODEL_TTL_MS);
				}
				if (modelCacheState.workingModel?.value === model) {
					await clearWorkingModelConfig();
				}
				lastError = 'AI assistant service is temporarily unavailable. Please try again later.';
				continue;
			}

			const json = (await res.json()) as {
				candidates?: Array<{
					content?: { parts?: Array<{ text?: string }> };
				}>;
			};

			const answer =
				json.candidates?.[0]?.content?.parts
					?.map((p) => p.text || '')
					.join('')
					.trim() || '';

			if (!answer) {
				lastError = 'AI assistant returned an empty response. Please try again.';
				continue;
			}

			// Save the working model for at least 6 hours
			const currentCached = modelCacheState.workingModel;
			if (!currentCached || currentCached.value !== model || currentCached.expiresAt <= nowFn()) {
				await saveWorkingModelConfig(model, nowFn() + WORKING_MODEL_TTL_MS);
			}

			return {
				success: true,
				data: { answer, model }
			};
		} catch (err) {
			console.error(`[ai-assistant] Gemini model ${model} request error:`, err);
			if (modelCacheState.workingModel?.value === model) {
				await clearWorkingModelConfig();
			}
			lastError = 'AI assistant service is temporarily unavailable. Please try again later.';
		}
	}

	return { success: false, error: lastError };
}
