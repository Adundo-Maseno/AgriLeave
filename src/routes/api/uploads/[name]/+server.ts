import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { and, eq, or, sql } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { isAdminOrHR } from '$lib/server/auth';
import { db } from '$lib/server/db';
import { fail, requireUser } from '$lib/server/http';
import { leaveApplications } from '$lib/server/schema';

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(os.tmpdir(), 'agrileave-uploads');

const MIME_TYPES: Record<string, string> = {
	'.pdf': 'application/pdf',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png'
};

export const GET: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	const safeName = path.basename(event.params.name || '');
	if (!safeName || safeName === '.' || safeName === '..') {
		return fail('Invalid file name', 400);
	}

	const ext = path.extname(safeName).toLowerCase();
	const contentType = MIME_TYPES[ext];
	if (!contentType) {
		return fail('Unsupported file type', 400);
	}

	if (!isAdminOrHR(auth.user)) {
		const userEmail = auth.user.email.trim().toLowerCase();
		const plainUrl = `/api/uploads/${safeName}`;
		const encodedUrl = `/api/uploads/${encodeURIComponent(safeName)}`;
		const attachmentMatch =
			plainUrl === encodedUrl
				? eq(leaveApplications.attachmentUrl, plainUrl)
				: or(
						eq(leaveApplications.attachmentUrl, plainUrl),
						eq(leaveApplications.attachmentUrl, encodedUrl)
					);

		const authorizedRows = await db
			.select({ id: leaveApplications.id })
			.from(leaveApplications)
			.where(
				and(
					attachmentMatch,
					or(
						sql`LOWER(${leaveApplications.email}) = ${userEmail}`,
						sql`LOWER(${leaveApplications.supervisorEmail}) = ${userEmail}`,
						sql`LOWER(${leaveApplications.handoverEmail}) = ${userEmail}`
					)
				)
			)
			.limit(1);

		if (authorizedRows.length === 0) {
			return fail('You are not authorized to access this attachment', 403);
		}
	}

	const dispositionName = safeName.replace(/["\\;\r\n]/g, '_');

	try {
		const data = await readFile(path.join(UPLOAD_DIR, safeName));
		return new Response(data, {
			status: 200,
			headers: {
				'Content-Type': contentType,
				'Content-Disposition': `inline; filename="${dispositionName}"`,
				'X-Content-Type-Options': 'nosniff',
				'Cache-Control': 'private, max-age=3600'
			}
		});
	} catch {
		return fail('File not found', 404);
	}
};
