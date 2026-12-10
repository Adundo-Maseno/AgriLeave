import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	clearMustChangePassword,
	createSession,
	findActiveStaffByEmail,
	setSessionCookie
} from '$lib/server/auth';

const OAUTH_STATE_COOKIE = 'agrileave_oauth_state';

function loginError(message: string): never {
	throw redirect(302, `/login?error=${encodeURIComponent(message)}`);
}

export const GET: RequestHandler = async ({ cookies, url }) => {
	const errorParam = url.searchParams.get('error');
	if (errorParam) {
		loginError(`Google Sign-In cancelled or failed (${errorParam}).`);
	}

	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const expectedState = cookies.get(OAUTH_STATE_COOKIE);
	cookies.delete(OAUTH_STATE_COOKIE, { path: '/' });

	if (!code || !state || !expectedState || state !== expectedState) {
		loginError('Invalid or expired Google Sign-In state. Please try again.');
	}

	const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
	const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
	if (!clientId || !clientSecret) {
		loginError('Google Sign-In is not configured on this server.');
	}

	const redirectUri =
		process.env.GOOGLE_REDIRECT_URI?.trim() || `${url.origin}/api/auth/google/callback`;

	const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			code,
			client_id: clientId,
			client_secret: clientSecret,
			redirect_uri: redirectUri,
			grant_type: 'authorization_code'
		})
	});

	if (!tokenRes.ok) {
		loginError('Failed to verify Google authorization code. Please try again.');
	}

	const tokenData = (await tokenRes.json()) as { access_token?: string };
	if (!tokenData.access_token) {
		loginError('Google did not return an access token.');
	}

	const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
		headers: { Authorization: `Bearer ${tokenData.access_token}` }
	});

	if (!profileRes.ok) {
		loginError('Unable to fetch your Google account profile.');
	}

	const profile = (await profileRes.json()) as {
		email?: string;
		email_verified?: boolean;
	};

	if (!profile.email || !profile.email_verified) {
		loginError('Your Google account email is not verified.');
	}

	const staffUser = await findActiveStaffByEmail(profile.email);
	if (!staffUser) {
		loginError(
			`No active AgriLeave account found for ${profile.email}. Please contact HR or System Administration.`
		);
	}

	if (staffUser.mustChangePassword) {
		await clearMustChangePassword(staffUser.id);
	}

	const sessionToken = await createSession(staffUser.id);
	setSessionCookie(cookies, sessionToken);

	throw redirect(302, '/');
};
