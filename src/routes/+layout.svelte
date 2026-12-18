<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { api, ApiError } from '$lib/api';
	import { appState, getInitialViewFromUrl, navigateToApplyLeave, setActiveView, type ViewId } from '$lib/nav.svelte';
	import { getInitials } from '$lib/format';
	import { toastState, dismissToast, notifySuccess } from '$lib/toast.svelte';
	import { focusTrap } from '$lib/actions/focusTrap';
	import AiAssistantWidget from '$lib/components/AiAssistantWidget.svelte';

	let { children } = $props();

	const isLoginPage = $derived(page.url.pathname.startsWith('/login'));
	const user = $derived(appState.bootstrap?.user);
	const role = $derived((user?.role || 'staff').toLowerCase());
	const isSupervisorOrAbove = $derived(
		['supervisor', 'hr', 'admin'].includes(role)
	);
	const isAdminOrHR = $derived(['hr', 'admin'].includes(role));
	const isAdmin = $derived(role === 'admin');
	const isSuperAdmin = $derived(Boolean(user?.isSuperAdmin));
	const config = $derived(appState.bootstrap?.dashboard?.config ?? {});

	$effect(() => {
		if (
			isSuperAdmin &&
			(appState.activeView === 'apply' ||
				appState.activeView === 'my-applications' ||
				appState.activeView === 'handover')
		) {
			setActiveView('dashboard');
		}
	});

	type NavSection = 'Overview' | 'Leave & Coverage' | 'Management';
	type NavItem = {
		id: ViewId;
		label: string;
		shortLabel: string;
		icon: string;
		section: NavSection;
		badge?: number;
		visible: boolean;
	};

	const navItems = $derived.by(() => {
		const items: NavItem[] = [
			{
				id: 'dashboard',
				label: 'Dashboard',
				shortLabel: 'Home',
				icon: 'fa-gauge-high',
				section: 'Overview',
				visible: true
			},
			{
				id: 'apply',
				label: 'Apply Leave',
				shortLabel: 'Apply',
				icon: 'fa-calendar-plus',
				section: 'Leave & Coverage',
				visible: !isSuperAdmin
			},
			{
				id: 'my-applications',
				label: 'My Applications',
				shortLabel: 'Leaves',
				icon: 'fa-file-lines',
				section: 'Leave & Coverage',
				visible: !isSuperAdmin
			},
			{
				id: 'handover',
				label: config.feature_compensation_leave === 'false' ? 'Handover' : 'Handover & TOIL',
				shortLabel: 'Handover',
				icon: 'fa-handshake',
				section: 'Leave & Coverage',
				badge: appState.bootstrap?.dashboard?.pendingHandoversCount || 0,
				visible: !isSuperAdmin
			},
			{
				id: 'team',
				label: 'Team Approvals',
				shortLabel: 'Team',
				icon: 'fa-user-check',
				section: 'Management',
				badge: appState.bootstrap?.dashboard?.pendingApprovalsCount || 0,
				visible: isSupervisorOrAbove
			},
			{
				id: 'hr',
				label: 'HR Dashboard',
				shortLabel: 'HR',
				icon: 'fa-chart-pie',
				section: 'Management',
				visible: isAdminOrHR
			},
			{
				id: 'staff',
				label: 'Staff Management',
				shortLabel: 'Staff',
				icon: 'fa-users-gear',
				section: 'Management',
				visible: isAdminOrHR
			},
			{
				id: 'reports',
				label: 'Reports',
				shortLabel: 'Reports',
				icon: 'fa-chart-line',
				section: 'Management',
				visible: isAdminOrHR
			},
			{
				id: 'admin',
				label: 'System Admin',
				shortLabel: 'Admin',
				icon: 'fa-sliders',
				section: 'Management',
				visible: isAdmin
			}
		];
		return items.filter((i) => i.visible);
	});

	const overflowNavItems = $derived(navItems.slice(4));
	const overflowBadgeCount = $derived(
		overflowNavItems.reduce((sum, item) => sum + (item.badge || 0), 0)
	);
	const isOverflowActive = $derived(
		overflowNavItems.some((item) => item.id === appState.activeView)
	);

	const navGroups = $derived.by(() => {
		const order: NavSection[] = ['Overview', 'Leave & Coverage', 'Management'];
		return order
			.map((section) => ({
				section,
				items: navItems.filter((item) => item.section === section)
			}))
			.filter((group) => group.items.length > 0);
	});

	const activeNavItem = $derived(navItems.find((n) => n.id === appState.activeView));

	let initializing = false;
	let loggingOut = $state(false);
	let initError = $state('');
	let isDesktop = $state(true);

	$effect(() => {
		if (typeof window === 'undefined') return;
		const mq = window.matchMedia('(min-width: 1024px)');
		isDesktop = mq.matches;
		const onChange = (e: MediaQueryListEvent) => {
			isDesktop = e.matches;
		};
		mq.addEventListener('change', onChange);
		return () => mq.removeEventListener('change', onChange);
	});

	let showCommandPalette = $state(false);
	let paletteQuery = $state('');
	let paletteIndex = $state(0);
	let paletteInputEl = $state<HTMLInputElement | null>(null);

	type PaletteEntry = {
		id: string;
		label: string;
		section: string;
		icon: string;
		badge?: number;
		keywords?: string;
		danger?: boolean;
		run: () => void;
	};

	const paletteEntries = $derived.by((): PaletteEntry[] => {
		const navEntries: PaletteEntry[] = navItems.map((item) => ({
			id: `nav-${item.id}`,
			label: item.label,
			section: item.section,
			icon: item.icon,
			badge: item.badge,
			keywords: `${item.shortLabel} ${item.id}`,
			run: () => setActiveView(item.id)
		}));

		const quickActions: PaletteEntry[] = [
			{
				id: 'action-apply-leave',
				label: 'Apply for Leave',
				section: 'Quick Actions',
				icon: 'fa-calendar-plus',
				keywords: 'new request vacation sick toil annual',
				run: () => navigateToApplyLeave(null)
			},
			{
				id: 'action-account-password',
				label: 'Account & Password',
				section: 'Quick Actions',
				icon: 'fa-user-shield',
				keywords: 'profile security change password settings',
				run: () => openAccountModal()
			},
			{
				id: 'action-sign-out',
				label: 'Sign Out',
				section: 'Quick Actions',
				icon: 'fa-right-from-bracket',
				keywords: 'logout exit session',
				danger: true,
				run: () => {
					void handleLogout();
				}
			}
		];

		return [...navEntries, ...quickActions];
	});

	const filteredPaletteEntries = $derived.by(() => {
		const q = paletteQuery.trim().toLowerCase();
		if (!q) return paletteEntries;
		return paletteEntries.filter((entry) => {
			const hay = `${entry.label} ${entry.section} ${entry.keywords ?? ''}`.toLowerCase();
			return hay.includes(q);
		});
	});

	$effect(() => {
		const len = filteredPaletteEntries.length;
		if (len === 0 || paletteIndex >= len) {
			paletteIndex = 0;
		}
	});

	function resolveAuthorizedView(candidate: ViewId | null): ViewId {
		if (candidate && navItems.some((item) => item.id === candidate)) {
			return candidate;
		}
		return 'dashboard';
	}

	function openCommandPalette() {
		if (isLoginPage || !user) return;
		appState.sidebarOpen = false;
		paletteQuery = '';
		paletteIndex = 0;
		showCommandPalette = true;
		queueMicrotask(() => {
			paletteInputEl?.focus();
		});
	}

	function closeCommandPalette() {
		showCommandPalette = false;
		paletteQuery = '';
		paletteIndex = 0;
	}

	function executePaletteEntry(entry: PaletteEntry) {
		closeCommandPalette();
		entry.run();
	}

	function handlePaletteKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			closeCommandPalette();
			return;
		}
		const total = filteredPaletteEntries.length;
		if (total === 0) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			paletteIndex = (paletteIndex + 1) % total;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			paletteIndex = (paletteIndex - 1 + total) % total;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const selected = filteredPaletteEntries[paletteIndex] ?? filteredPaletteEntries[0];
			if (selected) executePaletteEntry(selected);
		}
	}

	function handlePopState() {
		if (isLoginPage || !appState.bootstrap) return;
		const target = resolveAuthorizedView(getInitialViewFromUrl());
		setActiveView(target, { syncUrl: false });
	}

	let accountModalOpen = $state(false);
	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let showPasswords = $state(false);
	let pwError = $state('');
	let changingPassword = $state(false);

	function openAccountModal() {
		appState.sidebarOpen = false;
		currentPassword = '';
		newPassword = '';
		confirmPassword = '';
		showPasswords = false;
		pwError = '';
		accountModalOpen = true;
	}

	function closeAccountModal() {
		if (changingPassword) return;
		accountModalOpen = false;
		currentPassword = '';
		newPassword = '';
		confirmPassword = '';
		pwError = '';
	}

	async function handleChangePassword(e: SubmitEvent) {
		e.preventDefault();
		pwError = '';
		if (!currentPassword) {
			pwError = 'Please enter your current password.';
			return;
		}
		if (newPassword.length < 8) {
			pwError = 'New password must be at least 8 characters long.';
			return;
		}
		if (newPassword !== confirmPassword) {
			pwError = 'New password and confirmation do not match.';
			return;
		}
		if (newPassword === currentPassword) {
			pwError = 'New password must be different from your current password.';
			return;
		}
		changingPassword = true;
		try {
			await api.changePassword(currentPassword, newPassword);
			notifySuccess('Password updated successfully.');
			changingPassword = false;
			closeAccountModal();
		} catch (err) {
			pwError =
				err instanceof ApiError
					? err.message
					: 'Unable to update password. Please try again.';
			changingPassword = false;
		}
	}

	async function initSession() {
		if (isLoginPage) {
			appState.loading = false;
			return;
		}
		if (initializing) return;
		initializing = true;
		initError = '';
		appState.loading = true;
		try {
			appState.bootstrap = await api.getBootstrap();
			if (appState.bootstrap.user?.mustChangePassword) {
				await goto('/login?forcePasswordChange=1');
			} else {
				const initialView = resolveAuthorizedView(getInitialViewFromUrl());
				setActiveView(initialView, { replace: true });
			}
		} catch (err) {
			if (err instanceof ApiError && err.status === 401) {
				await goto('/login');
			} else {
				initError =
					err instanceof ApiError
						? err.message
						: 'Unable to load your workspace. Please check your connection and try again.';
			}
		} finally {
			appState.loading = false;
			initializing = false;
		}
	}

	$effect(() => {
		if (!isLoginPage && !loggingOut && !appState.bootstrap && !initializing && !initError) {
			initSession();
		} else if (isLoginPage) {
			appState.loading = false;
		}
	});

	async function handleLogout() {
		if (loggingOut) return;
		loggingOut = true;
		showCommandPalette = false;
		appState.sidebarOpen = false;
		try {
			await api.logout();
		} catch {
			// ignore
		}
		await goto('/login', { replaceState: true });
		appState.bootstrap = null;
		appState.activeView = 'dashboard';
		appState.selectedApplicationId = null;
		loggingOut = false;
		notifySuccess('Signed out.');
	}
