<script lang="ts">
	import { onMount } from 'svelte';
	import { api, type GazettedHoliday, type LeaveApplication, type LeaveBalances } from '$lib/api';
	import { appState, setActiveView } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';

	let loading = $state(true);
	let balances = $state<LeaveBalances | null>(null);
	let recentApplications = $state<LeaveApplication[]>([]);
	let upcomingHolidays = $state<GazettedHoliday[]>([]);

	const user = $derived(appState.bootstrap?.user);
	const isSupervisorOrAbove = $derived(
		['supervisor', 'hr', 'admin'].includes((user?.role || '').toLowerCase())
	);
	const isAdminOrHR = $derived(['hr', 'admin'].includes((user?.role || '').toLowerCase()));
	const pendingApprovalsCount = $derived(appState.bootstrap?.dashboard?.pendingApprovalsCount ?? 0);

	const todayFormatted = new Date().toLocaleDateString('en-KE', {
		weekday: 'long',
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	});

	function displayStatusLabel(app: LeaveApplication): string {
		const stage = (app.approvalStage || '').toLowerCase();
		const s = (app.status || '').toLowerCase();
		if (stage === 'pending_hr' || s === 'pending hr') return 'Pending HR';
		if (stage === 'pending_supervisor' && s === 'pending') return 'Pending Supervisor';
		return app.status;
	}

	function annualUtilizationPct(b: LeaveBalances): number {
		const total = b.annual.accrued + b.annual.used;
		if (total <= 0) return 0;
		return Math.min(100, Math.max(0, Math.round((b.annual.used / total) * 100)));
	}

	function sickUtilizationPct(b: LeaveBalances): number {
		if (!b.sick.allocation || b.sick.allocation <= 0) return 0;
		return Math.min(100, Math.max(0, Math.round((b.sick.used / b.sick.allocation) * 100)));
	}

	async function loadDashboard() {
		loading = true;
		try {
			const data = await api.getDashboard();
			balances = data.balances;
			recentApplications = data.recentApplications ?? [];
			upcomingHolidays = data.upcomingHolidays ?? [];
			if (appState.bootstrap) {
				appState.bootstrap.dashboard = data;
			}
		} catch {
			balances = appState.bootstrap?.dashboard?.balances ?? null;
			upcomingHolidays = appState.bootstrap?.holidays ?? [];
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		if (appState.bootstrap?.dashboard?.balances) {
			balances = appState.bootstrap.dashboard.balances;
			recentApplications = appState.bootstrap.dashboard.recentApplications ?? [];
			upcomingHolidays = appState.bootstrap.dashboard.upcomingHolidays ?? [];
		}
		loadDashboard();
	});
</script>

