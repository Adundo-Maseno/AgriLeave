<script lang="ts">
	import { onMount } from 'svelte';
	import { api, type DashboardPayload, type GazettedHoliday, type LeaveApplication, type LeaveBalances } from '$lib/api';
	import { appState, navigateToApplication, navigateToApplyLeave, setActiveView } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';

	let loading = $state(true);
	let loadError = $state('');
	let balances = $state<LeaveBalances | null>(null);
	let recentApplications = $state<LeaveApplication[]>([]);
	let upcomingHolidays = $state<GazettedHoliday[]>([]);
	let showAllHolidays = $state(false);
	let absenceDigest = $state<NonNullable<DashboardPayload['absenceDigest']>>([]);

	const user = $derived(appState.bootstrap?.user);
	const isSupervisorOrAbove = $derived(
		['supervisor', 'hr', 'admin'].includes((user?.role || '').toLowerCase())
	);
	const isAdmin = $derived((user?.role || '').toLowerCase() === 'admin');
	const pendingApprovalsCount = $derived(appState.bootstrap?.dashboard?.pendingApprovalsCount ?? 0);
	const config = $derived(appState.bootstrap?.dashboard?.config ?? {});
	const showCompensation = $derived(config.feature_compensation_leave !== 'false');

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

	function toIsoDate(d: Date): string {
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}

	function calculateEasterForYear(y: number): Date {
		const a = y % 19;
		const b = Math.floor(y / 100);
		const c = y % 100;
		const d = Math.floor(b / 4);
		const e = b % 4;
		const f = Math.floor((b + 8) / 25);
		const g = Math.floor((b - f + 1) / 3);
		const h = (19 * a + b - d - g + 15) % 30;
		const i = Math.floor(c / 4);
		const k = c % 4;
		const l = (32 + 2 * e + 2 * i - h - k) % 7;
		const m = Math.floor((a + 11 * h + 22 * l) / 451);
		const month = Math.floor((h + l - 7 * m + 114) / 31);
		const day = ((h + l - 7 * m + 114) % 31) + 1;
		return new Date(y, month - 1, day);
	}

	function parseHolidayDate(dateStr: string): Date | null {
		const parts = String(dateStr || '').split('-').map(Number);
		const dt =
			parts.length === 3 && !parts.some(Number.isNaN)
				? new Date(parts[0], parts[1] - 1, parts[2])
				: new Date(dateStr);
		if (Number.isNaN(dt.getTime())) return null;
		dt.setHours(0, 0, 0, 0);
		return dt;
	}

	const futureHolidays = $derived.by(() => {
		const today = new Date();
		today.setHours(0, 0, 0, 0);
		const seen = new Set<string>();
		const list: (GazettedHoliday & { dt: Date })[] = [];

		const sourceHolidays = [
			...upcomingHolidays,
			...(appState.bootstrap?.holidays ?? [])
		];

		for (const h of sourceHolidays) {
			const dt = parseHolidayDate(h.date);
			if (!dt || dt.getTime() < today.getTime()) continue;
			const key = toIsoDate(dt);
			if (seen.has(key)) continue;
			seen.add(key);
			list.push({ ...h, date: key, dt });
		}

		// Ensure late-year (e.g. December) still shows early next-year Kenya statutory holidays
		if (list.length < 5) {
			const nextYear = today.getFullYear() + 1;
			const easter = calculateEasterForYear(nextYear);
			const goodFriday = new Date(nextYear, easter.getMonth(), easter.getDate() - 2);
			const easterMonday = new Date(nextYear, easter.getMonth(), easter.getDate() + 1);
			const nextYearDefaults: { name: string; dt: Date }[] = [
				{ name: "New Year's Day", dt: new Date(nextYear, 0, 1) },
				{ name: 'Good Friday', dt: goodFriday },
				{ name: 'Easter Monday', dt: easterMonday },
				{ name: 'Labour Day', dt: new Date(nextYear, 4, 1) },
				{ name: 'Madaraka Day', dt: new Date(nextYear, 5, 1) }
			];
			for (const def of nextYearDefaults) {
				def.dt.setHours(0, 0, 0, 0);
				const key = toIsoDate(def.dt);
				if (seen.has(key)) continue;
				seen.add(key);
				list.push({
					id: `ke-${key}`,
					name: def.name,
					date: key,
					description: 'Kenya Statutory Holiday',
					dt: def.dt
				});
			}
		}

		list.sort((a, b) => a.dt.getTime() - b.dt.getTime());
		return list;
	});

	const plannedHolidays = $derived.by(() => {
		const today = new Date();
		today.setHours(0, 0, 0, 0);
		const visibleList = showAllHolidays ? futureHolidays : futureHolidays.slice(0, 5);
		return visibleList.map((h) => {
			const dt = h.dt;
			const dow = dt.getDay();
			const daysAway = Math.round((dt.getTime() - today.getTime()) / 86_400_000);
			const countdown =
				daysAway === 0 ? 'Today' : daysAway === 1 ? 'Tomorrow' : `In ${daysAway}d`;
			const weekday = dt.toLocaleDateString('en-KE', { weekday: 'short' });

			let bridgeTip: string | null = null;
			let bridgeKind: 'bridge' | 'long-weekend' | 'standard' = 'standard';
			let bridgeDate: string | null = null;
			let bridgeLabel: string | null = null;

			if (dow === 2) {
				// Tuesday holiday -> take Monday off
				const mon = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - 1);
				bridgeKind = 'bridge';
				bridgeTip = 'Take Mon off → 4-day weekend';
				bridgeDate = toIsoDate(mon);
				bridgeLabel = 'Plan Mon Bridge';
			} else if (dow === 4) {
				// Thursday holiday -> take Friday off
				const fri = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 1);
				bridgeKind = 'bridge';
				bridgeTip = 'Take Fri off → 4-day weekend';
				bridgeDate = toIsoDate(fri);
				bridgeLabel = 'Plan Fri Bridge';
			} else if (dow === 1 || dow === 5) {
				bridgeKind = 'long-weekend';
				bridgeTip = '3-day long weekend';
			}

			return {
				...h,
				weekday,
				daysAway,
				countdown,
				bridgeTip,
				bridgeKind,
				bridgeDate,
				bridgeLabel
			};
		});
	});

	async function loadDashboard() {
		loading = true;
		loadError = '';
		try {
			const data = await api.getDashboard();
			balances = data.balances;
			recentApplications = data.recentApplications ?? [];
			upcomingHolidays = data.upcomingHolidays ?? [];
			absenceDigest = data.absenceDigest ?? [];
			if (appState.bootstrap) {
				appState.bootstrap.dashboard = data;
			}
		} catch (err) {
			loadError = err instanceof Error ? err.message : 'Unable to refresh dashboard data.';
			balances = appState.bootstrap?.dashboard?.balances ?? null;
			upcomingHolidays = appState.bootstrap?.holidays ?? [];
			absenceDigest = appState.bootstrap?.dashboard?.absenceDigest ?? [];
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		if (appState.bootstrap?.dashboard?.balances) {
			balances = appState.bootstrap.dashboard.balances;
			recentApplications = appState.bootstrap.dashboard.recentApplications ?? [];
			upcomingHolidays = appState.bootstrap.dashboard.upcomingHolidays ?? [];
			absenceDigest = appState.bootstrap.dashboard.absenceDigest ?? [];
		}
		loadDashboard();
	});