</script>

<svelte:window
	onpopstate={handlePopState}
	onkeydown={(e) => {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
			if (!isLoginPage && user) {
				e.preventDefault();
				if (showCommandPalette) {
					closeCommandPalette();
				} else {
					openCommandPalette();
				}
			}
			return;
		}
		if (e.key !== 'Escape') return;
		if (showCommandPalette) {
			closeCommandPalette();
		} else if (accountModalOpen) {
			closeAccountModal();
		} else if (appState.sidebarOpen) {
			appState.sidebarOpen = false;
		}
	}}
/>

{#if isLoginPage}
	{@render children()}
{:else}
	<!-- Global Toasts -->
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

	<a
		href="#main-content"
		class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-brand-green-dark focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
	>
		Skip to main content
	</a>

	<div class="min-h-dvh overflow-x-clip flex bg-agri-bg glass-canvas text-agri-ink">
		<!-- Mobile Backdrop -->
		{#if appState.sidebarOpen}
			<button
				type="button"
				onclick={() => (appState.sidebarOpen = false)}
				class="fixed inset-0 z-30 bg-agri-ink/40 backdrop-blur-xs lg:hidden transition-ui print:hidden"
				aria-label="Close navigation"
			></button>
		{/if}

		<!-- Sidebar -->
		<aside
			inert={!isDesktop && !appState.sidebarOpen}
			class="fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] h-dvh pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] glass-sidebar text-agri-ink flex flex-col transition-transform duration-200 ease-out lg:relative lg:h-auto lg:pt-0 lg:pb-0 lg:w-68 lg:translate-x-0 overflow-hidden print:hidden {appState.sidebarOpen
				? 'translate-x-0'
				: '-translate-x-full'}"
		>
			<!-- Dual-Tone Corporate Accent Line -->
			<div class="relative z-20 h-0.5 w-full brand-accent-bar shrink-0" aria-hidden="true"></div>

			<!-- Brand Header (crisp white plate above #F0F5F2 sage rail so logo green+blue stays razor-sharp) -->
			<div class="relative z-10 px-5 py-5 bg-agri-surface border-b border-agri-border flex items-center justify-between gap-2">
				<div class="flex items-center gap-3 min-w-0">
					<img
						src="/images/agri-experience-logo.png"
						alt="Agri Experience Limited"
						class="logo-transparent h-9 w-auto object-contain shrink-0"
					/>
					<div class="min-w-0">
						<p class="font-semibold text-sm tracking-tight text-agri-ink truncate">AgriLeave</p>
						<p class="text-[11px] text-agri-muted truncate">Agri Experience Ltd</p>
					</div>
				</div>
				<button
					type="button"
					onclick={() => (appState.sidebarOpen = false)}
					class="lg:hidden w-11 h-11 rounded-xl flex items-center justify-center text-agri-muted hover:text-agri-ink hover:bg-agri-bg transition-ui cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					aria-label="Close menu"
				>
					<i class="fa-solid fa-xmark text-current" aria-hidden="true"></i>
				</button>
			</div>

			<!-- Nav Groups -->
			<nav class="relative z-10 flex-1 px-3 py-4 space-y-5 overflow-y-auto" aria-label="Primary navigation">
				{#each navGroups as group (group.section)}
					<div>
						<p class="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-agri-muted">
							{group.section}
						</p>
						<div class="space-y-1">
							{#each group.items as item (item.id)}
								{@const isActive = appState.activeView === item.id}
								<button
									type="button"
									onclick={() => setActiveView(item.id)}
									aria-current={isActive ? 'page' : undefined}
									class="group w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-ui pressable cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {isActive
										? 'bg-brand-blue-soft text-brand-blue font-semibold border border-brand-blue/25 shadow-[0_1px_2px_rgba(9,105,162,0.08)]'
										: 'font-medium text-agri-muted border border-transparent hover:bg-agri-surface/75 hover:text-agri-ink'}"
								>
									<span class="flex items-center gap-3 min-w-0">
										<i
											class="fa-solid {item.icon} w-4 text-center text-xs shrink-0 text-current"
											aria-hidden="true"
										></i>
										<span class="truncate">{item.label}</span>
									</span>
									{#if item.badge && item.badge > 0}
										<span class="tabular-nums px-2 py-0.5 rounded-full text-[10px] font-bold bg-status-pending-bg text-status-pending-text border border-status-pending-text/20 shrink-0">
											{item.badge}
										</span>
									{/if}
								</button>
							{/each}
						</div>
					</div>
				{/each}
			</nav>

			<!-- Sidebar Accrual Status & Footer -->
			<div class="relative z-10 p-3 border-t border-agri-border space-y-2.5">
				{#if appState.bootstrap?.dashboard?.balances?.annual}
					{@const annual = appState.bootstrap.dashboard.balances.annual}
					{@const pct = Math.min(100, Math.max(0, Math.round(((annual.accrued || 0) / Math.max(1, annual.entitlement || 21)) * 100)))}
					<div class="px-3 py-2.5 rounded-xl bg-brand-green-soft/75 border border-brand-green/20 space-y-1.5">
						<div class="flex items-center gap-2 text-[11px] font-semibold text-status-approved-text">
							<span class="status-dot-live" aria-hidden="true"></span>
							<span>Accrual System Active</span>
						</div>
						<p class="text-[11px] text-agri-muted tabular-nums">
							{annual.monthlyRate || 1.75} days/month &bull; {annual.accrued || 0}/{annual.entitlement || 21}d YTD
						</p>
						<div
							class="h-1.5 w-full rounded-full bg-agri-border overflow-hidden"
							role="progressbar"
							aria-label="Annual leave accrual progress"
							aria-valuenow={pct}
							aria-valuemin={0}
							aria-valuemax={100}
						>
							<div
								class="h-full w-full origin-left rounded-full bg-brand-green-dark transition-transform duration-200 ease-[var(--ease-out-expo)]"
								style="transform: scaleX({Math.min(100, Math.max(0, pct)) / 100})"
							></div>
						</div>
					</div>
				{/if}

				<div class="space-y-1">
					{#if user}
						<button
							type="button"
							onclick={openAccountModal}
							class="w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-agri-muted hover:bg-agri-bg hover:text-agri-ink border border-transparent hover:border-agri-border transition-ui pressable cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							<i class="fa-solid fa-user-shield w-4 text-center text-xs text-brand-blue" aria-hidden="true"></i>
							<span>Account &amp; Password</span>
						</button>
					{/if}

					<button
						type="button"
						onclick={handleLogout}
						class="w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-agri-muted hover:bg-status-rejected-bg hover:text-status-rejected-text border border-transparent hover:border-status-rejected-text/20 transition-ui pressable cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						<i class="fa-solid fa-right-from-bracket w-4 text-center text-xs text-current" aria-hidden="true"></i>
						<span>Sign Out</span>
					</button>
				</div>
			</div>
		</aside>

		<!-- Main Content -->
		<div class="relative flex-1 flex flex-col min-w-0">
			<!-- Top Bar -->
			<header class="min-h-[calc(4rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] glass-topbar px-3 sm:px-6 flex items-center justify-between gap-2 sticky top-0 z-20 print:hidden">
				<div class="pointer-events-none absolute inset-x-0 top-0 h-0.5 brand-accent-bar" aria-hidden="true"></div>
				<div class="flex items-center gap-3 min-w-0">
					<button
						type="button"
						onclick={() => (appState.sidebarOpen = true)}
						class="lg:hidden min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl border border-agri-border text-agri-ink hover:bg-agri-bg flex items-center justify-center transition-ui cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						aria-label="Open menu"
					>
						<i class="fa-solid fa-bars text-current" aria-hidden="true"></i>
					</button>
					<div class="min-w-0">
						<p class="text-sm sm:text-base font-bold text-agri-ink tracking-tight truncate leading-tight">
							{activeNavItem?.label || 'AgriLeave'}
						</p>
					</div>
				</div>

				{#if user}
					<div class="flex items-center gap-2 sm:gap-3 shrink-0">
						<button
							type="button"
							onclick={openCommandPalette}
							aria-label="Open command palette (Ctrl+K)"
							aria-keyshortcuts="Control+K Meta+K"
							class="min-h-[44px] min-w-[44px] sm:min-w-0 px-2.5 sm:px-3 py-1.5 rounded-full glass-pill hover:bg-brand-blue-soft hover:border-brand-blue/30 hover:text-brand-blue active:scale-[0.98] text-xs font-medium text-agri-ink inline-flex items-center justify-center gap-2 transition-[background-color,border-color,color,transform,box-shadow] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							<i class="fa-solid fa-magnifying-glass text-[11px] text-brand-blue" aria-hidden="true"></i>
							<span class="hidden sm:inline whitespace-nowrap">Search / Jump</span>
							<kbd class="hidden md:inline-flex items-center px-1.5 py-0.5 rounded-md bg-agri-bg border border-agri-border text-[10px] font-semibold text-agri-muted font-mono leading-none">
								Ctrl K
							</kbd>
						</button>

						<div class="hidden md:flex flex-col items-end leading-tight">
							<span class="text-xs font-semibold text-agri-ink">{user.name}</span>
							<span class="text-[11px] text-agri-muted">{user.email}</span>
						</div>

						<button
							type="button"
							onclick={openAccountModal}
							aria-label="Open account and security settings"
							class="min-h-[44px] flex items-center gap-2 pl-2 pr-3 py-1 rounded-full glass-pill hover:bg-brand-blue-soft hover:border-brand-blue/30 active:scale-[0.98] transition-[background-color,border-color,transform,box-shadow] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							<span class="w-7 h-7 rounded-full bg-brand-green-dark text-white text-[10px] font-bold flex items-center justify-center shrink-0">
								{getInitials(user.name)}
							</span>
							<span class="text-[11px] font-semibold uppercase tracking-wider text-brand-blue">
								{user.role}
							</span>
							<i class="fa-solid fa-chevron-down text-[9px] text-agri-muted" aria-hidden="true"></i>
						</button>
					</div>
				{/if}
			</header>

			<!-- Smooth Eased Top Canvas Wash -->
			<div
				class="pointer-events-none absolute inset-x-0 top-[calc(4rem+env(safe-area-inset-top))] h-64 shade-canvas-top print:hidden"
				aria-hidden="true"
			></div>

			<main id="main-content" tabindex="-1" class="relative z-10 flex-1 p-3.5 sm:p-6 lg:p-8 pb-[calc(8.5rem+env(safe-area-inset-bottom))] lg:pb-8 max-w-7xl w-full mx-auto focus:outline-none print:p-0 print:max-w-none">
				{#if appState.loading && !appState.bootstrap}
					<div role="status" aria-live="polite" class="py-20 flex items-center justify-center gap-2.5 text-sm font-medium text-agri-muted animate-fade-in">
						<i class="fa-solid fa-circle-notch fa-spin text-brand-green" aria-hidden="true"></i>
						<span>Loading AgriLeave workspace…</span>
					</div>
				{:else if initError && !appState.bootstrap}
					<div
						role="alert"
						class="max-w-md mx-auto my-16 p-6 glass-card-strong rounded-2xl border-rose-200/80 text-center space-y-4"
					>
						<div class="w-12 h-12 rounded-full bg-rose-50 text-rose-700 flex items-center justify-center mx-auto">
							<i class="fa-solid fa-triangle-exclamation text-lg" aria-hidden="true"></i>
						</div>
						<div>
							<h2 class="text-base font-bold text-agri-ink">Unable to Load Workspace</h2>
							<p class="text-xs text-agri-muted mt-1">{initError}</p>
						</div>
						<button
							type="button"
							onclick={() => initSession()}
							class="min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green text-white text-xs font-semibold transition-ui cursor-pointer inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
						>
							<i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
							<span>Retry</span>
						</button>
					</div>
				{:else}
					{@render children()}
				{/if}
			</main>
		</div>
	</div>

	<!-- Mobile Bottom Navigation Bar (< 1024px) -->
	{#if user}
		<nav
			aria-label="Mobile quick navigation"
			class="lg:hidden fixed bottom-0 inset-x-0 z-30 glass-dock pb-[env(safe-area-inset-bottom)] print:hidden"
		>
			<div class="grid {navItems.length > 4 ? 'grid-cols-5' : 'grid-cols-4'} h-16">
				{#each navItems.slice(0, 4) as item (item.id)}
					{@const isActive = appState.activeView === item.id}
					<button
						type="button"
						onclick={() => setActiveView(item.id)}
						aria-current={isActive ? 'page' : undefined}
						class="relative flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-ui active:scale-[0.94] cursor-pointer {isActive
							? 'text-brand-green-dark font-semibold'
							: 'text-agri-muted'}"
					>
						{#if isActive}
							<span class="absolute top-0 inset-x-3 h-0.5 rounded-b-full brand-accent-bar" aria-hidden="true"></span>
						{/if}
						<span class="relative inline-flex items-center justify-center">
							<i class="fa-solid {item.icon} text-base" aria-hidden="true"></i>
							{#if item.badge && item.badge > 0}
								<span class="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-agri-ink text-[9px] font-bold flex items-center justify-center tabular-nums">
									{item.badge}
								</span>
							{/if}
						</span>
						<span class="truncate max-w-[68px]">{item.shortLabel}</span>
					</button>
				{/each}
				{#if navItems.length > 4}
					<button
						type="button"
						onclick={() => (appState.sidebarOpen = true)}
						aria-label="More navigation options"
						class="relative flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-ui active:scale-[0.94] cursor-pointer {isOverflowActive
							? 'text-brand-green-dark font-semibold'
							: 'text-agri-muted'}"
					>
						{#if isOverflowActive}
							<span class="absolute top-0 inset-x-3 h-0.5 rounded-b-full brand-accent-bar" aria-hidden="true"></span>
						{/if}
						<span class="relative inline-flex items-center justify-center">
							<i class="fa-solid fa-ellipsis text-base" aria-hidden="true"></i>
							{#if overflowBadgeCount > 0}
								<span class="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-agri-ink text-[9px] font-bold flex items-center justify-center tabular-nums">
									{overflowBadgeCount}
								</span>
							{/if}
						</span>
						<span class="truncate max-w-[68px]">More</span>
					</button>
				{/if}
			</div>
		</nav>
	{/if}

	{#if user && config.feature_ai_assistant !== 'false'}
		<div class="print:hidden">
			<AiAssistantWidget />
		</div>
	{/if}

	<!-- Global Command Palette Modal -->
	{#if showCommandPalette && user}
		<div
			use:focusTrap
			class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in print:hidden"
			role="dialog"
			aria-modal="true"
			aria-label="Command palette"
			tabindex="-1"
			onclick={(e) => {
				if (e.target === e.currentTarget) closeCommandPalette();
			}}
			onkeydown={handlePaletteKeydown}
		>
			<div class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[85dvh] sm:max-h-[78vh] overflow-hidden flex flex-col animate-modal-pop">
				<div class="h-[2px] w-full brand-accent-bar shrink-0" aria-hidden="true"></div>

				<div class="px-4 py-3 border-b border-agri-border bg-white/85 flex items-center gap-2.5 shrink-0 focus-within:ring-2 focus-within:ring-inset focus-within:ring-brand-green-dark">
					<i class="fa-solid fa-magnifying-glass text-sm text-brand-green-dark shrink-0" aria-hidden="true"></i>
					<input
						bind:this={paletteInputEl}
						type="text"
						role="combobox"
						aria-expanded="true"
						aria-activedescendant={filteredPaletteEntries.length > 0 ? `cmd-opt-${paletteIndex}` : undefined}
						bind:value={paletteQuery}
						oninput={() => {
							paletteIndex = 0;
						}}
						placeholder="Jump to a section or run an action..."
						aria-label="Search navigation and quick actions"
						aria-controls="command-palette-list"
						autocomplete="off"
						class="min-h-[40px] flex-1 min-w-0 bg-transparent text-base sm:text-sm text-agri-ink placeholder:text-agri-muted focus:outline-none"
					/>
					{#if paletteQuery}
						<button
							type="button"
							onclick={() => {
								paletteQuery = '';
								paletteIndex = 0;
								paletteInputEl?.focus();
							}}
							class="min-w-[44px] min-h-[44px] rounded-lg text-agri-muted hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center transition-[background-color,color,border-color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
							aria-label="Clear search"
						>
							<i class="fa-solid fa-delete-left text-xs" aria-hidden="true"></i>
						</button>
					{/if}
					<button
						type="button"
						onclick={closeCommandPalette}
						class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-agri-muted hover:text-agri-ink hover:bg-slate-100 flex items-center justify-center transition-[background-color,color,border-color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
						aria-label="Close command palette"
					>
						<i class="fa-solid fa-xmark text-sm" aria-hidden="true"></i>
					</button>
				</div>

				<div
					id="command-palette-list"
					role="listbox"
					aria-label="Available views and actions"
					class="flex-1 overflow-y-auto p-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-2 space-y-1"
				>
					{#if filteredPaletteEntries.length === 0}
						<div class="py-10 px-4 text-center space-y-1">
							<p class="text-sm font-semibold text-slate-800">No matching commands</p>
							<p class="text-xs text-agri-muted">Try searching for Dashboard, Apply, Handover, or Password.</p>
						</div>
					{:else}
						{#each filteredPaletteEntries as entry, idx (entry.id)}
							{@const isSelected = idx === paletteIndex}
							<button
								id="cmd-opt-{idx}"
								type="button"
								role="option"
								aria-selected={isSelected}
								onmouseenter={() => (paletteIndex = idx)}
								onclick={() => executePaletteEntry(entry)}
								class="w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-[background-color,color,border-color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue {isSelected
									? entry.danger
										? 'bg-rose-50 text-rose-800 border border-rose-200/80'
										: 'bg-brand-green-50/95 text-agri-ink border border-brand-green/40'
									: 'text-agri-ink/85 border border-transparent hover:bg-slate-100/75'}"
							>
								<span class="flex items-center gap-3 min-w-0">
									<span
										class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-xs {entry.danger
											? isSelected
												? 'bg-rose-100 text-rose-700'
												: 'bg-rose-50/80 text-rose-600'
											: isSelected
												? 'bg-brand-green-dark text-white'
												: 'bg-slate-100 text-brand-green-dark'}"
									>
										<i class="fa-solid {entry.icon}" aria-hidden="true"></i>
									</span>
									<span class="min-w-0">
										<span class="block text-sm font-semibold truncate">{entry.label}</span>
										<span class="block text-[11px] text-agri-muted truncate">{entry.section}</span>
									</span>
								</span>
								<span class="flex items-center gap-2 shrink-0">
									{#if entry.badge && entry.badge > 0}
										<span class="tabular-nums px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400 text-agri-ink">
											{entry.badge}
										</span>
									{/if}
									{#if isSelected}
										<i class="fa-solid fa-turn-down rotate-90 text-[10px] text-slate-400 hidden sm:inline" aria-hidden="true"></i>
									{/if}
								</span>
							</button>
						{/each}
					{/if}
				</div>

				<footer class="hidden sm:flex items-center justify-between gap-3 px-4 py-2.5 border-t border-agri-border bg-agri-bg/90 text-[11px] text-agri-muted shrink-0">
					<div class="flex items-center gap-3">
						<span class="inline-flex items-center gap-1">
							<kbd class="px-1.5 py-0.5 rounded bg-white border border-agri-border font-mono text-[10px] text-slate-700">&uarr;&darr;</kbd>
							<span>Navigate</span>
						</span>
						<span class="inline-flex items-center gap-1">
							<kbd class="px-1.5 py-0.5 rounded bg-white border border-agri-border font-mono text-[10px] text-slate-700">&crarr;</kbd>
							<span>Open</span>
						</span>
						<span class="inline-flex items-center gap-1">
							<kbd class="px-1.5 py-0.5 rounded bg-white border border-agri-border font-mono text-[10px] text-slate-700">Esc</kbd>
							<span>Close</span>
						</span>
					</div>
					<span class="font-medium text-brand-green-dark tabular-nums">
						{filteredPaletteEntries.length} {filteredPaletteEntries.length === 1 ? 'item' : 'items'}
					</span>
				</footer>
			</div>
		</div>
	{/if}

	<!-- Account Profile & Self-Service Change Password Modal -->
	{#if accountModalOpen && user}
		<div
			use:focusTrap
			class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in print:hidden"
			role="dialog"
			aria-modal="true"
			aria-labelledby="account-modal-title"
			tabindex="-1"
			onclick={(e) => {
				if (e.target === e.currentTarget) closeAccountModal();
			}}
			onkeydown={(e) => {
				if (e.key === 'Escape') closeAccountModal();
			}}
		>
			<div class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto animate-modal-pop">
				<header class="sticky top-0 z-10 overflow-hidden px-4 sm:px-6 py-4 brand-header-dark text-white flex items-center justify-between gap-3">
					<div class="absolute inset-x-0 top-0 h-[2px] brand-accent-bar" aria-hidden="true"></div>
					<div class="flex items-center gap-3 min-w-0">
						<span class="w-9 h-9 rounded-full bg-brand-green text-agri-ink text-xs font-extrabold flex items-center justify-center shrink-0">
							{getInitials(user.name)}
						</span>
						<div class="min-w-0">
							<h2 id="account-modal-title" class="text-base font-bold truncate">Account &amp; Security</h2>
							<p class="text-xs text-emerald-200 truncate">{user.email}</p>
						</div>
					</div>
					<button
						type="button"
						onclick={closeAccountModal}
						disabled={changingPassword}
						class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-slate-200 hover:text-white hover:bg-white/10 disabled:opacity-50 flex items-center justify-center transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
						aria-label="Close account and security settings"
					>
						<i class="fa-solid fa-xmark" aria-hidden="true"></i>
					</button>
				</header>

				<div class="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-6 text-sm">
					<!-- Account Summary -->
					<section aria-label="Account summary" class="space-y-2">
						<h3 class="text-xs font-semibold uppercase tracking-wider text-agri-muted">Account Summary</h3>
						<dl class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 text-xs">
							<div class="py-2.5 border-b border-agri-border">
								<dt class="text-agri-muted mb-0.5">Full Name</dt>
								<dd class="font-semibold text-agri-ink truncate">{user.name}</dd>
							</div>
							<div class="py-2.5 border-b border-agri-border">
								<dt class="text-agri-muted mb-0.5">Email Address</dt>
								<dd class="font-semibold text-agri-ink truncate">{user.email}</dd>
							</div>
							<div class="py-2.5 border-b border-agri-border">
								<dt class="text-agri-muted mb-0.5">Role</dt>
								<dd class="font-semibold uppercase tracking-wide text-brand-blue">{user.role}</dd>
							</div>
							<div class="py-2.5 border-b border-agri-border">
								<dt class="text-agri-muted mb-0.5">Department</dt>
								<dd class="font-semibold text-agri-ink truncate">{user.department || 'Unassigned'}</dd>
							</div>
							<div class="py-2.5 border-b border-agri-border">
								<dt class="text-agri-muted mb-0.5">Supervisor</dt>
								<dd class="font-semibold text-agri-ink truncate">
									{user.supervisorName || user.supervisorEmail || 'Not assigned'}
								</dd>
							</div>
							<div class="py-2.5 border-b border-agri-border">
								<dt class="text-agri-muted mb-0.5">Working Schedule</dt>
								<dd class="font-semibold text-agri-ink tabular-nums">{user.workingHoursPerDay} hrs/day</dd>
							</div>
						</dl>
					</section>

					<!-- Change Password Form -->
					<section aria-label="Change password" class="pt-4 border-t border-agri-border space-y-4">
						<div class="flex items-center justify-between gap-2">
							<div>
								<h3 class="text-xs font-semibold uppercase tracking-wider text-agri-muted">Change Password</h3>
								<p class="text-xs text-agri-muted mt-0.5">Use at least 8 characters different from your current password.</p>
							</div>
							<button
								type="button"
								onclick={() => (showPasswords = !showPasswords)}
								aria-pressed={showPasswords}
								class="min-h-[44px] px-3 py-1.5 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-[background-color,color,border-color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
							>
								<i class="fa-solid {showPasswords ? 'fa-eye-slash' : 'fa-eye'} text-[11px]" aria-hidden="true"></i>
								<span>{showPasswords ? 'Hide' : 'Show'}</span>
							</button>
						</div>

						{#if pwError}
							<div role="alert" class="p-3 rounded-xl bg-rose-50/90 border border-rose-200/80 text-rose-800 text-xs font-medium flex items-start gap-2">
								<i class="fa-solid fa-circle-exclamation text-rose-700 mt-0.5 shrink-0" aria-hidden="true"></i>
								<span>{pwError}</span>
							</div>
						{/if}

						<form onsubmit={handleChangePassword} class="space-y-3.5" novalidate>
							<div>
								<label for="acct-current-password" class="block text-xs font-semibold text-slate-700 mb-1.5">
									Current Password
								</label>
								<input
									id="acct-current-password"
									type={showPasswords ? 'text' : 'password'}
									autocomplete="current-password"
									bind:value={currentPassword}
									required
									disabled={changingPassword}
									class="min-h-[44px] w-full px-3.5 py-2 rounded-xl border border-agri-border bg-white text-base sm:text-sm text-agri-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-green/35 focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
								/>
							</div>

							<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
								<div>
									<label for="acct-new-password" class="block text-xs font-semibold text-slate-700 mb-1.5">
										New Password (min 8 chars)
									</label>
									<input
										id="acct-new-password"
										type={showPasswords ? 'text' : 'password'}
										autocomplete="new-password"
										minlength="8"
										bind:value={newPassword}
										required
										disabled={changingPassword}
										class="min-h-[44px] w-full px-3.5 py-2 rounded-xl border border-agri-border bg-white text-base sm:text-sm text-agri-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-green/35 focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
									/>
								</div>
								<div>
									<label for="acct-confirm-password" class="block text-xs font-semibold text-slate-700 mb-1.5">
										Confirm New Password
									</label>
									<input
										id="acct-confirm-password"
										type={showPasswords ? 'text' : 'password'}
										autocomplete="new-password"
										minlength="8"
										bind:value={confirmPassword}
										required
										disabled={changingPassword}
										class="min-h-[44px] w-full px-3.5 py-2 rounded-xl border border-agri-border bg-white text-base sm:text-sm text-agri-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-green/35 focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
									/>
								</div>
							</div>

							<div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
								<button
									type="button"
									onclick={closeAccountModal}
									disabled={changingPassword}
									class="min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl border border-agri-border bg-white text-xs font-semibold text-slate-700 hover:bg-agri-bg/80 active:scale-[0.98] disabled:opacity-50 inline-flex items-center justify-center transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
								>
									Close
								</button>
								<button
									type="submit"
									disabled={changingPassword}
									class="min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green active:scale-[0.98] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-[background-color,transform,opacity] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
								>
									{#if changingPassword}
										<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>
										<span>Updating...</span>
									{:else}
										<i class="fa-solid fa-key text-[11px]" aria-hidden="true"></i>
										<span>Update Password</span>
									{/if}
								</button>
							</div>
						</form>
					</section>
				</div>
			</div>
		</div>
	{/if}
{/if}
