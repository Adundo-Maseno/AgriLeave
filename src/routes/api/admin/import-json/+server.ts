import type { RequestHandler } from './$types';
import { fail, fromEngineResult, readJsonBody, requireAdminOrHR } from '$lib/server/http';
import { importLegacyJsonData } from '$lib/server/json-importer';

interface ImportJsonBody {
	[key: string]: unknown;
	staffJson?: unknown;
	applicationsJson?: unknown;
}

export const POST: RequestHandler = async (event) => {
	const auth = requireAdminOrHR(event);
	if (auth.response) return auth.response;
	if (auth.user.role !== 'admin') {
		return fail('System Administrator access required', 403);
	}

	const body = await readJsonBody<ImportJsonBody>(event.request);
	if (!body) return fail('Invalid JSON body', 400);

	const res = await importLegacyJsonData(auth.user, {
		staffJson: body.staffJson,
		applicationsJson: body.applicationsJson
	});

	return fromEngineResult(res);
};
