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

	const navItems = $derived.by(() => {
		const items: { id: ViewId; label: string; icon: string; badge?: number; visible: boolean }[] = [
			{ id: 'dashboard', label: 'Dashboard', icon: 'fa-gauge-high', visible: true },
			{ id: 'apply', label: 'Apply Leave', icon: 'fa-calendar-plus', visible: true },
			{ id: 'my-applications', label: 'My Applications', icon: 'fa-file-lines', visible: true },
			{
				id: 'handover',
				label: 'Handover & TOIL',
				icon: 'fa-handshake',
				badge: appState.bootstrap?.dashboard?.pendingHandoversCount || 0,
				visible: true
			},
			{
				id: 'team',
				label: 'Team Approvals',
				icon: 'fa-user-check',
				badge: appState.bootstrap?.dashboard?.pendingApprovalsCount || 0,
				visible: isSupervisorOrAbove
			},
			{ id: 'hr', label: 'HR Dashboard', icon: 'fa-chart-pie', visible: isAdminOrHR },
			{ id: 'staff', label: 'Staff Management', icon: 'fa-users-gear', visible: isAdminOrHR },
			{ id: 'admin', label: 'System Admin', icon: 'fa-sliders', visible: isAdmin }
		];
		return items.filter((i) => i.visible);
	});

	let initializing = false;

	async function initSession() {
		if (isLoginPage) {
			appState.loading = false;
			return;
		}
		if (initializing) return;
		initializing = true;
		appState.loading = true;
		try {
			appState.bootstrap = await api.getBootstrap();
			if (appState.bootstrap.user?.mustChangePassword) {
				await goto('/login');
			}
		} catch (err) {
			if (err instanceof ApiError && err.status === 401) {
				await goto('/login');
			}
		} finally {
			appState.loading = false;
			initializing = false;
		}
	}

	$effect(() => {
		if (!isLoginPage && !appState.bootstrap && !initializing) {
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
		notifySuccess('Signed out.');
		await goto('/login');
	}
</script>

{#if isLoginPage}
	{@render children()}
{:else}
	<!-- Global Toasts -->
	{#if toastState.items.length > 0}
		<div class="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full">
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

	<div class="min-h-screen flex bg-slate-50">
		<!-- Mobile Backdrop -->
		{#if appState.sidebarOpen}
			<button
				type="button"
				onclick={() => (appState.sidebarOpen = false)}
				class="fixed inset-0 z-30 bg-slate-950/60 lg:hidden"
				aria-label="Close navigation"
			></button>
		{/if}

		<!-- Sidebar -->
		<aside
			class="fixed inset-y-0 left-0 z-40 w-68 bg-slate-900 text-white flex flex-col border-r border-slate-800 transition-transform duration-200 lg:static lg:translate-x-0 {appState.sidebarOpen
				? 'translate-x-0'
				: '-translate-x-full'}"
		>
			<!-- Brand -->
			<div class="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
				<div class="flex items-center gap-3">
					<div class="h-10 rounded-xl bg-white px-2 py-1 flex items-center justify-center shadow-md shadow-emerald-950/40 shrink-0">
						<img
							src="/images/agri-experience-logo.png"
							alt="Agri Experience Limited"
							class="h-8 w-auto object-contain"
						/>
					</div>
					<div>
						<p class="font-bold text-sm tracking-tight text-white">AgriLeave</p>
						<p class="text-[11px] text-slate-400">Agri Experience Ltd</p>
					</div>
				</div>
				<button
					type="button"
					onclick={() => (appState.sidebarOpen = false)}
					class="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white"
					aria-label="Close menu"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>

			<!-- User Card -->
			{#if user}
				<div class="px-5 py-4 border-b border-slate-800/80 flex items-center gap-3">
					<div class="w-10 h-10 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0">
						{getInitials(user.name)}
					</div>
					<div class="min-w-0">
						<p class="text-sm font-semibold text-white truncate">{user.name}</p>
						<p class="text-[11px] text-emerald-400 font-medium uppercase tracking-wider">
							{user.role}
						</p>
					</div>
				</div>
			{/if}

			<!-- Nav Links -->
			<nav class="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
				{#each navItems as item (item.id)}
					<button
						type="button"
						onclick={() => setActiveView(item.id)}
						class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer {appState.activeView === item.id
							? 'bg-emerald-600 text-white shadow-sm shadow-emerald-950/30'
							: 'text-slate-300 hover:bg-slate-800/80 hover:text-white'}"
					>
						<span class="flex items-center gap-3">
							<i class="fa-solid {item.icon} w-4 text-center text-xs"></i>
							<span>{item.label}</span>
						</span>
						{#if item.badge && item.badge > 0}
							<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-slate-950">
								{item.badge}
							</span>
						{/if}
					</button>
				{/each}
			</nav>

			<!-- Sign Out -->
			<div class="p-3 border-t border-slate-800">
				<button
					type="button"
					onclick={handleLogout}
					class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:bg-rose-950/50 hover:text-rose-200 transition cursor-pointer"
				>
					<i class="fa-solid fa-right-from-bracket w-4 text-center text-xs"></i>
					<span>Sign Out</span>
				</button>
			</div>
		</aside>

		<!-- Main Content -->
		<div class="flex-1 flex flex-col min-w-0">
			<!-- Top Bar (Mobile + Breadcrumb) -->
			<header class="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between sticky top-0 z-20">
				<div class="flex items-center gap-3">
					<button
						type="button"
						onclick={() => (appState.sidebarOpen = true)}
						class="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
						aria-label="Open menu"
					>
						<i class="fa-solid fa-bars"></i>
					</button>
					<span class="text-sm font-bold text-slate-800 capitalize">
						{navItems.find((n) => n.id === appState.activeView)?.label || 'AgriLeave'}
					</span>
				</div>

				{#if user}
					<div class="text-xs text-slate-500 hidden sm:block">
						{user.email} • <span class="font-semibold text-slate-700">{user.department}</span>
					</div>
				{/if}
			</header>

			<main class="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
				{#if appState.loading && !appState.bootstrap}
					<div class="py-20 text-center text-sm text-slate-500">
						<i class="fa-solid fa-circle-notch fa-spin text-2xl text-emerald-600 block mb-3"></i>
						Loading AgriLeave workspace...
					</div>
				{:else}
					{@render children()}
				{/if}
			</main>
		</div>
	</div>

	{#if user}
		<AiAssistantWidget />
	{/if}
{/if}
