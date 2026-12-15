<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { formatDate, formatDays, getInitials, statusBadgeClass, statusIconClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';
	import TeamWallchart from '$lib/components/TeamWallchart.svelte';

	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let endorsingId = $state<string | null>(null);
	let hrComments = $state<Record<string, string>>({});
	let wallchartRefreshKey = $state(0);
	let tier2Queue = $state<LeaveApplication[]>([]);
	let upcomingApproved = $state<LeaveApplication[]>([]);
	let activeStaffCount = $state(0);

	let totalLiabilityDays = $state(0);
	let departmentalSummary = $state<
		{ department: string; staffCount: number; liabilityDays: number; carriedForwardDays: number; estimatedValue: number }[]
	>([]);
	let staffRecords = $state<
		{
			email: string;
			name: string;
			department: string;
			entitlement: number;
			accruedThisYear: number;
			carriedForwardDays: number;
			compensationDays: number;
			daysTaken: number;
			remainingLiabilityDays: number;
		}[]
	>([]);
	const HR_TABS = ['queue', 'wallchart', 'liability'] as const;
	type HRTab = (typeof HR_TABS)[number];
	let activeTab = $state<HRTab>('queue');
	const isHRUser = $derived((appState.bootstrap?.user?.role || '').toLowerCase() === 'hr');

	function handleTabKeydown(e: KeyboardEvent) {
		const idx = HR_TABS.indexOf(activeTab);
		let nextIdx = -1;
		if (e.key === 'ArrowRight') nextIdx = (idx + 1) % HR_TABS.length;
		else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + HR_TABS.length) % HR_TABS.length;
		else if (e.key === 'Home') nextIdx = 0;
		else if (e.key === 'End') nextIdx = HR_TABS.length - 1;
		if (nextIdx === -1) return;
		e.preventDefault();
		const nextTab = HR_TABS[nextIdx];
		activeTab = nextTab;
		const btn = document.getElementById(`hr-tab-${nextTab}`);
		btn?.focus();
	}

	function formatSparseDays(val: number | undefined | null): string {
		const num = Number(val ?? 0);
		return num === 0 ? '—' : formatDays(num);
	}

	const uniqueUpcomingPeople = $derived.by(() => {
		const seen = new Map<string, string>();
		for (const app of upcomingApproved) {
			if (!seen.has(app.email)) seen.set(app.email, app.name || app.email);
		}
		return Array.from(seen.values());
	});

	const coverageSharePct = $derived(
		activeStaffCount > 0 ? Math.min(100, Math.round((uniqueUpcomingPeople.length / activeStaffCount) * 100)) : 0
	);

	const leaveTypeBreakdown = $derived.by(() => {
		const combined = [...upcomingApproved, ...tier2Queue];
		let annual = 0;
		let sick = 0;
		let other = 0;
		for (const app of combined) {
			const t = (app.leaveType || '').toLowerCase();
			if (t.includes('annual')) annual += 1;
			else if (t.includes('sick')) sick += 1;
			else other += 1;
		}
		const total = annual + sick + other;
		return {
			total,
			segments: [
				{ label: 'Annual', count: annual, pct: total ? Math.round((annual / total) * 100) : 0, color: 'var(--color-brand-green)', chip: 'bg-status-approved-bg text-status-approved-text border-brand-green/25' },
				{ label: 'Sick', count: sick, pct: total ? Math.round((sick / total) * 100) : 0, color: 'var(--color-brand-blue)', chip: 'bg-brand-blue-soft text-brand-blue border-brand-blue/25' },
				{ label: 'Other / TOIL', count: other, pct: total ? Math.round((other / total) * 100) : 0, color: 'var(--color-status-pending-text)', chip: 'bg-status-pending-bg text-status-pending-text border-status-pending-text/25' }
			]
		};
	});

	const DONUT_R = 26;
	const DONUT_C = 2 * Math.PI * DONUT_R;

	async function loadHR(syncWallchart = false) {
		loading = true;
		loadError = null;
		try {
			const [dash, liability] = await Promise.all([
				api.getHRDashboard(),
				api.getLiabilityReport()
			]);
			tier2Queue = dash.tier2Queue ?? [];
			upcomingApproved = dash.upcomingApproved ?? [];
			activeStaffCount = dash.activeStaffCount ?? 0;
			totalLiabilityDays = liability.totalLiabilityDays ?? 0;
			departmentalSummary = liability.departmentalSummary ?? [];
			staffRecords = liability.staffRecords ?? [];
			if (syncWallchart) {
				wallchartRefreshKey += 1;
			}
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Failed to load HR dashboard data.';
		} finally {
			loading = false;
		}
	}

	onMount(() => loadHR(false));

	async function refreshBootstrap() {
		try {
			appState.bootstrap = await api.getBootstrap();
		} catch {
			// non-fatal background sync
		}
	}

	async function endorse(appId: string, decision: 'Approved' | 'Declined') {
		if (endorsingId) return;
		const trimmed = (hrComments[appId] || '').trim();
		if (decision === 'Declined' && trimmed.length < 5) {
			notifyError('Please enter a brief reason (at least 5 characters) before declining.');
			return;
		}
		endorsingId = appId;
		try {
			const comment = trimmed || 'HR Tier-2 Review';
			const res = await api.processDecision(appId, decision, comment);
			notifySuccess(res.message || `Application ${decision.toLowerCase()}.`);
			delete hrComments[appId];
			await Promise.all([loadHR(true), refreshBootstrap()]);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to process HR decision.');
		} finally {
			endorsingId = null;
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Executive Header -->
	<section
		aria-labelledby="hr-exec-heading"
		class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
	>
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div class="flex items-start gap-3">
			<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
				<i class="fa-solid fa-chart-line text-lg"></i>
			</span>
			<div>
				<h1 id="hr-exec-heading" class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-agri-ink text-balance">
					HR Executive Dashboard
				</h1>
				<p class="text-sm text-agri-muted text-pretty mt-0.5">
					Tier-2 dual-approval queue, leave wallchart, and unconsumed leave liability pool.
				</p>
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
			<button
				type="button"
				onclick={() => loadHR(true)}
				disabled={loading}
				class="flex-1 sm:flex-initial min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-agri-bg/80 disabled:opacity-50 text-slate-700 border border-agri-border text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
			>
				<i class="fa-solid fa-rotate {loading ? 'fa-spin' : ''}" aria-hidden="true"></i>
				<span>Refresh</span>
			</button>
			<a
				href={api.exportCsvUrl()}
				download="agrileave-applications.csv"
				class="flex-1 sm:flex-initial min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
			>
				<i class="fa-solid fa-file-csv" aria-hidden="true"></i>
				<span>Export CSV</span>
			</a>
		</div>
	</section>

	<!-- Executive KPI Summary & Leave-Types Bento -->
	<section aria-label="HR Key Performance Indicators" class="grid grid-cols-1 xl:grid-cols-12 gap-3 sm:gap-4">
		<div class="xl:col-span-8 grid grid-cols-2 gap-3 sm:gap-4">
			<article class="rounded-2xl p-4 sm:p-5 bg-brand-green-soft border border-brand-green/25 flex flex-col justify-between gap-2.5">
				<div class="flex items-start justify-between gap-2">
					<span class="text-[11px] font-semibold uppercase tracking-wider text-status-approved-text">Upcoming Approved</span>
					{#if uniqueUpcomingPeople.length > 0}
						<div class="flex items-center -space-x-1.5 shrink-0" aria-hidden="true">
							{#each uniqueUpcomingPeople.slice(0, 3) as personName, idx (personName)}
								<span
									class="w-6 h-6 rounded-full text-[10px] font-bold flex items-center justify-center ring-2 ring-brand-green-soft {idx === 0
										? 'bg-brand-green-dark text-white'
										: idx === 1
											? 'bg-brand-blue text-white'
											: 'bg-agri-ink text-white'}"
								>
									{getInitials(personName)}
								</span>
							{/each}
							{#if uniqueUpcomingPeople.length > 3}
								<span class="w-6 h-6 rounded-full bg-agri-surface text-status-approved-text border border-brand-green/25 text-[10px] font-bold flex items-center justify-center ring-2 ring-brand-green-soft tabular-nums">
									+{uniqueUpcomingPeople.length - 3}
								</span>
							{/if}
						</div>
					{/if}
				</div>
				<div class="flex items-baseline justify-between gap-2 flex-wrap">
					<p class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">{upcomingApproved.length}</p>
					<span class="px-2 py-0.5 rounded-full bg-agri-surface border border-brand-green/25 text-[11px] font-semibold text-status-approved-text tabular-nums">
						{coverageSharePct}% of staff
					</span>
				</div>
			</article>

			<article class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2.5">
				<div class="flex items-center justify-between gap-2">
					<span class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">HR Endorsement Queue</span>
					<span class="bg-transparent text-status-pending-text flex items-center justify-center text-sm shrink-0" aria-hidden="true">
						<i class="fa-solid fa-stamp text-current"></i>
					</span>
				</div>
				<p class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">{tier2Queue.length}</p>
			</article>

			<article class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2.5">
				<div class="flex items-center justify-between gap-2">
					<span class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Active Staff</span>
					<span class="bg-transparent text-brand-blue flex items-center justify-center text-sm shrink-0" aria-hidden="true">
						<i class="fa-solid fa-users text-current"></i>
					</span>
				</div>
				<p class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">{activeStaffCount}</p>
			</article>

			<article class="glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2.5">
				<div class="flex items-center justify-between gap-2">
					<span class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Total Liability Pool</span>
					<span class="bg-transparent text-agri-ink flex items-center justify-center text-sm shrink-0" aria-hidden="true">
						<i class="fa-solid fa-scale-balanced text-current"></i>
					</span>
				</div>
				<p class="text-2xl sm:text-3xl font-extrabold text-agri-ink tabular-nums tracking-tight">{formatDays(totalLiabilityDays)} d</p>
			</article>
		</div>

		<!-- Leave Types Breakdown Donut (TeamHub Bento Pattern) -->
		<article class="xl:col-span-4 glass-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-xs font-bold uppercase tracking-wider text-agri-muted">Active &amp; Queued Leave Mix</h2>
				<span class="text-[11px] font-semibold text-agri-muted tabular-nums">{leaveTypeBreakdown.total} total</span>
			</div>
			<div class="flex items-center gap-4">
				<div class="relative w-20 h-20 shrink-0 flex items-center justify-center" role="img" aria-label="Leave types breakdown across {leaveTypeBreakdown.total} active and queued requests">
					<svg class="w-20 h-20" viewBox="0 0 68 68" aria-hidden="true">
						<circle cx="34" cy="34" r={DONUT_R} fill="none" stroke="var(--color-agri-border)" stroke-width="8" />
						{#if leaveTypeBreakdown.total > 0}
							{@const seg0 = (leaveTypeBreakdown.segments[0].count / leaveTypeBreakdown.total) * DONUT_C}
							{@const seg1 = (leaveTypeBreakdown.segments[1].count / leaveTypeBreakdown.total) * DONUT_C}
							{@const seg2 = (leaveTypeBreakdown.segments[2].count / leaveTypeBreakdown.total) * DONUT_C}
							{#if seg0 > 0}
								<circle cx="34" cy="34" r={DONUT_R} fill="none" stroke="var(--color-brand-green)" stroke-width="8" transform="rotate(-90 34 34)" stroke-dasharray="{seg0} {DONUT_C}" stroke-dashoffset="0" />
							{/if}
							{#if seg1 > 0}
								<circle cx="34" cy="34" r={DONUT_R} fill="none" stroke="var(--color-brand-blue)" stroke-width="8" transform="rotate(-90 34 34)" stroke-dasharray="{seg1} {DONUT_C}" stroke-dashoffset={-seg0} />
							{/if}
							{#if seg2 > 0}
								<circle cx="34" cy="34" r={DONUT_R} fill="none" stroke="var(--color-status-pending-text)" stroke-width="8" transform="rotate(-90 34 34)" stroke-dasharray="{seg2} {DONUT_C}" stroke-dashoffset={-(seg0 + seg1)} />
							{/if}
						{/if}
						<text
							x="34"
							y="34"
							text-anchor="middle"
							style="fill: var(--color-agri-ink); font-size: 14px; font-weight: 800; font-variant-numeric: tabular-nums;"
						>{leaveTypeBreakdown.total}</text>
						<text
							x="34"
							y="45"
							text-anchor="middle"
							style="fill: var(--color-agri-muted); font-size: 9px; font-weight: 600;"
						>Active</text>
					</svg>
				</div>
				<ul class="flex-1 space-y-1.5 text-xs">
					{#each leaveTypeBreakdown.segments as seg (seg.label)}
						<li class="flex items-center justify-between gap-2">
							<span class="inline-flex items-center gap-1.5 text-agri-ink font-medium truncate">
								<span class="px-1.5 py-0.5 rounded border text-[10px] font-bold tabular-nums {seg.chip}">{seg.pct}%</span>
								<span class="truncate">{seg.label}</span>
							</span>
							<span class="font-bold text-agri-ink tabular-nums shrink-0">{seg.count}</span>
						</li>
					{/each}
				</ul>
			</div>
		</article>
	</section>

	<!-- Crisp Segmented Tabs -->
	<div
		role="tablist"
		aria-label="HR Dashboard Views"
		tabindex="-1"
		onkeydown={handleTabKeydown}
		class="flex w-full sm:w-auto sm:inline-flex overflow-x-auto flex-nowrap no-scrollbar p-1 rounded-xl glass-pill gap-1"
	>
		<button
			id="hr-tab-queue"
			type="button"
			role="tab"
			aria-selected={activeTab === 'queue'}
			aria-controls="hr-panel-queue"
			tabindex={activeTab === 'queue' ? 0 : -1}
			onclick={() => (activeTab = 'queue')}
			class="shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {activeTab === 'queue'
				? 'bg-brand-blue-soft text-brand-blue shadow-xs border border-brand-blue/25'
				: 'text-agri-muted hover:text-agri-ink hover:bg-agri-bg border border-transparent'}"
		>
			HR Endorsement Queue ({tier2Queue.length})
		</button>
		<button
			id="hr-tab-wallchart"
			type="button"
			role="tab"
			aria-selected={activeTab === 'wallchart'}
			aria-controls="hr-panel-wallchart"
			tabindex={activeTab === 'wallchart' ? 0 : -1}
			onclick={() => (activeTab = 'wallchart')}
			class="shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {activeTab === 'wallchart'
				? 'bg-brand-blue-soft text-brand-blue shadow-xs border border-brand-blue/25'
				: 'text-agri-muted hover:text-agri-ink hover:bg-agri-bg border border-transparent'}"
		>
			Leave Wallchart &amp; Dept Breakdown
		</button>
		<button
			id="hr-tab-liability"
			type="button"
			role="tab"
			aria-selected={activeTab === 'liability'}
			aria-controls="hr-panel-liability"
			tabindex={activeTab === 'liability' ? 0 : -1}
			onclick={() => (activeTab = 'liability')}
			class="shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {activeTab === 'liability'
				? 'bg-brand-blue-soft text-brand-blue shadow-xs border border-brand-blue/25'
				: 'text-agri-muted hover:text-agri-ink hover:bg-agri-bg border border-transparent'}"
		>
			Financial Liability Pool
		</button>
	</div>

	{#if loading}
		<div class="glass-panel rounded-2xl p-4 sm:p-6 divide-y divide-agri-border/75 animate-pulse" role="status" aria-live="polite">
			<span class="sr-only">Loading HR insights...</span>
			{#each Array(4) as _, i (i)}
				<div class="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div class="space-y-2 flex-1">
						<div class="h-4 w-44 rounded bg-slate-200/80"></div>
						<div class="h-3 w-64 max-w-full rounded bg-slate-100"></div>
						<div class="h-3 w-40 rounded bg-slate-100"></div>
					</div>
					<div class="flex items-center gap-2 shrink-0">
						<div class="h-10 w-28 rounded-xl bg-slate-200/70"></div>
						<div class="h-10 w-20 rounded-xl bg-slate-100"></div>
					</div>
				</div>
			{/each}
		</div>
	{:else if loadError}
		<div role="alert" class="glass-panel rounded-2xl border-rose-200/90 p-10 text-center text-sm text-agri-muted space-y-3">
			<div class="bg-transparent text-rose-700 flex items-center justify-center mx-auto" aria-hidden="true">
				<i class="fa-solid fa-circle-exclamation text-2xl"></i>
			</div>
			<p class="font-semibold text-rose-900">Unable to load HR insights</p>
			<p class="text-xs text-rose-800">{loadError}</p>
			<button
				type="button"
				onclick={() => loadHR(true)}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
			>
				Retry
			</button>
		</div>
	{:else if activeTab === 'queue'}
		<div
			id="hr-panel-queue"
			role="tabpanel"
			aria-labelledby="hr-tab-queue"
			class="glass-panel rounded-2xl overflow-hidden"
		>
			{#if tier2Queue.length === 0}
				<div class="p-12 text-center text-sm text-agri-muted">
					<p class="font-semibold text-slate-800">Queue is clear</p>
					<p class="text-xs text-agri-muted mt-0.5 text-pretty">No applications awaiting HR Tier-2 endorsement.</p>
				</div>
			{:else}
				<div class="divide-y divide-agri-border/75">
					{#each tier2Queue as app (app.id)}
						{@const isOwnApplication =
							Boolean(appState.bootstrap?.user?.email) &&
							app.email.toLowerCase() === (appState.bootstrap?.user?.email || '').toLowerCase()}
						<article class="p-4 sm:p-5 space-y-3.5 hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
							<div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
								<div class="space-y-1.5 min-w-0">
									<div class="flex flex-wrap items-center gap-2">
										<span class="font-bold text-agri-ink">{app.name}</span>
										<span class="text-xs font-medium text-agri-muted">• {app.department}</span>
										<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(app.status)}">
											<i class="fa-solid {statusIconClass(app.status)} text-[9px]" aria-hidden="true"></i>
											<span>{app.status}</span>
										</span>
										{#if isOwnApplication}
											<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300/80 inline-flex items-center gap-1">
												<i class="fa-solid fa-user-shield text-amber-700 text-[10px]" aria-hidden="true"></i>
												<span>Requires peer HR/Admin review</span>
											</span>
										{/if}
									</div>
									<p class="text-sm text-slate-700 tabular-nums">
										<strong class="text-agri-ink">{app.leaveType}</strong>: {formatDate(app.startDate)} → {formatDate(app.endDate)}
										<span class="text-agri-muted font-medium">({formatDays(app.duration)} d)</span>
									</p>
									<p class="text-xs text-agri-muted text-pretty">{app.reason}</p>
									{#if app.handoverName}
										<div class="flex flex-wrap items-center gap-2 text-xs text-slate-700 pt-0.5">
											<span class="inline-flex items-center gap-1.5 font-medium text-slate-800">
												<i class="fa-solid fa-handshake text-brand-blue bg-transparent text-[11px]" aria-hidden="true"></i>
												<span>Handover: <strong class="font-semibold text-agri-ink">{app.handoverName}</strong></span>
											</span>
											{#if app.handoverStatus}
												<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold border {statusBadgeClass(app.handoverStatus)}">
													{app.handoverStatus}
												</span>
											{/if}
										</div>
									{/if}
									{#if app.attachmentUrl}
										<div class="pt-0.5">
											<a
												href={app.attachmentUrl}
												target="_blank"
												rel="noopener noreferrer"
												class="min-h-[44px] px-3 py-1.5 rounded-xl bg-agri-bg hover:bg-slate-100 border border-agri-border text-emerald-800 hover:text-emerald-900 text-xs font-semibold inline-flex items-center gap-2 transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
											>
												<i class="fa-solid fa-paperclip bg-transparent text-emerald-700 shrink-0" aria-hidden="true"></i>
												<span>View Supporting Document</span>
												<i class="fa-solid fa-arrow-up-right-from-square text-[10px] bg-transparent text-agri-muted shrink-0" aria-hidden="true"></i>
											</a>
										</div>
									{/if}
								</div>
								<div class="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto shrink-0">
									{#if isHRUser}
										<button
											type="button"
											disabled={endorsingId === app.id || isOwnApplication}
											title={isOwnApplication ? 'Requires peer HR review' : undefined}
											onclick={() => endorse(app.id, 'Approved')}
											class="flex-1 sm:flex-initial justify-center min-h-[44px] px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue inline-flex items-center gap-1.5"
										>
											<i class="fa-solid {endorsingId === app.id ? 'fa-circle-notch fa-spin' : 'fa-check'}" aria-hidden="true"></i>
											<span>{endorsingId === app.id ? 'Processing...' : 'Endorse & Approve'}</span>
										</button>
										<button
											type="button"
											disabled={endorsingId === app.id || isOwnApplication}
											title={isOwnApplication ? 'Requires peer HR review' : undefined}
											onclick={() => endorse(app.id, 'Declined')}
											class="flex-1 sm:flex-initial justify-center min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 inline-flex items-center gap-1.5"
										>
											<i class="fa-solid fa-xmark" aria-hidden="true"></i>
											<span>Decline</span>
										</button>
									{:else}
										<span class="px-3 py-1.5 rounded-xl bg-agri-bg border border-agri-border text-agri-muted text-xs font-semibold inline-flex items-center gap-1.5">
											<i class="fa-solid fa-lock text-[10px]" aria-hidden="true"></i>
											<span>HR Sign-Off Only (View Only)</span>
										</span>
									{/if}
								</div>
							</div>

							{#if isHRUser}
								<div class="space-y-2">
									<label for={`hr-comment-${app.id}`} class="sr-only">Optional HR Tier-2 review comment for {app.name}</label>
									<input
										id={`hr-comment-${app.id}`}
										type="text"
										bind:value={hrComments[app.id]}
										placeholder="Optional HR review comment..."
										class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-xs text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
									/>
									<div class="flex flex-wrap gap-1.5" aria-label="HR quick comment chips">
										{#each ['Endorsed by HR', 'Approved — policy verified', 'Declined — please contact HR'] as chip (chip)}
											<button
												type="button"
												onclick={() => (hrComments[app.id] = chip)}
												class="quick-chip"
											>
												{chip}
											</button>
										{/each}
									</div>
								</div>
							{/if}
						</article>
					{/each}
				</div>
			{/if}
		</div>
	{:else if activeTab === 'wallchart'}
		<div
			id="hr-panel-wallchart"
			role="tabpanel"
			aria-labelledby="hr-tab-wallchart"
			class="space-y-6"
		>
			<TeamWallchart scope="hr" refreshKey={wallchartRefreshKey} />

			<section aria-labelledby="dept-liability-heading" class="glass-panel rounded-2xl overflow-hidden">
				<div class="px-4 sm:px-6 py-4 border-b border-agri-border flex items-center justify-between gap-2">
					<h2 id="dept-liability-heading" class="text-sm font-bold text-agri-ink text-balance">Department Liability</h2>
					<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
						{departmentalSummary.length} {departmentalSummary.length === 1 ? 'dept' : 'depts'}
					</span>
				</div>
				<div class="px-4 sm:px-6 py-2">
					{#if departmentalSummary.length === 0}
						<p class="text-xs text-agri-muted py-8 text-center">No departmental liability records available.</p>
					{:else}
						<dl class="divide-y divide-agri-border/75">
							{#each departmentalSummary as d (d.department)}
								<div class="flex items-center justify-between text-xs py-2.5 gap-3">
									<dt class="font-semibold text-slate-800 truncate">{d.department}</dt>
									<dd class="text-agri-muted tabular-nums shrink-0 text-right">
										{d.staffCount} staff <span class="text-slate-300 mx-1" aria-hidden="true">•</span>
										<strong class="text-agri-ink">{formatDays(d.liabilityDays)} days</strong>
									</dd>
								</div>
							{/each}
						</dl>
					{/if}
				</div>
			</section>
		</div>
	{:else}
		<div
			id="hr-panel-liability"
			role="tabpanel"
			aria-labelledby="hr-tab-liability"
			class="glass-panel rounded-2xl overflow-hidden"
		>
			<!-- Mobile Card List -->
			<div class="md:hidden divide-y divide-agri-border/75">
				{#if staffRecords.length === 0}
					<div class="px-4 py-10 text-center text-xs text-agri-muted">
						No staff liability records available.
					</div>
				{:else}
					{#each staffRecords as row (row.email)}
						<article class="p-4 space-y-2.5">
							<div class="flex items-start justify-between gap-3">
								<div class="min-w-0">
									<p class="font-bold text-sm text-agri-ink truncate">{row.name}</p>
									<p class="text-xs text-agri-muted truncate mt-0.5">{row.department}</p>
								</div>
								<span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-xs font-bold text-emerald-900 tabular-nums shrink-0">
									{formatDays(row.remainingLiabilityDays)} days
								</span>
							</div>
							<dl class="divide-y divide-agri-border/75 border-t border-agri-border text-xs">
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Accrued YTD (days)</dt>
									<dd class="font-semibold text-agri-ink tabular-nums">{formatDays(row.accruedThisYear)}</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">BFW (days)</dt>
									<dd class="font-semibold text-agri-ink tabular-nums">{formatSparseDays(row.carriedForwardDays)}</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">TOIL (days)</dt>
									<dd class="font-semibold text-brand-blue tabular-nums">{formatSparseDays(row.compensationDays)}</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Taken (days)</dt>
									<dd class="font-semibold text-agri-ink tabular-nums">{formatSparseDays(row.daysTaken)}</dd>
								</div>
							</dl>
						</article>
					{/each}
				{/if}
			</div>

			<!-- Desktop Table -->
			<div class="hidden md:block overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="bg-agri-bg/90 border-b border-agri-border text-[11px] font-semibold uppercase tracking-wider text-agri-muted">
							<th scope="col" class="px-5 py-3.5">Staff</th>
							<th scope="col" class="px-5 py-3.5">Department</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">Accrued YTD (days)</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">BFW (days)</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">TOIL (days)</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">Taken (days)</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">Net Liability (days)</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-agri-border/75">
						{#if staffRecords.length === 0}
							<tr>
								<td colspan="7" class="px-5 py-10 text-center text-xs text-agri-muted">
									No staff liability records available.
								</td>
							</tr>
						{:else}
							{#each staffRecords as row (row.email)}
							<tr class="hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
								<td class="px-5 py-3.5 font-semibold text-agri-ink whitespace-nowrap">{row.name}</td>
								<td class="px-5 py-3.5 text-agri-muted whitespace-nowrap">{row.department}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.accruedThisYear)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatSparseDays(row.carriedForwardDays)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatSparseDays(row.compensationDays)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatSparseDays(row.daysTaken)}</td>
								<td class="px-5 py-3.5 text-right font-bold text-agri-ink tabular-nums whitespace-nowrap">{formatDays(row.remainingLiabilityDays)}</td>
							</tr>
						{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</div>
	{/if}
</div>
