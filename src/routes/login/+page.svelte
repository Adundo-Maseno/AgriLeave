<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, ApiError } from '$lib/api';
	import { notifySuccess, notifyError, toastState, dismissToast } from '$lib/toast.svelte';
	import { focusTrap } from '$lib/actions/focusTrap';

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
	let showCurrentPasswordInput = $state(false);
	let currentPasswordForChange = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let changingPassword = $state(false);
	let changeError = $state('');

	onMount(async () => {
		if (page.url.searchParams.get('forcePasswordChange') === '1') {
			showCurrentPasswordInput = true;
			showForceChangeModal = true;
			return;
		}
		try {
			const res = await api.me();
			if (res.user?.mustChangePassword) {
				showCurrentPasswordInput = true;
				showForceChangeModal = true;
			}
		} catch {
			// Not authenticated; remain on login form
		}
	});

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
				showCurrentPasswordInput = false;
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
		if (showCurrentPasswordInput && !currentPasswordForChange) {
			changeError = 'Please enter your current temporary password.';
			return;
		}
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

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && showForceChangeModal && !changingPassword) {
			showForceChangeModal = false;
		}
	}}
/>

<div class="relative min-h-dvh glass-canvas flex flex-col justify-center items-center py-6 px-4 sm:p-6 overflow-x-clip">
	<!-- Eased Top-Down Botanical Slate Backdrop -->
	<div
		class="pointer-events-none absolute inset-x-0 top-0 h-[58vh] min-h-[380px] shade-login-top"
		aria-hidden="true"
	></div>

	<!-- Toast Notifications -->
	{#if toastState.items.length > 0}
		<div
			role="status"
			aria-live="polite"
			class="fixed top-[max(1rem,env(safe-area-inset-top))] inset-x-4 sm:inset-x-auto sm:right-4 z-50 flex flex-col gap-2 sm:max-w-sm sm:w-full pointer-events-none print:hidden"
		>
			{#each toastState.items as t (t.id)}
				<div
					class="pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border backdrop-blur-md text-sm font-medium animate-slide-up {t.kind === 'success'
						? 'bg-brand-green-50/90 border-brand-green-200/80 text-brand-green-900'
						: t.kind === 'error'
							? 'bg-rose-50/88 border-rose-200/80 text-rose-900'
							: t.kind === 'warning'
								? 'bg-amber-50/88 border-amber-200/80 text-amber-900'
								: 'glass-card-strong text-slate-800'}"
				>
					<span class="flex-1 text-pretty">{t.message}</span>
					<button
						type="button"
						onclick={() => dismissToast(t.id)}
						class="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 rounded-lg flex items-center justify-center text-agri-muted hover:text-agri-ink hover:bg-black/5 transition-ui cursor-pointer"
						aria-label="Dismiss"
					>
						<i class="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<div class="relative z-10 w-full max-w-[440px] glass-card-strong rounded-2xl overflow-hidden animate-slide-up">
		<!-- Crisp Dual-Tone Corporate Accent Bar -->
		<div class="h-[3px] w-full brand-accent-bar" aria-hidden="true"></div>

		<!-- Brand Header (Transparent Logo on Clean Editorial Surface) -->
		<div class="px-5 pt-6 pb-5 sm:px-8 sm:pt-8 sm:pb-6 text-center bg-white/80 border-b border-agri-ink/8">
			<img
				src="/images/agri-experience-logo.png"
				alt="Agri Experience Limited"
				class="logo-transparent h-12 w-auto object-contain mx-auto mb-4"
			/>
			<h1 class="font-display text-2xl font-bold text-agri-ink tracking-tight">Agri Experience Limited</h1>
			<p class="text-xs font-medium italic text-brand-green-dark mt-1 tracking-wide">
				making every season count
			</p>
			<p class="text-xs text-agri-ink/75 mt-2">
				AgriLeave Staff Leave &amp; Coverage Portal
			</p>
		</div>

		<!-- Login Form -->
		<form onsubmit={handleLogin} class="p-5 sm:p-8 space-y-5">
			<div>
				<h2 class="text-base font-bold text-agri-ink tracking-tight">Sign in to your account</h2>
				<p class="text-sm text-agri-ink/75 mt-0.5">
					Use your Agri Experience work email and password.
				</p>
			</div>

			{#if errorMsg}
				<div role="alert" class="p-3.5 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-700 text-sm flex items-start gap-2.5">
					<i class="fa-solid fa-circle-exclamation mt-0.5 shrink-0" aria-hidden="true"></i>
					<span class="text-pretty">{errorMsg}</span>
				</div>
			{/if}

			<div>
				<label
					for="login-email"
					class="block text-xs font-semibold uppercase tracking-wider text-agri-ink/75 mb-1.5"
				>
					Work Email
				</label>
				<div class="relative">
					<i class="fa-solid fa-envelope absolute left-3.5 top-1/2 -translate-y-1/2 text-agri-muted text-sm pointer-events-none" aria-hidden="true"></i>
					<input
						id="login-email"
						type="email"
						bind:value={email}
						required
						autocomplete="email"
						placeholder="name@agri-experience.com"
						class="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl border border-agri-ink/14 bg-white text-base sm:text-sm text-agri-ink placeholder:text-agri-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/30 focus-visible:border-brand-green-dark transition-ui"
					/>
				</div>
			</div>

			<div>
				<label
					for="login-password"
					class="block text-xs font-semibold uppercase tracking-wider text-agri-ink/75 mb-1.5"
				>
					Password
				</label>
				<div class="relative">
					<i class="fa-solid fa-lock absolute left-3.5 top-1/2 -translate-y-1/2 text-agri-muted text-sm pointer-events-none" aria-hidden="true"></i>
					<input
						id="login-password"
						type={showPassword ? 'text' : 'password'}
						bind:value={password}
						required
						autocomplete="current-password"
						placeholder="Enter your password"
						class="w-full min-h-[44px] pl-10 pr-12 py-2.5 rounded-xl border border-agri-ink/14 bg-white text-base sm:text-sm text-agri-ink placeholder:text-agri-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/30 focus-visible:border-brand-green-dark transition-ui"
					/>
					<button
						type="button"
						onclick={() => (showPassword = !showPassword)}
						class="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] w-11 h-11 rounded-lg flex items-center justify-center text-agri-muted hover:text-agri-ink transition-ui cursor-pointer"
						aria-label={showPassword ? 'Hide password' : 'Show password'}
					>
						<i class="fa-solid {showPassword ? 'fa-eye-slash' : 'fa-eye'} text-sm" aria-hidden="true"></i>
					</button>
				</div>
			</div>

			<button
				type="submit"
				disabled={submitting}
				class="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-60 text-white font-semibold text-sm shadow-sm shadow-brand-green-dark/20 transition-ui pressable flex items-center justify-center gap-2 cursor-pointer"
			>
				{#if submitting}
					<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>
					<span>Signing in...</span>
				{:else}
					<i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i>
					<span>Sign In</span>
				{/if}
			</button>

			{#if data?.googleAuthEnabled}
				<div class="relative flex items-center py-0.5">
					<div class="flex-grow border-t border-agri-ink/10"></div>
					<span class="mx-3 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-agri-muted">
						or
					</span>
					<div class="flex-grow border-t border-agri-ink/10"></div>
				</div>

				<a
					href="/api/auth/google"
					class="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-white/75 hover:bg-white border border-agri-ink/14 hover:border-agri-ink/25 text-agri-ink font-semibold text-sm shadow-2xs transition-ui pressable flex items-center justify-center gap-2.5"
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
			{/if}
		</form>

		<div class="px-5 sm:px-8 py-4 bg-white/45 border-t border-agri-ink/8 text-center text-xs text-agri-muted">
			Need access or password reset? Contact HR or System Administration.
		</div>
	</div>
</div>

<!-- Forced Password Change Modal -->
{#if showForceChangeModal}
	<div
		use:focusTrap
		role="dialog"
		aria-modal="true"
		aria-labelledby="force-pw-title"
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/70 backdrop-blur-sm p-0 sm:p-4 animate-fade-in"
	>
		<div class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] pb-[env(safe-area-inset-bottom)] overflow-y-auto overflow-hidden animate-modal-pop">
			<div class="h-[2px] w-full brand-accent-bar shrink-0" aria-hidden="true"></div>
			<div class="px-5 py-4 sm:px-6 sm:py-5 bg-amber-50/70 border-b border-amber-200/80 flex items-start gap-3">
				<div class="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
					<i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
				</div>
				<div>
					<h2 id="force-pw-title" class="text-base font-bold text-agri-ink">Password Change Required</h2>
					<p class="text-xs text-agri-muted mt-0.5">
						For your security, please set a personal password before continuing.
					</p>
				</div>
			</div>

			<form onsubmit={handleForcePasswordChange} class="p-5 sm:p-6 space-y-4">
				{#if changeError}
					<div role="alert" class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
						{changeError}
					</div>
				{/if}

				{#if showCurrentPasswordInput}
					<div>
						<label for="current-pw" class="block text-xs font-semibold text-agri-ink/75 mb-1">
							Current / Temporary Password
						</label>
						<input
							id="current-pw"
							type="password"
							bind:value={currentPasswordForChange}
							required
							autocomplete="current-password"
							class="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-ink/14 bg-white text-base sm:text-sm text-agri-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/30 focus-visible:border-brand-green-dark transition-ui"
						/>
					</div>
				{/if}

				<div>
					<label for="new-pw" class="block text-xs font-semibold text-agri-ink/75 mb-1">
						New Password (min 8 characters)
					</label>
					<input
						id="new-pw"
						type="password"
						bind:value={newPassword}
						required
						minlength="8"
						class="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-ink/14 bg-white text-base sm:text-sm text-agri-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/30 focus-visible:border-brand-green-dark transition-ui"
					/>
				</div>

				<div>
					<label for="confirm-pw" class="block text-xs font-semibold text-agri-ink/75 mb-1">
						Confirm New Password
					</label>
					<input
						id="confirm-pw"
						type="password"
						bind:value={confirmPassword}
						required
						minlength="8"
						class="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-ink/14 bg-white text-base sm:text-sm text-agri-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/30 focus-visible:border-brand-green-dark transition-ui"
					/>
				</div>

				<button
					type="submit"
					disabled={changingPassword}
					class="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-60 text-white font-semibold text-sm transition-ui pressable cursor-pointer"
				>
					{changingPassword ? 'Updating Password...' : 'Update Password & Continue'}
				</button>
			</form>
		</div>
	</div>
{/if}
