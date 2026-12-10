import type { SessionUser } from '$lib/server/auth';
import { getDashboardData } from '$lib/server/leave-engine';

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

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'] as const;

export async function askLeaveAssistant(
	user: SessionUser,
	question: string,
	history: ChatTurn[] = []
): Promise<AiAssistantResult> {
	const cleanQuestion = (question || '').trim();
	if (!cleanQuestion) {
		return { success: false, error: 'Question is required' };
	}

	const apiKey = process.env.GEMINI_API_KEY?.trim();
	if (!apiKey) {
		return {
			success: false,
			error: 'GEMINI_API_KEY is not configured on the server.'
		};
	}

	const dashRes = await getDashboardData(user);
	const dashData = dashRes.success ? (dashRes.data as Record<string, unknown>) : null;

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
		dashData
			? `Live Balances: ${JSON.stringify(dashData.balances)}`
			: 'Live Balances: unavailable',
		dashData
			? `Upcoming Kenya Holidays: ${JSON.stringify(dashData.upcomingHolidays)}`
			: '',
		dashData
			? `Recent Applications: ${JSON.stringify(dashData.recentApplications)}`
			: ''
	]
		.filter(Boolean)
		.join('\n');

	const contents = [
		...history
			.filter((t) => t && t.text && (t.role === 'user' || t.role === 'model'))
			.slice(-10)
			.map((t) => ({
				role: t.role,
				parts: [{ text: t.text }]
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

	let lastError = 'Gemini API request failed';

	for (const model of GEMINI_MODELS) {
		const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
		try {
			const res = await fetch(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(requestBody)
			});

			if (!res.ok) {
				const errText = await res.text();
				lastError = `Model ${model} returned ${res.status}: ${errText.slice(0, 200)}`;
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
				lastError = `Model ${model} returned an empty response`;
				continue;
			}

			return {
				success: true,
				data: { answer, model }
			};
		} catch (err) {
			lastError = err instanceof Error ? err.message : String(err);
		}
	}

	return { success: false, error: lastError };
}
