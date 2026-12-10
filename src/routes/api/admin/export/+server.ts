import type { RequestHandler } from './$types';
import { fail, requireAdminOrHR } from '$lib/server/http';
import { exportApplicationsCsv } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const status = event.url.searchParams.get('status') || undefined;
	const department = event.url.searchParams.get('department') || undefined;

	try {
		const csv = await exportApplicationsCsv({ status, department });
		return new Response(csv, {
			status: 200,
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': 'attachment; filename="agrileave-applications.csv"'
			}
		});
	} catch (err) {
		console.error('[api/admin/export] error:', err);
		return fail('Failed to export applications', 500);
	}
};