</script>

<section class="space-y-6 animate-fade-in" aria-label="Employee Leave Dashboard">
	<header class="relative overflow-hidden glass-panel shade-card-slate rounded-2xl p-4 sm:p-6 lg:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
		<div class="absolute inset-x-0 top-0 h-[3px] brand-accent-bar" aria-hidden="true"></div>
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-2.5 text-xs font-semibold uppercase tracking-wider text-emerald-700">
				<span class="inline-flex items-center gap-1.5">
					<span class="w-1.5 h-1.5 rounded-full bg-emerald-600" aria-hidden="true"></span>
					<span>{user?.department || 'Agri Experience'}</span>
				</span>
				<span class="text-slate-300" aria-hidden="true">•</span>
				<span class="text-slate-600">{(user?.role || 'staff').toUpperCase()}</span>
				<span class="text-slate-300 hidden sm:inline" aria-hidden="true">•</span>
				<span class="text-slate-600 font-medium normal-case tracking-normal tabular-nums hidden sm:inline">{todayFormatted}</span>
			</div>
			<h1 class="font-display text-2xl sm:text-3xl font-bold text-slate-900 mt-2 tracking-tight">
				Welcome back, {user?.name || 'Team Member'}
			</h1>
			<p class="text-sm text-slate-600 mt-1.5 max-w-2xl">
				Overview of your statutory leave entitlements, upcoming Kenya gazetted holidays, and recent requests.
			</p>
		</div>

		<div class="grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full lg:w-auto shrink-0">
			<button
				type="button"
				onclick={() => setActiveView('apply')}
				class="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#2b6b2f] hover:bg-[#215325] active:scale-[0.98] text-white text-sm font-semibold shadow-xs transition-[background-color,transform,box-shadow] duration-150 ease-out inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
			>
				<i class="fa-solid fa-calendar-plus text-xs" aria-hidden="true"></i>
				<span>Apply for Leave</span>
			</button>
			<button
				type="button"
				onclick={() => setActiveView('handover')}
				class="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/75 hover:bg-white active:scale-[0.98] text-slate-700 border border-slate-200/80 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 ease-out inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
			>
				<i class="fa-solid fa-handshake text-xs text-slate-600" aria-hidden="true"></i>
				<span>{showCompensation ? 'Handover & TOIL' : 'Handover'}</span>
			</button>
			{#if isSupervisorOrAbove}
				<button
					type="button"
					onclick={() => setActiveView('team')}
					class="min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-50/80 hover:bg-sky-100/80 active:scale-[0.98] text-[#1073af] border border-sky-200/80 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 ease-out inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1073af] focus-visible:ring-offset-2"
				>
					<i class="fa-solid fa-user-check text-xs" aria-hidden="true"></i>
					<span>Team Approvals</span>
					{#if pendingApprovalsCount > 0}
						<span class="px-1.5 py-0.5 rounded-md bg-[#1073af] text-white text-[11px] font-bold tabular-nums leading-none">
							{pendingApprovalsCount}
						</span>
					{/if}
				</button>
			{/if}
		</div>
	</header>

	{#if loadError}
		<div
			role="alert"
			class="bg-rose-50/90 border border-rose-200/80 rounded-2xl p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs"
		>
			<div class="flex items-center gap-3 text-rose-800 text-sm">
				<i class="fa-solid fa-circle-exclamation shrink-0" aria-hidden="true"></i>
				<span>{loadError}</span>
			</div>
			<button
				type="button"
				onclick={loadDashboard}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 focus-visible:ring-offset-2"
			>
				<i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
				<span>Retry</span>
			</button>
		</div>
	{/if}

	{#if isSupervisorOrAbove && pendingApprovalsCount > 0}
		<aside
			class="glass-card shade-card-amber border-amber-200/80 rounded-2xl p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5"
			role="alert"
		>
			<div class="flex items-center gap-3.5">
				<span class="w-9 h-9 rounded-full bg-transparent ring-1 ring-amber-300/80 text-amber-800 flex items-center justify-center shrink-0">
					<i class="fa-solid fa-bell text-sm" aria-hidden="true"></i>
				</span>
				<div>
					<p class="text-sm font-bold text-amber-950 tabular-nums">
						{pendingApprovalsCount} Pending {pendingApprovalsCount === 1 ? 'Approval' : 'Approvals'} Requiring Action
					</p>
					<p class="text-xs text-amber-900">
						Team leave {pendingApprovalsCount === 1 ? 'request is' : 'requests are'} waiting for your review.
					</p>
				</div>
			</div>
			<button
				type="button"
				onclick={() => setActiveView('team')}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 active:scale-[0.98] text-white text-xs font-semibold shadow-xs transition-[background-color,transform] duration-150 ease-out inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 focus-visible:ring-offset-2"
			>
				<i class="fa-solid fa-user-check" aria-hidden="true"></i>
				<span>Review Team Approvals</span>
				<i class="fa-solid fa-arrow-right text-[11px]" aria-hidden="true"></i>
			</button>
		</aside>
	{/if}

	{#if (balances?.broughtForward?.available ?? 0) > 0 && !balances?.broughtForward?.isExpired && balances?.broughtForward?.expiryDate}
		<aside
			class="glass-card shade-card-amber border-amber-200/80 rounded-2xl p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5"
			role="status"
		>
			<div class="flex items-center gap-3.5">
				<span class="w-9 h-9 rounded-full bg-transparent ring-1 ring-amber-300/80 text-amber-800 flex items-center justify-center shrink-0">
					<i class="fa-solid fa-hourglass-half text-sm" aria-hidden="true"></i>
				</span>
				<div>
					<p class="text-sm font-bold text-amber-950">
						Easter Brought-Forward Expiry Notice
					</p>
					<p class="text-xs text-amber-900 tabular-nums">
						<strong>{formatDays(balances.broughtForward.available)}</strong> brought-forward {balances.broughtForward.available === 1 ? 'day' : 'days'} at risk — expires on <strong>{formatDate(balances.broughtForward.expiryDate)}</strong>.
					</p>
				</div>
			</div>
			<button
				type="button"
				onclick={() => setActiveView('apply')}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 active:scale-[0.98] text-white text-xs font-semibold shadow-xs transition-[background-color,transform] duration-150 ease-out inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
			>
				<i class="fa-solid fa-calendar-plus" aria-hidden="true"></i>
				<span>Use Brought-Forward Days</span>
			</button>
		</aside>
	{/if}

	{#if balances}
		<section
			aria-label="Leave Balances"
			class="grid grid-cols-2 {showCompensation ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3 sm:gap-4"
		>
			<!-- Annual Leave -->
			<article class="glass-card shade-card-emerald rounded-2xl p-4 sm:p-5 flex flex-col justify-between card-lift stagger-1">
				<div>
					<div class="flex items-center justify-between gap-2">
						<span class="text-xs font-semibold uppercase tracking-wider text-slate-600">Annual Leave</span>
						<span class="w-8 h-8 rounded-full bg-transparent ring-1 ring-emerald-600/20 text-emerald-700 flex items-center justify-center shrink-0">
							<i class="fa-solid fa-umbrella-beach text-xs" aria-hidden="true"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span class="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
							{formatDays(balances.annual.available)}
						</span>
						<span class="text-xs font-medium text-slate-600">days</span>
					</div>
				</div>
				<div class="mt-3.5 space-y-1.5">
					<div
						class="w-full h-1.5 rounded-full bg-emerald-100/90 overflow-hidden"
						role="progressbar"
						aria-label="Annual leave utilization"
						aria-valuenow={annualUtilizationPct(balances)}
						aria-valuemin={0}
						aria-valuemax={100}
					>
						<div
							class="h-full rounded-full bg-gradient-to-r from-[#2b6b2f] to-[#4ca850] transition-[width] duration-300 ease-out"
							style="width: {annualUtilizationPct(balances)}%"
						></div>
					</div>
					<p class="text-xs text-slate-600 tabular-nums">
						Accrued: <strong class="text-slate-800">{formatDays(balances.annual.accrued)}</strong> • Used:
						<strong class="text-slate-800">{formatDays(balances.annual.used)}</strong>
					</p>
					<div class="pt-1">
						<button
							type="button"
							onclick={() =>
								navigateToApplyLeave({
									startDate: '',
									endDate: '',
									reason: '',
									leaveType: 'Annual Leave'
								})}
							class="inline-flex items-center gap-1 text-xs font-semibold text-[#2b6b2f] hover:text-[#215325] py-1 -my-0.5 rounded-md transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2b6b2f] focus-visible:ring-offset-1"
						>
							<span>Apply &rarr;</span>
						</button>
					</div>
				</div>
			</article>

			<!-- Brought Forward -->
			<article class="glass-card shade-card-blue rounded-2xl p-4 sm:p-5 flex flex-col justify-between card-lift stagger-2">
				<div>
					<div class="flex items-center justify-between gap-2">
						<span class="text-xs font-semibold uppercase tracking-wider text-slate-600">Brought Forward</span>
						<span class="w-8 h-8 rounded-full bg-transparent ring-1 ring-[#1073af]/20 text-[#1073af] flex items-center justify-center shrink-0">
							<i class="fa-solid fa-forward text-xs" aria-hidden="true"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span class="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
							{formatDays(balances.broughtForward.available)}
						</span>
						<span class="text-xs font-medium text-slate-600">days</span>
					</div>
				</div>
				<p class="text-xs text-slate-600 mt-3.5 tabular-nums">
					{#if balances.broughtForward.isExpired}
						<span class="text-rose-700 font-semibold">Expired at Easter</span>
					{:else if balances.broughtForward.expiryDate}
						Expires: <strong class="text-slate-800">{formatDate(balances.broughtForward.expiryDate)}</strong>
					{:else}
						Easter rollover pool
					{/if}
				</p>
			</article>

			{#if showCompensation}
				<!-- Compensation / TOIL -->
				<article class="glass-card shade-card-slate rounded-2xl p-4 sm:p-5 flex flex-col justify-between card-lift stagger-3">
					<div>
						<div class="flex items-center justify-between gap-2">
							<span class="text-xs font-semibold uppercase tracking-wider text-slate-600">Compensation (TOIL)</span>
							<span class="w-8 h-8 rounded-full bg-transparent ring-1 ring-slate-900/15 text-slate-700 flex items-center justify-center shrink-0">
								<i class="fa-solid fa-clock-rotate-left text-xs" aria-hidden="true"></i>
							</span>
						</div>
						<div class="mt-3 flex items-baseline gap-1.5">
							<span class="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
								{formatDays(balances.compensation.balance)}
							</span>
							<span class="text-xs font-medium text-slate-600">days</span>
						</div>
					</div>
					<div class="mt-3.5 space-y-1.5">
						<p class="text-xs text-slate-600 tabular-nums">
							Earned YTD: <strong class="text-slate-800">{formatDays(balances.compensation.earnedYtd)}</strong> • Never expires
						</p>
						{#if balances.compensation.balance > 0}
							<div class="pt-1">
								<button
									type="button"
									onclick={() =>
										navigateToApplyLeave({
											startDate: '',
											endDate: '',
											reason: '',
											leaveType: 'Compensation Leave'
										})}
									class="inline-flex items-center gap-1 text-xs font-semibold text-[#1073af] hover:text-[#0d5f92] py-1 -my-0.5 rounded-md transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1073af] focus-visible:ring-offset-1"
								>
									<span>Use TOIL &rarr;</span>
								</button>
							</div>
						{/if}
					</div>
				</article>
			{/if}

			<!-- Sick Leave -->
			<article class="glass-card shade-card-amber rounded-2xl p-4 sm:p-5 flex flex-col justify-between card-lift stagger-4">
				<div>
					<div class="flex items-center justify-between gap-2">
						<span class="text-xs font-semibold uppercase tracking-wider text-slate-600">Sick Leave</span>
						<span class="w-8 h-8 rounded-full bg-transparent ring-1 ring-amber-600/25 text-amber-700 flex items-center justify-center shrink-0">
							<i class="fa-solid fa-kit-medical text-xs" aria-hidden="true"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span class="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
							{formatDays(balances.sick.available)}
						</span>
						<span class="text-xs font-medium text-slate-600">left</span>
					</div>
				</div>
				<div class="mt-3.5 space-y-1.5">
					<div
						class="w-full h-1.5 rounded-full bg-amber-100/90 overflow-hidden"
						role="progressbar"
						aria-label="Sick leave utilization"
						aria-valuenow={sickUtilizationPct(balances)}
						aria-valuemin={0}
						aria-valuemax={100}
					>
						<div
							class="h-full rounded-full bg-amber-600 transition-[width] duration-300 ease-out"
							style="width: {sickUtilizationPct(balances)}%"
						></div>
					</div>
					<p class="text-xs text-slate-600 tabular-nums">
						Used: <strong class="text-slate-800">{formatDays(balances.sick.used)}</strong> / {formatDays(balances.sick.allocation)} days
					</p>
					<div class="pt-1">
						<button
							type="button"
							onclick={() =>
								navigateToApplyLeave({
									startDate: '',
									endDate: '',
									reason: '',
									leaveType: 'Sick Leave'
								})}
							class="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-amber-950 py-1 -my-0.5 rounded-md transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700 focus-visible:ring-offset-1"
						>
							<span>Log Sick &rarr;</span>
						</button>
					</div>
				</div>
			</article>

			<!-- Deficit Card -->
			<article
				class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between card-lift stagger-5 {showCompensation ? 'col-span-2 lg:col-span-1' : ''} {balances.annual.deficit > 0
					? 'shade-card-rose border-rose-200/80'
					: 'shade-card-emerald border-emerald-200/80'}"
			>
				<div>
					<div class="flex items-center justify-between gap-2">
						<span
							class="text-xs font-semibold uppercase tracking-wider {balances.annual.deficit > 0
								? 'text-rose-700'
								: 'text-emerald-800'}"
						>
							Leave Deficit
						</span>
						<span
							class="w-8 h-8 rounded-full bg-transparent ring-1 flex items-center justify-center shrink-0 {balances.annual.deficit > 0
								? 'ring-rose-600/25 text-rose-700'
								: 'ring-emerald-600/25 text-emerald-700'}"
						>
							<i class="fa-solid {balances.annual.deficit > 0 ? 'fa-triangle-exclamation' : 'fa-circle-check'} text-xs" aria-hidden="true"></i>
						</span>
					</div>
					<div class="mt-3 flex items-baseline gap-1.5">
						<span
							class="text-2xl sm:text-3xl font-extrabold tabular-nums tracking-tight {balances.annual.deficit > 0
								? 'text-rose-700'
								: 'text-emerald-800'}"
						>
							{formatDays(balances.annual.deficit)}
						</span>
						<span class="text-xs font-medium {balances.annual.deficit > 0 ? 'text-rose-700' : 'text-emerald-800'}">
							days
						</span>
					</div>
				</div>
				<p class="text-xs mt-3.5 tabular-nums {balances.annual.deficit > 0 ? 'text-rose-800' : 'text-emerald-800'}">
					Borrowing cap: <strong>{formatDays(balances.annual.monthlyRate * 6)}</strong> days
				</p>
			</article>
		</section>
	{/if}

	<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
		<section aria-label="Recent Leave Applications" class="lg:col-span-2 glass-panel rounded-2xl overflow-hidden">
			<header class="px-4 sm:px-6 py-4 shade-card-slate border-b border-slate-200/70 flex items-center justify-between gap-4">
				<div>
					<h2 class="text-base font-bold text-slate-900">Recent Leave Applications</h2>
					<p class="text-xs text-slate-600">Your latest requests and approval status</p>
				</div>
				<button
					type="button"
					onclick={() => setActiveView('my-applications')}
					class="min-h-[44px] px-3 py-2 -mr-2 rounded-xl text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50/60 transition-colors duration-150 inline-flex items-center gap-1.5 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1"
				>
					<span>View All</span>
					<i class="fa-solid fa-arrow-right text-[11px]" aria-hidden="true"></i>
				</button>
			</header>

			{#if loading && recentApplications.length === 0}
				<div role="status" aria-live="polite" class="p-8 text-center text-sm text-slate-600">
					<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-700" aria-hidden="true"></i>Loading applications...
				</div>
			{:else if recentApplications.length === 0}
				<div class="p-10 text-center">
					<div class="w-12 h-12 rounded-full bg-transparent ring-1 ring-slate-200 text-slate-500 flex items-center justify-center mx-auto mb-3">
						<i class="fa-solid fa-calendar-day text-lg" aria-hidden="true"></i>
					</div>
					<p class="text-sm font-semibold text-slate-800">No leave applications yet</p>
					<p class="text-xs text-slate-600 mt-1">Click "Apply for Leave" to submit your first request.</p>
				</div>
			{:else}
				<div class="divide-y divide-slate-100">
					{#each recentApplications.slice(0, 6) as app (app.id)}
						{@const statusLabel = displayStatusLabel(app)}
						<button
							type="button"
							onclick={() => navigateToApplication(app.id)}
							class="group w-full text-left px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50/75 active:bg-slate-100/70 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2b6b2f]"
						>
							<div class="min-w-0">
								<div class="flex flex-wrap items-center gap-2">
									<span class="font-semibold text-sm text-slate-900 group-hover:text-[#2b6b2f] transition-colors duration-150">{app.leaveType}</span>
									<span class="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200/70">
										{app.leaveMode}
									</span>
								</div>
								<p class="text-xs text-slate-600 mt-1 tabular-nums">
									{formatDate(app.startDate)}
									{#if app.startDate !== app.endDate}
										→ {formatDate(app.endDate)}
									{/if}
									• <strong class="text-slate-800">{formatDays(app.duration)} day(s)</strong>
								</p>
							</div>
							<div class="w-full sm:w-auto flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
								<span
									class="px-2.5 py-1 rounded-full text-xs font-semibold border shrink-0 {statusLabel === 'Pending HR'
										? 'bg-sky-50 text-[#1073af] border-sky-200/80'
										: statusBadgeClass(app.status)}"
								>
									{statusLabel}
								</span>
								<i
									class="fa-solid fa-chevron-right text-[11px] text-slate-400 group-hover:text-[#2b6b2f] group-hover:translate-x-0.5 transition-[color,transform] duration-150 shrink-0"
									aria-hidden="true"
								></i>
							</div>
						</button>
					{/each}
				</div>
			{/if}
		</section>

		<div class="space-y-6">
			<section aria-labelledby="absence-digest-heading" class="glass-panel rounded-2xl overflow-hidden flex flex-col">
				<header class="px-4 sm:px-6 py-4 shade-card-blue border-b border-slate-200/70 flex items-center justify-between gap-3">
					<div class="flex items-center gap-2.5 min-w-0">
						<span class="text-[#1073af] bg-transparent shrink-0" aria-hidden="true">
							<i class="fa-solid fa-users-slash text-sm"></i>
						</span>
						<h2 id="absence-digest-heading" class="text-sm font-bold text-slate-900 truncate">
							Who's Away Today
						</h2>
					</div>
					<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
						{absenceDigest.length}
					</span>
				</header>

				<div class="divide-y divide-slate-100 max-h-72 overflow-y-auto">
					{#if absenceDigest.length === 0}
						<div class="p-6 text-center text-xs text-slate-600">
							Everyone is in today — no approved staff absences.
						</div>
					{:else}
						{#each absenceDigest as away, idx (`${away.email}-${away.startDate}-${idx}`)}
							<article class="px-4 sm:px-5 py-3.5 space-y-1 hover:bg-slate-50/60 transition-colors duration-150">
								<div class="flex flex-wrap items-start justify-between gap-1.5">
									<p class="text-sm font-semibold text-slate-900 min-w-0 leading-snug">
										{away.name}
										<span class="text-xs font-medium text-slate-600">({away.department})</span>
									</p>
									<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-sky-50 text-[#1073af] border border-sky-200/80 shrink-0">
										{away.leaveType}
									</span>
								</div>
								<p class="text-xs text-slate-600 tabular-nums">
									Ends {formatDate(away.endDate)}
									{#if away.handoverName}
										<span class="text-slate-400 mx-1" aria-hidden="true">•</span>
										Cover: <strong class="text-slate-800">{away.handoverName}</strong>
									{/if}
								</p>
							</article>
						{/each}
					{/if}
				</div>
			</section>
		</div>
	</div>

	<!-- Upcoming Public Holidays & Long Weekend Planner -->
	<section
		aria-labelledby="long-weekend-planner-heading"
		class="glass-panel rounded-2xl overflow-hidden"
	>
		<header class="px-4 sm:px-6 py-4 border-b border-slate-200/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shade-card-emerald">
			<div class="flex items-start gap-3">
				<span class="mt-0.5 text-[#4ca850] bg-transparent shrink-0" aria-hidden="true">
					<i class="fa-solid fa-calendar-week text-base"></i>
				</span>
				<div>
					<h2 id="long-weekend-planner-heading" class="text-sm font-bold text-[#0b1f1c] text-balance">
						Upcoming Public Holidays &amp; Long Weekend Planner
					</h2>
					<p class="text-xs text-slate-600 text-pretty mt-0.5">
						Kenya gazetted holidays are auto-excluded from leave days. Spot 3-day weekends and 1-day bridge opportunities.
					</p>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
				{#if futureHolidays.length > 5}
					<button
						type="button"
						onclick={() => (showAllHolidays = !showAllHolidays)}
						class="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/80 hover:bg-white text-[#1073af] border border-[#1073af]/25 text-xs font-semibold transition-ui pressable inline-flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1073af]"
					>
						<span>{showAllHolidays ? 'Show Top 5' : `Show All (${futureHolidays.length})`}</span>
					</button>
				{/if}
				{#if isAdmin}
					<button
						type="button"
						onclick={() => setActiveView('admin')}
						class="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80 text-xs font-semibold transition-ui pressable inline-flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b6b2f]"
					>
						Manage Holidays
					</button>
				{/if}
				<button
					type="button"
					onclick={() => navigateToApplyLeave(null)}
					class="min-h-[44px] px-4 py-2 rounded-xl bg-[#2b6b2f] hover:bg-[#215325] active:scale-[0.98] text-white text-xs font-semibold shadow-xs transition-[background-color,transform] duration-150 ease-out inline-flex items-center justify-center gap-2 shrink-0 w-fit cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b6b2f]"
				>
					<i class="fa-solid fa-calendar-plus" aria-hidden="true"></i>
					<span>Plan Leave Ahead</span>
				</button>
			</div>
		</header>

		<div class="p-4 sm:p-5">
			{#if plannedHolidays.length === 0}
				<p class="text-xs text-slate-600 text-center py-4">
					No upcoming public holidays scheduled.
				</p>
			{:else}
				<div class="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-2 -mx-1 px-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-5 sm:overflow-visible items-stretch sm:items-start">
					{#each plannedHolidays as h, idx (h.id)}
						<article
							class="min-w-[240px] sm:min-w-0 snap-start glass-card rounded-xl p-3 flex flex-col gap-2 card-lift stagger-{Math.min(5, idx + 1)} {h.bridgeKind !== 'standard'
								? 'border-[#1073af]/25 border-l-[3px] border-l-[#1073af] shade-card-blue'
								: 'border-slate-200/80 border-l-[3px] border-l-[#4ca850]'}"
						>
							<div class="flex items-center justify-between gap-1.5">
								<span
									class="px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums {h.daysAway <= 14
										? 'bg-emerald-100 text-[#215325] border border-emerald-200/80'
										: 'bg-slate-100 text-slate-700 border border-slate-200/80'}"
								>
									{h.countdown}
								</span>
								<span class="text-[10px] font-medium text-slate-600 tabular-nums">
									{h.weekday}, {formatDate(h.date)}
								</span>
							</div>

							<h3 class="text-xs font-bold text-[#0b1f1c] leading-snug line-clamp-2" title={h.name}>
								{h.name}
							</h3>

							<div class="space-y-1.5 pt-1.5 border-t border-slate-200/60">
								{#if h.bridgeTip}
									<p class="text-[11px] font-medium text-[#1073af] bg-[#1073af]/[0.06] border border-[#1073af]/20 rounded-lg px-2 py-1 flex items-start gap-1.5">
										<i class="fa-solid fa-calendar-check text-[#1073af] text-[10px] shrink-0 mt-0.5" aria-hidden="true"></i>
										<span class="line-clamp-2">{h.bridgeTip}</span>
									</p>
									{#if h.bridgeDate && h.bridgeLabel}
										<button
											type="button"
											onclick={() =>
												navigateToApplyLeave({
													startDate: h.bridgeDate!,
													endDate: h.bridgeDate!,
													reason: `Long weekend bridge day for ${h.name}`,
													leaveType: 'Annual Leave'
												})}
											class="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg bg-[#1073af] hover:bg-[#0d5f92] active:scale-[0.98] text-white text-[11px] font-semibold transition-[background-color,transform] duration-150 ease-out cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1073af]"
										>
											{h.bridgeLabel}
										</button>
									{/if}
								{:else}
									<p class="text-[11px] text-[#215325] flex items-center gap-1.5 font-medium py-0.5">
										<i class="fa-solid fa-circle-check text-[#4ca850] text-[10px]" aria-hidden="true"></i>
										<span>Standard Holiday</span>
									</p>
								{/if}
							</div>
						</article>
					{/each}
				</div>
			{/if}
		</div>
	</section>
</section>
