import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { RequestHandler } from './$types';
import { fail, ok, requireUser } from '$lib/server/http';

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(os.tmpdir(), 'agrileave-uploads');

function matchesMagicBytes(ext: string, buffer: Buffer): boolean {
	if (ext === '.pdf') {
		return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
	}
	if (ext === '.png') {
		return (
			buffer.length >= 4 &&
			buffer[0] === 0x89 &&
			buffer[1] === 0x50 &&
			buffer[2] === 0x4e &&
			buffer[3] === 0x47
		);
	}
	if (ext === '.jpg' || ext === '.jpeg') {
		return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
	}
	return false;
}

export const POST: RequestHandler = async (event) => {
	const auth = requireUser(event);
	if (auth.response) return auth.response;

	let formData: FormData;
	try {
		formData = await event.request.formData();
	} catch {
		return fail('Expected multipart/form-data upload', 400);
	}

	const file = formData.get('file');
	if (!file || !(file instanceof File)) {
		return fail('No file provided', 400);
	}

	if (file.size === 0) {
		return fail('Uploaded file is empty', 400);
	}

	if (file.size > MAX_FILE_SIZE) {
		return fail('File exceeds the 5 MB maximum size limit', 400);
	}

	const originalName = path.basename(file.name || 'document');
	const ext = path.extname(originalName).toLowerCase();
	if (!ALLOWED_EXTENSIONS.has(ext)) {
		return fail('Unsupported file type. Allowed: PDF, JPG, JPEG, PNG', 400);
	}

	const buffer = Buffer.from(await file.arrayBuffer());
	if (!matchesMagicBytes(ext, buffer)) {
		return fail('File content does not match its declared file type', 400);
	}

	const baseName = path
		.basename(originalName, ext)
		.replace(/[^a-zA-Z0-9_-]/g, '_')
		.slice(0, 60) || 'document';
	const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${baseName}${ext}`;

	try {
		await mkdir(UPLOAD_DIR, { recursive: true });
		await writeFile(path.join(UPLOAD_DIR, safeName), buffer);
	} catch (err) {
		console.error('[api/uploads] file write error:', err);
		return fail('Failed to store uploaded file', 500);
	}

	return ok(
		{
			url: `/api/uploads/${encodeURIComponent(safeName)}`,
			name: originalName,
			size: file.size
		},
		201
	);
};
