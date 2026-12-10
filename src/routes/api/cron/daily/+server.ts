import crypto from 'node:crypto';
import type { RequestEvent, RequestHandler } from './$types';
import { fail, ok, requireAdminOrHR } from '$lib/server/http';
import { runDailyAutomation } from '$lib/server/scheduler';

function timingSafeMatch(provided: string, expected: string): boolean {
	const a = Buffer.from(provided, 'utf8');
	const b = Buffer.from(expected, 'utf8');
	if (a.length !== b.length) return false;
	return crypto.timingSafeEqual(a, b);
}

async function handleCron(event: RequestEvent) {
	const configuredSecret = (process.env.CRON_SECRET || '').trim();
	const authHeader = event.request.headers.get('authorization') || '';
	const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
		? authHeader.slice(7).trim()
		: '';
	const headerSecret = (event.request.headers.get('x-cron-secret') || '').trim();
	const suppliedSecret = bearerToken || headerSecret;

	let actorEmail = 'cron-job';

	if (configuredSecret && suppliedSecret) {
		if (!timingSafeMatch(suppliedSecret, configuredSecret)) {
			return fail('Invalid cron secret', 401);
		}
	} else {
		const auth = requireAdminOrHR(event);
		if (auth.response) return auth.response;
		actorEmail = auth.user.email;
	}

	const force = event.url.searchParams.get('force') !== '0';
	const result = await runDailyAutomation({ force, actorEmail });
	return ok(result);
}

export const GET: RequestHandler = handleCron;
export const POST: RequestHandler = handleCron;
