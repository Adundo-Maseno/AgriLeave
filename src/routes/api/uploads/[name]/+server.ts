import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RequestHandler } from './$types';
import { fail, requireUser } from '$lib/server/http';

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

	try {
		const data = await readFile(path.join(UPLOAD_DIR, safeName));
		return new Response(data, {
			status: 200,
			headers: {
				'Content-Type': contentType,
				'Content-Disposition': `inline; filename="${safeName}"`,
				'Cache-Control': 'private, max-age=3600'
			}
		});
	} catch {
		return fail('File not found', 404);
	}
};
