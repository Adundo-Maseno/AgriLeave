<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, ApiError } from '$lib/api';
	import { notifySuccess, notifyError, toastState, dismissToast } from '$lib/toast.svelte';

	let { data } = $props();

	let email = $state('');
	let password = $state('');
	let showPassword = $state(false);
	let submitting = $state(false);
	let errorMsg = $state('');

	$effect(() => {
		if (data?.oauthError && !errorMsg) {
			errorMsg = data.oauthError;
		}
	});

	// Forced password change modal state
	let showForceChangeModal = $state(false);
	let currentPasswordForChange = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let changingPassword = $state(false);
	let changeError = $state('');

	async function handleLogin(e: SubmitEvent) {
		e.preventDefault();
		errorMsg = '';
		if (!email.trim() || !password) {
			errorMsg = 'Please enter both your email address and password.';
			return;
		}
		submitting = true;
		try {
			const res = await api.login(email.trim().toLowerCase(), password);
			if (res.user.mustChangePassword) {
				currentPasswordForChange = password;
				showForceChangeModal = true;
				return;
			}
			notifySuccess(`Welcome back, ${res.user.name}!`);
			await goto('/');
		} catch (err) {
			errorMsg = err instanceof ApiError ? err.message : 'Unable to sign in. Please try again.';
		} finally {
			submitting = false;
		}
	}

	async function handleForcePasswordChange(e: SubmitEvent) {
		e.preventDefault();
		changeError = '';
		if (newPassword.length < 8) {
			changeError = 'New password must be at least 8 characters long.';
			return;
		}
		if (newPassword !== confirmPassword) {
			changeError = 'Passwords do not match.';
			return;
		}
		if (newPassword === currentPasswordForChange) {
			changeError = 'Please choose a different password from your temporary password.';
			return;
		}
		changingPassword = true;
		try {
			await api.changePassword(currentPasswordForChange, newPassword);
			notifySuccess('Password updated successfully. Signing you in...');
			showForceChangeModal = false;
			await goto('/');
		} catch (err) {
			changeError = err instanceof ApiError ? err.message : 'Failed to update password.';
		} finally {
			changingPassword = false;
		}
	}
</script>

