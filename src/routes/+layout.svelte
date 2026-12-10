<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { api, ApiError } from '$lib/api';
	import { appState, setActiveView, type ViewId } from '$lib/nav.svelte';
	import { getInitials } from '$lib/format';
	import { toastState, dismissToast, notifySuccess } from '$lib/toast.svelte';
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
	const config = $derived(appState.bootstrap?.dashboard?.config ?? {});

	type NavSection = 'Overview' | 'Leave & Coverage' | 'Management';
	type NavItem = {
		id: ViewId;
		label: string;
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
				icon: 'fa-gauge-high',
				section: 'Overview',
				visible: true
			},
			{
				id: 'apply',
				label: 'Apply Leave',
				icon: 'fa-calendar-plus',
				section: 'Leave & Coverage',
				visible: true
			},
			{
				id: 'my-applications',
				label: 'My Applications',
				icon: 'fa-file-lines',
				section: 'Leave & Coverage',
				visible: true
			},
			{
				id: 'handover',
				label: config.feature_compensation_leave === 'false' ? 'Handover' : 'Handover & TOIL',
				icon: 'fa-handshake',
				section: 'Leave & Coverage',
				badge: appState.bootstrap?.dashboard?.pendingHandoversCount || 0,
				visible: true
			},
			{
				id: 'team',
				label: 'Team Approvals',
				icon: 'fa-user-check',
				section: 'Management',
				badge: appState.bootstrap?.dashboard?.pendingApprovalsCount || 0,
				visible: isSupervisorOrAbove
			},
			{
				id: 'hr',
				label: 'HR Dashboard',
				icon: 'fa-chart-pie',
				section: 'Management',
				visible: isAdminOrHR
			},
			{
				id: 'staff',
				label: 'Staff Management',
				icon: 'fa-users-gear',
				section: 'Management',
				visible: isAdminOrHR
			},
			{
				id: 'reports',
				label: 'Reports',
				icon: 'fa-chart-line',
				section: 'Management',
				visible: isAdminOrHR
			},
			{
				id: 'admin',
				label: 'System Admin',
				icon: 'fa-sliders',
				section: 'Management',
				visible: isAdmin
			}
		];
		return items.filter((i) => i.visible);
	});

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
	let initError = $state('');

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
		if (!isLoginPage && !appState.bootstrap && !initializing && !initError) {
			initSession();
		} else if (isLoginPage) {
			appState.loading = false;
		}
	});

	async function handleLogout() {
		try {
			await api.logout();
		} catch {
			// ignore
		}
		appState.bootstrap = null;
		appState.activeView = 'dashboard';
		notifySuccess('Signed out.');
		await goto('/login');
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && appState.sidebarOpen) {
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
			class="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full"
		>
			{#each toastState.items as t (t.id)}
				<div
					class="flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium animate-slide-up {t.kind === 'success'
						? 'bg-emerald-50 border-emerald-200 text-emerald-900'
						: t.kind === 'error'
							? 'bg-rose-50 border-rose-200 text-rose-900'
							: t.kind === 'warning'
								? 'bg-amber-50 border-amber-200 text-amber-900'
								: 'bg-white border-slate-200 text-slate-800'}"
				>
					<span class="flex-1 text-pretty">{t.message}</span>
					<button
						type="button"
						onclick={() => dismissToast(t.id)}
						class="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 rounded-lg flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-black/5 transition-ui cursor-pointer"
						aria-label="Dismiss"
					>
						<i class="fa-solid fa-xmark text-xs"></i>
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<div class="min-h-screen flex bg-[#f8faf9] text-[#0d1914]">
		<!-- Mobile Backdrop -->
		{#if appState.sidebarOpen}
			<button
				type="button"
				onclick={() => (appState.sidebarOpen = false)}
				class="fixed inset-0 z-30 bg-[#0d1914]/60 backdrop-blur-[2px] lg:hidden transition-ui"
				aria-label="Close navigation"
			></button>
		{/if}

		<!-- Sidebar -->
		<aside
			class="fixed inset-y-0 left-0 z-40 w-68 bg-[#f6f8f6] text-[#0d1914] flex flex-col border-r border-slate-200/80 transition-transform duration-200 ease-out lg:static lg:translate-x-0 relative overflow-hidden {appState.sidebarOpen
				? 'translate-x-0'
				: '-translate-x-full'}"
		>
			<!-- Eased Top Shade -->
			<div
				class="pointer-events-none absolute inset-x-0 top-0 h-44 shade-canvas-top"
				aria-hidden="true"
			></div>

			<!-- Brand Header -->
			<div class="relative z-10 px-5 py-5 border-b border-slate-200/80 flex items-center justify-between gap-2">
				<div class="flex items-center gap-3 min-w-0">
					<img
						src="/images/agri-experience-logo.png"
						alt="Agri Experience Limited"
						class="logo-transparent h-9 w-auto object-contain shrink-0"
					/>
					<div class="min-w-0">
						<p class="font-semibold text-sm tracking-tight text-[#0d1914] truncate">AgriLeave</p>
						<p class="text-[11px] text-[#0d1914]/65 truncate">Agri Experience Ltd</p>
					</div>
				</div>
				<button
					type="button"
					onclick={() => (appState.sidebarOpen = false)}
					class="lg:hidden w-11 h-11 rounded-xl flex items-center justify-center text-[#0d1914]/70 hover:text-[#0d1914] hover:bg-slate-200/60 transition-ui cursor-pointer"
					aria-label="Close menu"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>

			<!-- Nav Groups -->
			<nav class="relative z-10 flex-1 px-3 py-4 space-y-5 overflow-y-auto" aria-label="Primary navigation">
				{#each navGroups as group (group.section)}
					<div>
						<p class="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">
							{group.section}
						</p>
						<div class="space-y-1">
							{#each group.items as item (item.id)}
								{@const isActive = appState.activeView === item.id}
								<button
									type="button"
									onclick={() => setActiveView(item.id)}
									aria-current={isActive ? 'page' : undefined}
									class="group w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-ui pressable cursor-pointer {isActive
										? 'bg-[#2f7d32] text-white border border-[#256428] shadow-xs'
										: 'text-[#0d1914]/80 border border-transparent hover:bg-emerald-950/[0.05] hover:text-[#0d1914]'}"
								>
									<span class="flex items-center gap-3 min-w-0">
										<span
											class="w-1 h-4 rounded-full shrink-0 transition-ui {isActive
												? 'bg-white/85'
												: 'bg-transparent group-hover:bg-[#2f7d32]/35'}"
											aria-hidden="true"
										></span>
										<i
											class="fa-solid {item.icon} w-4 text-center text-xs shrink-0 {isActive
												? 'text-white'
												: 'text-[#2f7d32]/80 group-hover:text-[#2f7d32]'}"
											aria-hidden="true"
										></i>
										<span class="truncate">{item.label}</span>
									</span>
									{#if item.badge && item.badge > 0}
										<span class="tabular-nums px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400 text-[#0d1914] shrink-0">
											{item.badge}
										</span>
									{/if}
								</button>
							{/each}
						</div>
					</div>
				{/each}
			</nav>

			<!-- Sidebar Footer / Sign Out -->
			<div class="relative z-10 p-3 border-t border-slate-200/80 space-y-2">
				{#if user}
					<div class="px-3 py-2 rounded-xl bg-white/75 border border-slate-200/80 flex items-center gap-2.5">
						<div class="w-8 h-8 rounded-lg bg-[#2f7d32]/12 border border-[#2f7d32]/25 text-[#256428] font-semibold text-[11px] flex items-center justify-center shrink-0 tabular-nums">
							{getInitials(user.name)}
						</div>
						<div class="min-w-0">
							<p class="text-xs font-semibold text-[#0d1914] truncate">{user.name}</p>
							<p class="text-[11px] text-[#0d1914]/65 truncate">{user.department}</p>
						</div>
					</div>
				{/if}

				<button
					type="button"
					onclick={handleLogout}
					class="w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-[#0d1914]/80 hover:bg-rose-50 hover:text-rose-700 border border-transparent hover:border-rose-200/80 transition-ui pressable cursor-pointer"
				>
					<i class="fa-solid fa-right-from-bracket w-4 text-center text-xs" aria-hidden="true"></i>
					<span>Sign Out</span>
				</button>
			</div>
		</aside>

		<!-- Main Content -->
		<div class="relative flex-1 flex flex-col min-w-0">
			<!-- Top Bar -->
			<header class="h-16 bg-white/90 backdrop-blur-md border-b border-[#0d1914]/8 px-4 sm:px-6 flex items-center justify-between sticky top-0 z-20">
				<div class="flex items-center gap-3 min-w-0">
					<button
						type="button"
						onclick={() => (appState.sidebarOpen = true)}
						class="lg:hidden min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl border border-[#0d1914]/10 text-[#0d1914]/75 hover:bg-[#0d1914]/4 flex items-center justify-center transition-ui cursor-pointer"
						aria-label="Open menu"
					>
						<i class="fa-solid fa-bars"></i>
					</button>
					<div class="min-w-0">
						{#if activeNavItem}
							<p class="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#2f7d32] leading-none mb-1 hidden sm:block">
								{activeNavItem.section}
							</p>
						{/if}
						<h1 class="text-sm sm:text-base font-bold text-[#0d1914] tracking-tight truncate leading-tight">
							{activeNavItem?.label || 'AgriLeave'}
						</h1>
					</div>
				</div>

				{#if user}
					<div class="flex items-center gap-3 shrink-0">
						<div class="hidden md:flex flex-col items-end leading-tight">
							<span class="text-xs font-semibold text-[#0d1914]">{user.name}</span>
							<span class="text-[11px] text-slate-600">{user.email}</span>
						</div>

						<div class="flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-full bg-[#f8faf9] border border-[#0d1914]/10">
							<span class="w-6 h-6 rounded-full bg-[#2f7d32] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
								{getInitials(user.name)}
							</span>
							<span class="text-[11px] font-semibold uppercase tracking-wider text-[#0b5f9e]">
								{user.role}
							</span>
						</div>
					</div>
				{/if}
			</header>

			<!-- Smooth Eased Top Canvas Wash -->
			<div
				class="pointer-events-none absolute inset-x-0 top-16 h-64 shade-canvas-top"
				aria-hidden="true"
			></div>

			<main class="relative z-10 flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
				{#if appState.loading && !appState.bootstrap}
					<div role="status" aria-live="polite" class="py-20 text-center text-sm text-slate-600">
						<i class="fa-solid fa-circle-notch fa-spin text-2xl text-[#2f7d32] block mb-3" aria-hidden="true"></i>
						Loading AgriLeave workspace...
					</div>
				{:else if initError && !appState.bootstrap}
					<div
						role="alert"
						class="max-w-md mx-auto my-16 p-6 bg-white rounded-2xl border border-rose-200/80 shadow-xs text-center space-y-4"
					>
						<div class="w-12 h-12 rounded-full bg-rose-50 text-rose-700 flex items-center justify-center mx-auto">
							<i class="fa-solid fa-triangle-exclamation text-lg" aria-hidden="true"></i>
						</div>
						<div>
							<h2 class="text-base font-bold text-slate-900">Unable to Load Workspace</h2>
							<p class="text-xs text-slate-600 mt-1">{initError}</p>
						</div>
						<button
							type="button"
							onclick={() => initSession()}
							class="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-ui cursor-pointer inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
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

	{#if user && config.feature_ai_assistant !== 'false'}
		<AiAssistantWidget />
	{/if}
{/if}