<div class="space-y-6 animate-fade-in">
	<div class="bg-white shade-card-slate rounded-2xl border border-slate-200/80 p-6 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-2.5 text-xs font-semibold uppercase tracking-wider text-emerald-700">
				<span class="inline-flex items-center gap-1.5">
					<span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
					<span>{user?.department || 'Agri Experience'}</span>
				</span>
				<span class="text-slate-300">•</span>
				<span class="text-slate-500">{(user?.role || 'staff').toUpperCase()}</span>
				<span class="text-slate-300 hidden sm:inline">•</span>
				<span class="text-slate-500 font-medium normal-case tracking-normal tabular-nums hidden sm:inline">{todayFormatted}</span>
			</div>
			<h1 class="text-2xl font-bold text-slate-900 mt-1.5 [text-wrap:balance]">
				Welcome back, {user?.name || 'Team Member'}
			</h1>
			<p class="text-sm text-slate-500 mt-1 [text-wrap:pretty]">
				Overview of your statutory leave entitlements, upcoming Kenya gazetted holidays, and recent requests.
			</p>
		</div>

		<div class="flex flex-wrap items-center gap-2.5 shrink-0">
			<button
				type="button"
				onclick={() => setActiveView('apply')}
				class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-sm font-semibold shadow-xs transition-[background-color,transform,box-shadow] duration-150 ease-out flex items-center gap-2 cursor-pointer"
			>
				<i class="fa-solid fa-calendar-plus text-xs"></i>
				<span>Apply for Leave</span>
			</button>
			<button
				type="button"
				onclick={() => setActiveView('handover')}
				class="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-700 border border-slate-200/80 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 ease-out flex items-center gap-2 cursor-pointer"
			>
				<i class="fa-solid fa-handshake text-xs text-slate-500"></i>
				<span>Handover &amp; TOIL</span>
			</button>
			{#if isSupervisorOrAbove}
				<button
					type="button"
					onclick={() => setActiveView('team')}
					class="px-4 py-2.5 rounded-xl bg-sky-50/80 hover:bg-sky-100/80 active:scale-[0.98] text-[#0b5f9e] border border-sky-200/80 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 ease-out flex items-center gap-2 cursor-pointer"
				>
					<i class="fa-solid fa-user-check text-xs"></i>
					<span>Team Approvals</span>
					{#if pendingApprovalsCount > 0}
						<span class="px-1.5 py-0.5 rounded-md bg-[#0b5f9e] text-white text-[11px] font-bold tabular-nums leading-none">
							{pendingApprovalsCount}
						</span>
					{/if}
				</button>
			{/if}
		</div>
	</div>

	{#if isSupervisorOrAbove && pendingApprovalsCount > 0}
		<div
			class="bg-white shade-card-amber border border-amber-200/80 rounded-2xl p-4 sm:px-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5"
			role="alert"
		>
			<div class="flex items-center gap-3.5">
				<span class="w-10 h-10 rounded-xl bg-amber-100/80 border border-amber-200/80 text-amber-800 flex items-center justify-center shrink-0">
					<i class="fa-solid fa-bell text-sm"></i>
				</span>
				<div>
					<p class="text-sm font-bold text-amber-950 tabular-nums">
						{pendingApprovalsCount} Pending {pendingApprovalsCount === 1 ? 'Approval' : 'Approvals'} Requiring Action
					</p>
					<p class="text-xs text-amber-800/90 [text-wrap:pretty]">
						Team leave {pendingApprovalsCount === 1 ? 'request is' : 'requests are'} waiting for your review.
					</p>
				</div>
			</div>
			<button
				type="button"
				onclick={() => setActiveView('team')}
				class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white text-xs font-semibold shadow-xs transition-[background-color,transform] duration-150 ease-out flex items-center gap-2 shrink-0 cursor-pointer"
			>
				<i class="fa-solid fa-user-check"></i>
				<span>Review Team Approvals</span>
				<i class="fa-solid fa-arrow-right text-[11px]"></i>
			</button>
		</div>
	{/if}

	{#if balances}
		<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
			<!-- Annual Leave -->
			<div class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
				<div>
					<div class="flex items-center justify-between">
						<span class="text-xs font-semibold uppercase tracking-wider text-slate-500">Annual Leave</span>
						<span class="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 text-emerald-700 flex items-center justify-center">
							<i class="fa-solid fa-umbrella-beach text-xs"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span class="text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
							{formatDays(balances.annual.available)}
						</span>
						<span class="text-xs font-medium text-slate-500">days</span>
					</div>
				</div>
				<div class="mt-3 space-y-1.5">
					<div class="w-full h-1.5 rounded-full bg-emerald-100/80 overflow-hidden">
						<div
							class="h-full rounded-full bg-emerald-600 transition-[width] duration-300 ease-out"
							style="width: {annualUtilizationPct(balances)}%"
						></div>
					</div>
					<p class="text-xs text-slate-500 tabular-nums">
						Accrued: <strong class="text-slate-700">{formatDays(balances.annual.accrued)}</strong> • Used:
						<strong class="text-slate-700">{formatDays(balances.annual.used)}</strong>
					</p>
				</div>
			</div>

			<!-- Brought Forward -->
			<div class="bg-white shade-card-blue rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
				<div>
					<div class="flex items-center justify-between">
						<span class="text-xs font-semibold uppercase tracking-wider text-slate-500">Brought Forward</span>
						<span class="w-8 h-8 rounded-lg bg-sky-50 border border-sky-200/70 text-[#0b5f9e] flex items-center justify-center">
							<i class="fa-solid fa-forward text-xs"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span class="text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
							{formatDays(balances.broughtForward.available)}
						</span>
						<span class="text-xs font-medium text-slate-500">days</span>
					</div>
				</div>
				<p class="text-xs text-slate-500 mt-3 tabular-nums">
					{#if balances.broughtForward.isExpired}
						<span class="text-rose-600 font-medium">Expired at Easter</span>
					{:else if balances.broughtForward.expiryDate}
						Expires: <strong class="text-slate-700">{formatDate(balances.broughtForward.expiryDate)}</strong>
					{:else}
						Easter rollover pool
					{/if}
				</p>
			</div>

			<!-- Compensation / TOIL -->
			<div class="bg-white shade-card-slate rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
				<div>
					<div class="flex items-center justify-between">
						<span class="text-xs font-semibold uppercase tracking-wider text-slate-500">Compensation (TOIL)</span>
						<span class="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/80 text-slate-700 flex items-center justify-center">
							<i class="fa-solid fa-clock-rotate-left text-xs"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span class="text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
							{formatDays(balances.compensation.balance)}
						</span>
						<span class="text-xs font-medium text-slate-500">days</span>
					</div>
				</div>
				<p class="text-xs text-slate-500 mt-3 tabular-nums">
					Earned YTD: <strong class="text-slate-700">{formatDays(balances.compensation.earnedYtd)}</strong> • Never expires
				</p>
			</div>

			<!-- Sick Leave -->
			<div class="bg-white shade-card-amber rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
				<div>
					<div class="flex items-center justify-between">
						<span class="text-xs font-semibold uppercase tracking-wider text-slate-500">Sick Leave</span>
						<span class="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/70 text-amber-700 flex items-center justify-center">
							<i class="fa-solid fa-kit-medical text-xs"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span class="text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
							{formatDays(balances.sick.available)}
						</span>
						<span class="text-xs font-medium text-slate-500">left</span>
					</div>
				</div>
				<div class="mt-3 space-y-1.5">
					<div class="w-full h-1.5 rounded-full bg-amber-100/80 overflow-hidden">
						<div
							class="h-full rounded-full bg-amber-500 transition-[width] duration-300 ease-out"
							style="width: {sickUtilizationPct(balances)}%"
						></div>
					</div>
					<p class="text-xs text-slate-500 tabular-nums">
						Used: <strong class="text-slate-700">{formatDays(balances.sick.used)}</strong> / {formatDays(balances.sick.allocation)} days
					</p>
				</div>
			</div>

			<!-- Deficit Card -->
			<div
				class="bg-white rounded-2xl border p-5 shadow-xs flex flex-col justify-between {balances.annual.deficit > 0
					? 'shade-card-rose border-rose-200/80'
					: 'shade-card-emerald border-emerald-200/80'}"
			>
				<div>
					<div class="flex items-center justify-between">
						<span
							class="text-xs font-semibold uppercase tracking-wider {balances.annual.deficit > 0
								? 'text-rose-700'
								: 'text-emerald-700'}"
						>
							Leave Deficit
						</span>
						<span
							class="w-8 h-8 rounded-lg border flex items-center justify-center {balances.annual.deficit > 0
								? 'bg-rose-50 border-rose-200/70 text-rose-600'
								: 'bg-emerald-50 border-emerald-200/70 text-emerald-600'}"
						>
							<i class="fa-solid {balances.annual.deficit > 0 ? 'fa-triangle-exclamation' : 'fa-circle-check'} text-xs"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span
							class="text-3xl font-extrabold tabular-nums tracking-tight {balances.annual.deficit > 0
								? 'text-rose-700'
								: 'text-emerald-700'}"
						>
							{formatDays(balances.annual.deficit)}
						</span>
						<span class="text-xs font-medium {balances.annual.deficit > 0 ? 'text-rose-600' : 'text-emerald-600'}">
							days
						</span>
					</div>
				</div>
				<p class="text-xs mt-3 tabular-nums {balances.annual.deficit > 0 ? 'text-rose-700' : 'text-emerald-700'}">
					Borrowing cap: <strong>{formatDays(balances.annual.monthlyRate * 6)}</strong> days
				</p>
			</div>
		</div>
	{/if}

	<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
		<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
			<div class="px-6 py-4 shade-card-slate border-b border-slate-200/70 flex items-center justify-between gap-4">
				<div>
					<h2 class="text-base font-bold text-slate-900 [text-wrap:balance]">Recent Leave Applications</h2>
					<p class="text-xs text-slate-500 [text-wrap:pretty]">Your latest requests and approval status</p>
				</div>
				<button
					type="button"
					onclick={() => setActiveView('my-applications')}
					class="text-xs font-semibold text-emerald-700 hover:text-emerald-800 transition-colors duration-150 cursor-pointer shrink-0"
				>
					View All <i class="fa-solid fa-arrow-right ml-1"></i>
				</button>
			</div>

			{#if loading && recentApplications.length === 0}
				<div class="p-8 text-center text-sm text-slate-500">
					<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading applications...
				</div>
			{:else if recentApplications.length === 0}
				<div class="p-10 text-center">
					<div class="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200/80 text-slate-400 flex items-center justify-center mx-auto mb-3">
						<i class="fa-solid fa-calendar-day text-lg"></i>
					</div>
					<p class="text-sm font-semibold text-slate-700">No leave applications yet</p>
					<p class="text-xs text-slate-500 mt-1 [text-wrap:pretty]">Click "Apply for Leave" to submit your first request.</p>
				</div>
			{:else}
				<div class="divide-y divide-slate-100">
					{#each recentApplications.slice(0, 6) as app (app.id)}
						{@const statusLabel = displayStatusLabel(app)}
						<div class="px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-50/70 transition-colors duration-150">
							<div class="min-w-0">
								<div class="flex flex-wrap items-center gap-2">
									<span class="font-semibold text-sm text-slate-900">{app.leaveType}</span>
									<span class="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200/60">
										{app.leaveMode}
									</span>
								</div>
								<p class="text-xs text-slate-500 mt-1 tabular-nums">
									{formatDate(app.startDate)}
									{#if app.startDate !== app.endDate}
										→ {formatDate(app.endDate)}
									{/if}
									• <strong class="text-slate-700">{formatDays(app.duration)} day(s)</strong>
								</p>
							</div>
							<span
								class="px-2.5 py-1 rounded-full text-xs font-semibold border self-start sm:self-center shrink-0 {statusLabel === 'Pending HR'
									? 'bg-sky-50 text-[#0b5f9e] border-sky-200/80'
									: statusBadgeClass(app.status)}"
							>
								{statusLabel}
							</span>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col">
			<div class="px-6 py-4 border-b border-slate-200/70 flex items-center justify-between bg-[#0d1914] text-white">
				<div class="flex items-center gap-2.5">
					<span class="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/20 flex items-center justify-center shrink-0">
						<i class="fa-solid fa-flag text-emerald-400 text-xs"></i>
					</span>
					<div>
						<h2 class="text-sm font-bold [text-wrap:balance]">Kenya Gazetted Holidays</h2>
						<p class="text-[11px] text-emerald-200/75">Auto-excluded from leave days</p>
					</div>
				</div>
				{#if isAdminOrHR}
					<button
						type="button"
						onclick={() => setActiveView('admin')}
						class="text-[11px] font-semibold text-emerald-300 hover:text-white transition-colors duration-150 cursor-pointer"
					>
						Manage
					</button>
				{/if}
			</div>

			<div class="divide-y divide-slate-100 flex-1 overflow-y-auto max-h-96">
				{#if upcomingHolidays.length === 0}
					<div class="p-6 text-center text-xs text-slate-500">
						No upcoming gazetted holidays recorded.
					</div>
				{:else}
					{#each upcomingHolidays.slice(0, 8) as holiday (holiday.id)}
						<div class="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/60 transition-colors duration-150">
							<div class="min-w-0">
								<p class="text-sm font-semibold text-slate-800 truncate">{holiday.name}</p>
								{#if holiday.description}
									<p class="text-[11px] text-slate-500 truncate">{holiday.description}</p>
								{/if}
							</div>
							<span class="text-xs font-semibold text-emerald-800 bg-emerald-50/80 border border-emerald-200/80 px-2.5 py-1 rounded-lg shrink-0 tabular-nums">
								{formatDate(holiday.date)}
							</span>
						</div>
					{/each}
				{/if}
			</div>
		</div>
	</div>
</div>
