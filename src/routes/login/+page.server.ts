import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals }) => {
	if (locals.user && !locals.user.mustChangePassword) {
		throw redirect(302, '/');
	}
	return {
		googleAuthEnabled: Boolean(
			process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
		),
		oauthError: url.searchParams.get('error') || '',
		mustChangePassword: Boolean(locals.user?.mustChangePassword)
	};
};
