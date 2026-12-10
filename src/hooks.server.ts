import type { Handle } from '@sveltejs/kit';
import { getSessionUser } from '$lib/server/auth';
import { startAutomationScheduler } from '$lib/server/scheduler';

startAutomationScheduler();

export const handle: Handle = async ({ event, resolve }) => {
	try {
		event.locals.user = await getSessionUser(event.cookies);
	} catch (err) {
		console.error('[hooks] session lookup failed:', err);
		event.locals.user = null;
	}
	return resolve(event);
};
