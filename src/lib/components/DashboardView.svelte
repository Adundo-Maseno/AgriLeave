<script lang="ts">
	import { onMount } from 'svelte';
	import { api, type DashboardPayload, type GazettedHoliday, type LeaveApplication, type LeaveBalances } from '$lib/api';
	import { appState, navigateToApplication, navigateToApplyLeave, setActiveView } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass, statusIconClass } from '$lib/format';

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
	const isSuperAdmin = $derived(Boolean(user?.isSuperAdmin));
	const pendingApprovalsCount = $derived(appState.bootstrap?.dashboard?.pendingApprovalsCount ?? 0);
	const config = $derived(appState.bootstrap?.dashboard?.config ?? {});
	const showCompensation = $derived(config.feature_compensation_leave !== 'false');

	const todayFormatted = new Date().toLocaleDateString('en-KE', {
		weekday: 'long',
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	});

	function formatRoleLabel(role?: string): string {
		const raw = (role || 'staff').trim().toLowerCase();
		if (raw === 'hr') return 'HR';
		return raw.charAt(0).toUpperCase() + raw.slice(1);
	}

	function displayStatusLabel(app: LeaveApplication): string {
		const stage = (app.approvalStage || '').toLowerCase();
		const s = (app.status || '').toLowerCase();
		if (s === 'cancelled' || s === 'declined' || s === 'approved') return app.status;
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

	const RING_RADIUS = 22;
	const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

	function ringDashOffset(remaining: number, total: number): number {
		if (total <= 0) return RING_CIRCUMFERENCE;
		const ratio = Math.min(1, Math.max(0, remaining / total));
		return RING_CIRCUMFERENCE * (1 - ratio);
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
	<header class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div class="min-w-0">
			<h1 class="font-display text-2xl sm:text-3xl font-bold text-agri-ink tracking-tight">
				{isSuperAdmin ? 'System Overview' : 'Leave Overview'}
			</h1>
			<p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-agri-muted tabular-nums">
				<span class="text-agri-ink font-semibold">{user?.name || 'Team Member'}</span>
				<span class="text-agri-border" aria-hidden="true">•</span>
				<span class="text-brand-green-dark font-semibold">{user?.department || 'Agri Experience'}</span>
				<span class="text-agri-border" aria-hidden="true">•</span>
				<span>{formatRoleLabel(user?.role)}</span>
				<span class="text-agri-border hidden sm:inline" aria-hidden="true">•</span>
				<span class="hidden sm:inline">{todayFormatted}</span>
			</p>
		</div>

		<div class="grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full lg:w-auto shrink-0">
			{#if isSuperAdmin}
				<button
					type="button"
					onclick={() => setActiveView('staff')}
					class="min-h-[44px] px-4 py-2.5 rounded-lg bg-brand-green-dark hover:bg-brand-green active:scale-[0.98] text-white text-sm font-semibold shadow-xs transition-[background-color,transform,box-shadow] duration-150 ease-[var(--ease-out-expo)] inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					<i class="fa-solid fa-users-gear text-xs text-current" aria-hidden="true"></i>
					<span>Staff Management</span>
				</button>
				<button
					type="button"
					onclick={() => setActiveView('admin')}
					class="min-h-[44px] px-4 py-2.5 rounded-lg border border-agri-border bg-agri-surface text-agri-ink hover:bg-brand-blue-soft hover:text-brand-blue active:scale-[0.98] text-sm font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out-expo)] inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					<i class="fa-solid fa-sliders text-xs text-current" aria-hidden="true"></i>
					<span>System Admin</span>
				</button>
			{:else}
				<button
					type="button"
					onclick={() => setActiveView('apply')}
					class="min-h-[44px] px-4 py-2.5 rounded-lg bg-brand-green-dark hover:bg-brand-green active:scale-[0.98] text-white text-sm font-semibold shadow-xs transition-[background-color,transform,box-shadow] duration-150 ease-[var(--ease-out-expo)] inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					<i class="fa-solid fa-calendar-plus text-xs text-current" aria-hidden="true"></i>
					<span>Apply for Leave</span>
				</button>
				<button
					type="button"
					onclick={() => setActiveView('handover')}
					class="min-h-[44px] px-4 py-2.5 rounded-lg border border-agri-border bg-agri-surface text-agri-ink hover:bg-brand-blue-soft hover:text-brand-blue active:scale-[0.98] text-sm font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out-expo)] inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					<i class="fa-solid fa-handshake text-xs text-current" aria-hidden="true"></i>
					<span>{showCompensation ? 'Handover & TOIL' : 'Handover'}</span>
				</button>
			{/if}
			{#if isSupervisorOrAbove}
				<button
					type="button"
					onclick={() => setActiveView('team')}
					class="min-h-[44px] px-4 py-2.5 rounded-lg bg-brand-blue-soft hover:bg-brand-blue hover:text-white active:scale-[0.98] text-brand-blue border border-brand-blue/25 text-sm font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out-expo)] inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					<i class="fa-solid fa-user-check text-xs text-current" aria-hidden="true"></i>
					<span>Team Approvals</span>
					{#if pendingApprovalsCount > 0}
						<span class="px-1.5 py-0.5 rounded-md bg-brand-blue text-white text-[11px] font-bold tabular-nums leading-none">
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
				class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer shrink-0 inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 focus-visible:ring-offset-2"
			>
				<i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
				<span>Retry</span>
			</button>
		</div>
	{/if}

	{#if isSupervisorOrAbove && pendingApprovalsCount > 0}
		<div
			role="region"
			aria-label="Pending team approvals"
			class="glass-card bg-amber-50/75 border-amber-200/80 rounded-2xl p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5"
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
		</div>
	{/if}

	{#if isSuperAdmin}
		<div
			role="region"
			aria-label="System management account notice"
			class="glass-card rounded-2xl p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5 border-brand-blue/25 bg-brand-blue-soft/45"
		>
			<div class="flex items-center gap-3.5">
				<span class="w-9 h-9 rounded-full bg-agri-surface ring-1 ring-brand-blue/25 text-brand-blue flex items-center justify-center shrink-0">
					<i class="fa-solid fa-shield-halved text-sm" aria-hidden="true"></i>
				</span>
				<div>
					<p class="text-sm font-bold text-agri-ink">System Management Account</p>
					<p class="text-xs text-agri-muted">
						This Super Admin account is dedicated to system governance and does not accrue or apply for leave. Sign in with your personal staff account to submit leave requests.
					</p>
				</div>
			</div>
			<button
				type="button"
				onclick={() => setActiveView('hr')}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark active:scale-[0.98] text-white text-xs font-semibold shadow-xs transition-[background-color,transform] duration-150 ease-out inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
			>
				<i class="fa-solid fa-chart-pie" aria-hidden="true"></i>
				<span>HR Overview</span>
			</button>
		</div>
	{/if}

	{#if !isSuperAdmin && (balances?.broughtForward?.available ?? 0) > 0 && !balances?.broughtForward?.isExpired && balances?.broughtForward?.expiryDate}
		<div
			role="region"
			aria-label="Brought-forward leave expiry notice"
			class="glass-card bg-amber-50/75 border-amber-200/80 rounded-2xl p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5"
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
		</div>
	{/if}

	{#if !isSuperAdmin && balances}
		{@const annualTotal = Math.max(balances.annual.accrued + balances.annual.used, balances.annual.available, 21)}
		{@const sickTotal = Math.max(balances.sick.allocation || 14, 1)}
		<section
			aria-label="Leave Balances"
			class="grid grid-cols-2 {showCompensation ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3 sm:gap-4"
		>
			<!-- Annual Leave -->
			<article class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
				<div class="flex items-start justify-between gap-2">
					<div>
						<span class="text-xs font-semibold text-agri-muted block">Annual Leave</span>
						<div class="mt-2 flex items-baseline gap-1.5">
							<span class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">
								{formatDays(balances.annual.available)}
							</span>
							<span class="text-xs font-medium text-agri-muted">days</span>
						</div>
					</div>
					<svg class="w-11 h-11 shrink-0" viewBox="0 0 56 56" role="img" aria-label="Annual leave available: {formatDays(balances.annual.available)} days">
						<circle cx="28" cy="28" r={RING_RADIUS} fill="none" stroke="var(--color-agri-border)" stroke-width="5" />
						<circle
							cx="28"
							cy="28"
							r={RING_RADIUS}
							fill="none"
							stroke="var(--color-brand-green)"
							stroke-width="5"
							stroke-linecap="round"
							transform="rotate(-90 28 28)"
							stroke-dasharray={RING_CIRCUMFERENCE}
							stroke-dashoffset={ringDashOffset(balances.annual.available, annualTotal)}
						/>
					</svg>
				</div>
				<div class="mt-3 space-y-1">
					<p class="text-xs text-agri-muted tabular-nums">
						Accrued: <strong class="text-agri-ink">{formatDays(balances.annual.accrued)}</strong> • Used:
						<strong class="text-agri-ink">{formatDays(balances.annual.used)}</strong>
					</p>
					<div>
						<button
							type="button"
							onclick={() =>
								navigateToApplyLeave({
									startDate: '',
									endDate: '',
									reason: '',
									leaveType: 'Annual Leave'
								})}
							class="min-h-[44px] px-2.5 -mx-2.5 inline-flex items-center gap-1 text-xs font-semibold text-brand-green-dark hover:text-brand-green rounded-md transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							<span>Apply &rarr;</span>
						</button>
					</div>
				</div>
			</article>

			<!-- Brought Forward -->
			<article class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
				<div>
					<span class="text-xs font-semibold uppercase tracking-wider text-agri-muted block">Brought Forward</span>
					<div class="mt-2.5 flex items-baseline gap-1.5">
						<span class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">
							{formatDays(balances.broughtForward.available)}
						</span>
						<span class="text-xs font-medium text-agri-muted">days</span>
					</div>
				</div>
				<p class="text-xs text-agri-muted mt-3.5 tabular-nums">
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
				<article class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
					<div>
						<span class="text-xs font-semibold uppercase tracking-wider text-agri-muted block">Compensation (TOIL)</span>
						<div class="mt-2.5 flex items-baseline gap-1.5">
							<span class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">
								{formatDays(balances.compensation.balance)}
							</span>
							<span class="text-xs font-medium text-agri-muted">days</span>
						</div>
					</div>
					<div class="mt-3.5 space-y-1.5">
						<p class="text-xs text-agri-muted tabular-nums">
							Earned YTD: <strong class="text-slate-800">{formatDays(balances.compensation.earnedYtd)}</strong> • Never expires
						</p>
						{#if balances.compensation.balance > 0}
							<div>
								<button
									type="button"
									onclick={() =>
										navigateToApplyLeave({
											startDate: '',
											endDate: '',
											reason: '',
											leaveType: 'Compensation Leave'
										})}
									class="min-h-[44px] px-2.5 -mx-2.5 inline-flex items-center gap-1 text-xs font-semibold text-brand-blue hover:text-brand-blue-dark rounded-md transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
								>
									<span>Use TOIL &rarr;</span>
								</button>
							</div>
						{/if}
					</div>
				</article>
			{/if}

			<!-- Sick Leave -->
			<article class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
				<div class="flex items-start justify-between gap-2">
					<div>
						<span class="text-xs font-semibold text-agri-muted block">Sick Leave</span>
						<div class="mt-2 flex items-baseline gap-1.5">
							<span class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">
								{formatDays(balances.sick.available)}
							</span>
							<span class="text-xs font-medium text-agri-muted">left</span>
						</div>
					</div>
					<svg class="w-11 h-11 shrink-0" viewBox="0 0 56 56" role="img" aria-label="Sick leave remaining: {formatDays(balances.sick.available)} days">
						<circle cx="28" cy="28" r={RING_RADIUS} fill="none" stroke="var(--color-agri-border)" stroke-width="5" />
						<circle
							cx="28"
							cy="28"
							r={RING_RADIUS}
							fill="none"
							stroke="var(--color-brand-blue)"
							stroke-width="5"
							stroke-linecap="round"
							transform="rotate(-90 28 28)"
							stroke-dasharray={RING_CIRCUMFERENCE}
							stroke-dashoffset={ringDashOffset(balances.sick.available, sickTotal)}
						/>
					</svg>
				</div>
				<div class="mt-3 space-y-1">
					<p class="text-xs text-agri-muted tabular-nums">
						Used: <strong class="text-agri-ink">{formatDays(balances.sick.used)}</strong> / {formatDays(balances.sick.allocation)} days
					</p>
					<div>
						<button
							type="button"
							onclick={() =>
								navigateToApplyLeave({
									startDate: '',
									endDate: '',
									reason: '',
									leaveType: 'Sick Leave'
								})}
							class="min-h-[44px] px-2.5 -mx-2.5 inline-flex items-center gap-1 text-xs font-semibold text-brand-blue hover:text-brand-blue-dark rounded-md transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							<span>Log Sick &rarr;</span>
						</button>
					</div>
				</div>
			</article>

			<!-- Deficit Card -->
			<article
				class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between {showCompensation ? 'col-span-2 lg:col-span-1' : ''} {balances.annual.deficit > 0
					? 'bg-rose-50/65 border-rose-200/80'
					: 'bg-brand-green-soft/65 border-brand-green/25/80'}"
			>
				<div>
					<span
						class="text-xs font-semibold uppercase tracking-wider block {balances.annual.deficit > 0
							? 'text-rose-700'
							: 'text-emerald-800'}"
					>
						Leave Deficit
					</span>
					<div class="mt-2.5 flex items-baseline gap-1.5">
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

	<div class="grid grid-cols-1 {isSuperAdmin ? 'lg:grid-cols-1' : 'lg:grid-cols-3'} gap-6">
		{#if !isSuperAdmin}
		<section aria-label="Recent Leave Applications" class="lg:col-span-2 glass-panel rounded-2xl overflow-hidden">
			<header class="px-4 sm:px-6 py-4 bg-white/60 border-b border-agri-border flex items-center justify-between gap-4">
				<div>
					<h2 class="text-base font-bold text-agri-ink">Recent Leave Applications</h2>
					<p class="text-xs text-agri-muted">Your latest requests and approval status</p>
				</div>
				<button
					type="button"
					onclick={() => setActiveView('my-applications')}
					class="min-h-[44px] px-3 py-2 -mr-2 rounded-xl text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50/60 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] inline-flex items-center gap-1.5 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-1"
				>
					<span>View All</span>
					<i class="fa-solid fa-arrow-right text-[11px]" aria-hidden="true"></i>
				</button>
			</header>

			{#if loading && recentApplications.length === 0}
				<div role="status" aria-live="polite" class="divide-y divide-agri-border/60">
					<span class="sr-only">Loading applications...</span>
					{#each [0, 1, 2, 3] as row (row)}
						<div class="px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 animate-pulse" aria-hidden="true">
							<div class="space-y-2 flex-1">
								<div class="flex items-center gap-2">
									<div class="h-4 w-28 rounded bg-slate-200/80"></div>
									<div class="h-4 w-12 rounded bg-slate-200/60"></div>
								</div>
								<div class="h-3 w-48 rounded bg-slate-200/70"></div>
							</div>
							<div class="h-6 w-20 rounded-full bg-slate-200/80 shrink-0"></div>
						</div>
					{/each}
				</div>
			{:else if recentApplications.length === 0}
				<div class="p-10 text-center">
					<div class="w-12 h-12 rounded-full bg-transparent ring-1 ring-slate-200 text-slate-500 flex items-center justify-center mx-auto mb-3">
						<i class="fa-solid fa-calendar-day text-lg" aria-hidden="true"></i>
					</div>
					<p class="text-sm font-semibold text-slate-800">No leave applications yet</p>
					<p class="text-xs text-agri-muted mt-1">Click "Apply for Leave" to submit your first request.</p>
				</div>
			{:else}
				<div class="divide-y divide-agri-border/60">
					{#each recentApplications.slice(0, 6) as app (app.id)}
						{@const statusLabel = displayStatusLabel(app)}
						<button
							type="button"
							onclick={() => navigateToApplication(app.id)}
							class="group w-full text-left px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-agri-bg/80 active:bg-slate-100/70 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-blue"
						>
							<div class="min-w-0">
								<div class="flex flex-wrap items-center gap-2">
									<span class="font-semibold text-sm text-agri-ink group-hover:text-brand-green-dark transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]">{app.leaveType}</span>
									<span class="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-agri-border">
										{app.leaveMode}
									</span>
								</div>
								<p class="text-xs text-agri-muted mt-1 tabular-nums">
									{formatDate(app.startDate)}
									{#if app.startDate !== app.endDate}
										→ {formatDate(app.endDate)}
									{/if}
									• <strong class="text-slate-800">{formatDays(app.duration)} day(s)</strong>
								</p>
							</div>
							<div class="w-full sm:w-auto flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
								<span
									class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border shrink-0 {statusLabel === 'Pending HR'
										? 'bg-sky-50 text-brand-blue border-sky-200/80'
										: statusBadgeClass(app.status)}"
								>
									<i class="fa-solid {statusIconClass(statusLabel)} text-[10px]" aria-hidden="true"></i>
									<span>{statusLabel}</span>
								</span>
								<i
									class="fa-solid fa-chevron-right text-[11px] text-slate-400 group-hover:text-brand-green-dark group-hover:translate-x-0.5 transition-[color,transform] duration-150 shrink-0"
									aria-hidden="true"
								></i>
							</div>
						</button>
					{/each}
				</div>
			{/if}
		</section>
		{/if}

		<div class="{isSuperAdmin ? 'grid grid-cols-1 lg:grid-cols-2 gap-6 items-start' : 'space-y-6'}">
			<section aria-labelledby="absence-digest-heading" class="glass-panel rounded-2xl overflow-hidden flex flex-col">
				<header class="px-4 sm:px-6 py-4 bg-white/60 border-b border-agri-border flex items-center justify-between gap-3">
					<div class="flex items-center gap-2.5 min-w-0">
						<span class="text-brand-blue bg-transparent shrink-0" aria-hidden="true">
							<i class="fa-solid fa-users-slash text-sm"></i>
						</span>
						<h2 id="absence-digest-heading" class="text-sm font-bold text-agri-ink truncate">
							Who's Away Today
						</h2>
					</div>
					<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
						{absenceDigest.length}
					</span>
				</header>

				<div class="divide-y divide-agri-border/60 max-h-72 overflow-y-auto">
					{#if absenceDigest.length === 0}
						<div class="p-6 text-center text-xs text-agri-muted">
							Everyone is in today — no approved staff absences.
						</div>
					{:else}
						{#each absenceDigest as away, idx (`${away.email}-${away.startDate}-${idx}`)}
							<article class="px-4 sm:px-5 py-3.5 space-y-1 hover:bg-agri-bg/80 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]">
								<div class="flex flex-wrap items-start justify-between gap-1.5">
									<p class="text-sm font-semibold text-agri-ink min-w-0 leading-snug">
										{away.name}
										<span class="text-xs font-medium text-agri-muted">({away.department})</span>
									</p>
									<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-sky-50 text-brand-blue border border-sky-200/80 shrink-0">
										{away.leaveType}
									</span>
								</div>
								<p class="text-xs text-agri-muted tabular-nums">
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
		<header class="px-4 sm:px-6 py-4 bg-white/60 border-b border-agri-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
			<div class="flex items-start gap-3">
				<span class="mt-0.5 text-brand-green bg-transparent shrink-0" aria-hidden="true">
					<i class="fa-solid fa-calendar-week text-base"></i>
				</span>
				<div>
					<h2 id="long-weekend-planner-heading" class="text-sm font-bold text-agri-ink text-balance">
						Upcoming Public Holidays &amp; Long Weekend Planner
					</h2>
					<p class="text-xs text-agri-muted text-pretty mt-0.5">
						Kenya gazetted holidays are auto-excluded from leave days. Spot 3-day weekends and 1-day bridge opportunities.
					</p>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
				{#if futureHolidays.length > 5}
					<button
						type="button"
						onclick={() => (showAllHolidays = !showAllHolidays)}
						class="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/80 hover:bg-white text-brand-blue border border-brand-blue/25 text-xs font-semibold transition-ui pressable inline-flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						<span>{showAllHolidays ? 'Show Top 5' : `Show All (${futureHolidays.length})`}</span>
					</button>
				{/if}
				{#if isAdmin}
					<button
						type="button"
						onclick={() => setActiveView('admin')}
						class="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-agri-bg/80 text-slate-700 border border-agri-border text-xs font-semibold transition-ui pressable inline-flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						Manage Holidays
					</button>
				{/if}
				<button
					type="button"
					onclick={() => navigateToApplyLeave(null)}
					class="min-h-[44px] px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green active:scale-[0.98] text-white text-xs font-semibold shadow-xs transition-[background-color,transform] duration-150 ease-out inline-flex items-center justify-center gap-2 shrink-0 w-fit cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					<i class="fa-solid fa-calendar-plus" aria-hidden="true"></i>
					<span>Plan Leave Ahead</span>
				</button>
			</div>
		</header>

		<div class="p-4 sm:p-5">
			{#if plannedHolidays.length === 0}
				<p class="text-xs text-agri-muted text-center py-4">
					No upcoming public holidays scheduled.
				</p>
			{:else}
				<div class="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-2 -mx-1 px-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-5 sm:overflow-visible items-stretch sm:items-start">
					{#each plannedHolidays as h, idx (h.id)}
						<article
							class="min-w-[240px] sm:min-w-0 snap-start glass-card rounded-xl p-3 flex flex-col gap-2 card-lift stagger-{Math.min(5, idx + 1)} border {h.bridgeKind !== 'standard'
								? 'border-brand-blue/25'
								: 'border-agri-border'}"
						>
							<div class="flex items-center justify-between gap-1.5">
								<span
									class="px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums {h.daysAway <= 14
										? 'bg-emerald-100 text-status-approved-text border border-emerald-200/80'
										: 'bg-slate-100 text-slate-700 border border-agri-border'}"
								>
									{h.countdown}
								</span>
								<span class="text-[10px] font-medium text-agri-muted tabular-nums">
									{h.weekday}, {formatDate(h.date)}
								</span>
							</div>

							<h3 class="text-xs font-bold text-agri-ink leading-snug line-clamp-2" title={h.name}>
								{h.name}
							</h3>

							<div class="space-y-1.5 pt-1.5 border-t border-agri-border">
								{#if h.bridgeTip}
									<p class="text-[11px] font-medium text-brand-blue py-0.5 flex items-start gap-1.5">
										<i class="fa-solid fa-calendar-check text-brand-blue text-[10px] shrink-0 mt-0.5" aria-hidden="true"></i>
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
											class="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg bg-brand-blue hover:bg-brand-blue-dark active:scale-[0.98] text-white text-[11px] font-semibold transition-[background-color,transform] duration-150 ease-out cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
										>
											{h.bridgeLabel}
										</button>
									{/if}
								{:else}
									<p class="text-[11px] text-status-approved-text flex items-center gap-1.5 font-medium py-0.5">
										<i class="fa-solid fa-circle-check text-brand-green text-[10px]" aria-hidden="true"></i>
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
