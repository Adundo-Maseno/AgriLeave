import type { RequestHandler } from './$types';
import { fail, requireAdminOrHR } from '$lib/server/http';
import { exportApplicationsCsv } from '$lib/server/leave-engine';

export const GET: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;

	const status = event.url.searchParams.get('status') || undefined;
	const department = event.url.searchParams.get('department') || undefined;
	const yearParam = event.url.searchParams.get('year');
	const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : undefined;

	try {
		const csv = await exportApplicationsCsv(auth.user, { status, department, year });
		const filename = year ? `agrileave-applications-${year}.csv` : 'agrileave-applications.csv';
		return new Response(csv, {
			status: 200,
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`
			}
		});
	} catch (err) {
		console.error('[api/admin/export] error:', err);
		return fail('Failed to export applications', 500);
	}
};
