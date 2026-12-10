import crypto from 'node:crypto';
import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const OAUTH_STATE_COOKIE = 'agrileave_oauth_state';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
	const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

	if (!clientId || !clientSecret) {
		throw redirect(
			302,
			'/login?error=' +
				encodeURIComponent(
					'Google Sign-In is not configured on this server yet. Please sign in with your work email and password.'
				)
		);
	}

	const redirectUri =
		process.env.GOOGLE_REDIRECT_URI?.trim() || `${url.origin}/api/auth/google/callback`;
	const state = crypto.randomBytes(24).toString('hex');

	cookies.set(OAUTH_STATE_COOKIE, state, {
		httpOnly: true,
		sameSite: 'lax',
		path: '/',
		secure: process.env.NODE_ENV === 'production',
		maxAge: 600
	});

	const params = new URLSearchParams({
		client_id: clientId,
		redirect_uri: redirectUri,
		response_type: 'code',
		scope: 'openid email profile',
		state,
		prompt: 'select_account'
	});

	throw redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
};
