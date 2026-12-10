import { json, type RequestEvent } from '@sveltejs/kit';
import { isAdminOrHR, isSupervisorOrAbove, type SessionUser } from '$lib/server/auth';
import type { EngineResult } from '$lib/server/leave-engine';

export function ok<T>(data: T, status = 200): Response {
	return json({ success: true, data }, { status });
}

export function fail(error: string, status = 400): Response {
	return json({ success: false, error }, { status });
}

export function fromEngineResult(
	res: EngineResult,
	successStatus = 200,
	errorStatus = 400
): Response {
	if (!res.success) {
		return fail(res.error || 'Operation failed', errorStatus);
	}
	return json(
		{
			success: true,
			data: res.data ?? null,
			...(res.message ? { message: res.message } : {})
		},
		{ status: successStatus }
	);
}

export function requireUser(
	event: RequestEvent
): { user: SessionUser; response?: never } | { user?: never; response: Response } {
	const user = event.locals.user;
	if (!user) {
		return { response: fail('Authentication required', 401) };
	}
	return { user };
}

export function requireSupervisor(
	event: RequestEvent
): { user: SessionUser; response?: never } | { user?: never; response: Response } {
	const auth = requireUser(event);
	if (auth.response) return auth;
	if (!isSupervisorOrAbove(auth.user)) {
		return { response: fail('Supervisor, HR, or Admin access required', 403) };
	}
	return auth;
}

export function requireAdminOrHR(
	event: RequestEvent
): { user: SessionUser; response?: never } | { user?: never; response: Response } {
	const auth = requireUser(event);
	if (auth.response) return auth;
	if (!isAdminOrHR(auth.user)) {
		return { response: fail('HR or Admin access required', 403) };
	}
	return auth;
}

export async function readJsonBody<T extends Record<string, unknown> = Record<string, unknown>>(
	request: Request
): Promise<T | null> {
	try {
		const text = await request.text();
		if (!text.trim()) return {} as T;
		return JSON.parse(text) as T;
	} catch {
		return null;
	}
}