<div class="min-h-screen bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950 flex flex-col justify-center items-center p-4 sm:p-6">
	<!-- Toast Notifications -->
	{#if toastState.items.length > 0}
		<div class="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full">
			{#each toastState.items as t (t.id)}
				<div
					class="flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium animate-slide-up {t.kind === 'success'
						? 'bg-emerald-50 border-emerald-200 text-emerald-900'
						: t.kind === 'error'
							? 'bg-rose-50 border-rose-200 text-rose-900'
							: 'bg-white border-slate-200 text-slate-800'}"
				>
					<span class="flex-1">{t.message}</span>
					<button
						type="button"
						onclick={() => dismissToast(t.id)}
						class="text-slate-400 hover:text-slate-700 cursor-pointer"
						aria-label="Dismiss"
					>
						<i class="fa-solid fa-xmark"></i>
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<div class="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden animate-slide-up">
		<!-- Brand Header -->
		<div class="bg-slate-900 px-8 py-7 text-center border-b border-slate-800">
			<div class="inline-flex items-center justify-center rounded-xl bg-white px-4 py-2.5 shadow-lg shadow-emerald-900/40 mb-3">
				<img
					src="/images/agri-experience-logo.png"
					alt="Agri Experience Limited"
					class="h-11 w-auto object-contain"
				/>
			</div>
			<h1 class="text-xl font-bold text-white tracking-tight">Agri Experience Limited</h1>
			<p class="text-xs font-medium text-emerald-400 uppercase tracking-widest mt-1">
				AgriLeave Management System
			</p>
		</div>

		<!-- Login Form -->
		<form onsubmit={handleLogin} class="p-8 space-y-5">
			<div>
				<h2 class="text-lg font-bold text-slate-900">Sign in to your account</h2>
				<p class="text-sm text-slate-500 mt-0.5">Use your Agri Experience work email and password.</p>
			</div>

			{#if errorMsg}
				<div class="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-start gap-2.5">
					<i class="fa-solid fa-circle-exclamation mt-0.5"></i>
					<span>{errorMsg}</span>
				</div>
			{/if}

			<div>
				<label for="login-email" class="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
					Work Email
				</label>
				<div class="relative">
					<i class="fa-solid fa-envelope absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm"></i>
					<input
						id="login-email"
						type="email"
						bind:value={email}
						required
						autocomplete="email"
						placeholder="name@agri-experience.com"
						class="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition"
					/>
				</div>
			</div>

			<div>
				<label for="login-password" class="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
					Password
				</label>
				<div class="relative">
					<i class="fa-solid fa-lock absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm"></i>
					<input
						id="login-password"
						type={showPassword ? 'text' : 'password'}
						bind:value={password}
						required
						autocomplete="current-password"
						placeholder="Enter your password"
						class="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition"
					/>
					<button
						type="button"
						onclick={() => (showPassword = !showPassword)}
						class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
						aria-label={showPassword ? 'Hide password' : 'Show password'}
					>
						<i class="fa-solid {showPassword ? 'fa-eye-slash' : 'fa-eye'} text-sm"></i>
					</button>
				</div>
			</div>

			<button
				type="submit"
				disabled={submitting}
				class="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm shadow-sm shadow-emerald-600/20 transition flex items-center justify-center gap-2 cursor-pointer"
			>
				{#if submitting}
					<i class="fa-solid fa-circle-notch fa-spin"></i>
					<span>Signing in...</span>
				{:else}
					<i class="fa-solid fa-right-to-bracket"></i>
					<span>Sign In</span>
				{/if}
			</button>

			<div class="relative flex items-center py-1">
				<div class="flex-grow border-t border-slate-200"></div>
				<span class="mx-3 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
					or
				</span>
				<div class="flex-grow border-t border-slate-200"></div>
			</div>

			<a
				href="/api/auth/google"
				class="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-semibold text-sm shadow-xs transition flex items-center justify-center gap-2.5"
			>
				<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
					<path
						fill="#4285F4"
						d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
					/>
					<path
						fill="#34A853"
						d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
					/>
					<path
						fill="#FBBC05"
						d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
					/>
					<path
						fill="#EA4335"
						d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
					/>
				</svg>
				<span>Continue with Google</span>
			</a>
		</form>

		<div class="px-8 py-4 bg-slate-50 border-t border-slate-100 text-center text-xs text-slate-500">
			Need access or password reset? Contact HR or System Administration.
		</div>
	</div>
</div>

<!-- Forced Password Change Modal -->
{#if showForceChangeModal}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-5 bg-amber-50 border-b border-amber-200 flex items-start gap-3">
				<div class="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
					<i class="fa-solid fa-shield-halved"></i>
				</div>
				<div>
					<h3 class="text-base font-bold text-slate-900">Password Change Required</h3>
					<p class="text-xs text-slate-600 mt-0.5">
						For your security, please set a personal password before continuing.
					</p>
				</div>
			</div>

			<form onsubmit={handleForcePasswordChange} class="p-6 space-y-4">
				{#if changeError}
					<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
						{changeError}
					</div>
				{/if}

				<div>
					<label for="new-pw" class="block text-xs font-semibold text-slate-700 mb-1">
						New Password (min 8 characters)
					</label>
					<input
						id="new-pw"
						type="password"
						bind:value={newPassword}
						required
						minlength="8"
						class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
					/>
				</div>

				<div>
					<label for="confirm-pw" class="block text-xs font-semibold text-slate-700 mb-1">
						Confirm New Password
					</label>
					<input
						id="confirm-pw"
						type="password"
						bind:value={confirmPassword}
						required
						minlength="8"
						class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
					/>
				</div>

				<button
					type="submit"
					disabled={changingPassword}
					class="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm transition cursor-pointer"
				>
					{changingPassword ? 'Updating Password...' : 'Update Password & Continue'}
				</button>
			</form>
		</div>
	</div>
{/if}
