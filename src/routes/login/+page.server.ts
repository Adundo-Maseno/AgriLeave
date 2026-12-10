import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	return {
		googleAuthEnabled: Boolean(
			process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
		),
		oauthError: url.searchParams.get('error') || ''
	};
};
