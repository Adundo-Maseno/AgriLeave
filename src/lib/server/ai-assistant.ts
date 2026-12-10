import { db } from '$lib/server/db';
import { systemConfig } from '$lib/server/schema';
import type { SessionUser } from '$lib/server/auth';
import { getDashboardData, getSystemConfig } from '$lib/server/leave-engine';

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

	let dashData: Record<string, unknown> | null = null;
	if (!deps?.skipDashboard) {
		const dashRes = await getDashboardData(user);
		dashData = dashRes.success ? (dashRes.data as Record<string, unknown>) : null;
	}

	const systemInstruction = [
		'You are AgriLeave AI, the helpful HR & Leave Policy assistant for Agri Experience Limited (Kenya).',
		'Answer concisely, accurately, and politely using ONLY the live user context and AgriLeave policy rules below.',
		'AgriLeave Policy Summary:',
		'- Annual Leave: 21 working days/year (1.75 days/month accrual).',
		'- Deduction Waterfall: Compensation Leave (TOIL) -> Brought Forward (expires Easter Sunday) -> Annual Accrual -> Borrowing ahead (up to 6 months accrual = 10.5 days max deficit).',
		'- Sick Leave: 7 days/year; Maternity: 90 calendar days; Paternity: 14 calendar days; Compassionate: 5 working days.',
		'- Dual-Tier Approval: Leaves > 5 business days or Study/Maternity/Paternity require Supervisor endorsement followed by HR final approval.',
		'- Weekends and Kenya Gazetted Public Holidays are excluded from Daily leave duration.',
		'',
		`Current User: ${user.name} (${user.email}), Role: ${user.role}, Department: ${user.department}`,
		dashData ? `Live Balances: ${JSON.stringify(dashData.balances)}` : 'Live Balances: unavailable',
		dashData ? `Upcoming Kenya Holidays: ${JSON.stringify(dashData.upcomingHolidays)}` : '',
		dashData ? `Recent Applications: ${JSON.stringify(dashData.recentApplications)}` : ''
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
