<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';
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
	let activeTab = $state<'queue' | 'wallchart' | 'liability'>('queue');

	const DAY_MS = 86_400_000;

	function parseUtcDayMs(dateStr: string): number {
		const iso = (dateStr || '').slice(0, 10);
		const ms = Date.parse(`${iso}T00:00:00Z`);
		return Number.isNaN(ms) ? 0 : ms;
	}

	const wallchartData = $derived.by(() => {
		if (upcomingApproved.length === 0) {
			return {
				windowStart: '',
				midDate: '',
				windowEnd: '',
				groups: [] as {
					department: string;
					maxConcurrent: number;
					items: {
						app: LeaveApplication;
						leftPct: number;
						widthPct: number;
					}[];
				}[]
			};
		}

		let minMs = Infinity;
		let maxMs = -Infinity;
		const parsed = upcomingApproved.map((app) => {
			const s = parseUtcDayMs(app.startDate);
			const e = Math.max(parseUtcDayMs(app.endDate), s);
			if (s > 0 && s < minMs) minMs = s;
			if (e > 0 && e > maxMs) maxMs = e;
			return { app, s, e };
		});

		if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) {
			minMs = Date.now();
			maxMs = minMs;
		}

		const spanMs = Math.max(maxMs - minMs + DAY_MS, DAY_MS);
		const windowStart = new Date(minMs).toISOString().slice(0, 10);
		const windowEnd = new Date(maxMs).toISOString().slice(0, 10);
		const midDate =
			maxMs - minMs >= 2 * DAY_MS
				? new Date(Math.round((minMs + maxMs) / 2)).toISOString().slice(0, 10)
				: '';

		const byDept = new Map<string, { app: LeaveApplication; s: number; e: number }[]>();
		for (const entry of parsed) {
			const dept = entry.app.department || 'Unassigned';
			const list = byDept.get(dept);
			if (list) list.push(entry);
			else byDept.set(dept, [entry]);
		}

		const groups = Array.from(byDept.entries())
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([department, entries]) => {
				entries.sort((a, b) => a.s - b.s || a.e - b.e);

				const events: { t: number; delta: number }[] = [];
				for (const entry of entries) {
					events.push({ t: entry.s, delta: 1 });
					events.push({ t: entry.e + DAY_MS, delta: -1 });
				}
				events.sort((a, b) => a.t - b.t || a.delta - b.delta);

				let active = 0;
				let maxConcurrent = 0;
				for (const ev of events) {
					active += ev.delta;
					if (active > maxConcurrent) maxConcurrent = active;
				}

				const items = entries.map(({ app, s, e }) => {
					const leftPct = ((s - minMs) / spanMs) * 100;
					const rawWidthPct = ((e - s + DAY_MS) / spanMs) * 100;
					const widthPct = Math.max(Math.min(rawWidthPct, 100 - leftPct), 4);
					return { app, leftPct, widthPct };
				});

				return { department, maxConcurrent, items };
			});

		return { windowStart, midDate, windowEnd, groups };
	});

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
		endorsingId = appId;
		try {
			const comment = hrComments[appId]?.trim() || 'HR Tier-2 Review';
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
		class="relative overflow-hidden glass-panel shade-card-emerald rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
	>
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div class="flex items-start gap-3">
			<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
				<i class="fa-solid fa-chart-line text-lg"></i>
			</span>
			<div>
				<h1 id="hr-exec-heading" class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0b1f1c] text-balance">
					HR Executive Dashboard
				</h1>
				<p class="text-sm text-slate-600 text-pretty mt-0.5">
					Tier-2 dual-approval queue, leave wallchart, and unconsumed leave liability pool.
				</p>
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
			<button
				type="button"
				onclick={() => loadHR(true)}
				disabled={loading}
				class="flex-1 sm:flex-initial min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 border border-slate-200/80 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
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

	<!-- Executive KPI Summary -->
	<section aria-label="HR Key Performance Indicators" class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
		<article class="glass-card shade-card-amber rounded-2xl p-4 sm:p-5 card-lift stagger-1">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">HR Endorsement Queue</span>
				<span class="bg-transparent text-amber-700 flex items-center justify-center text-sm shrink-0" aria-hidden="true">
					<i class="fa-solid fa-stamp"></i>
				</span>
			</div>
			<p class="text-2xl sm:text-3xl font-extrabold text-[#0b1f1c] mt-2.5 tabular-nums tracking-tight">{tier2Queue.length}</p>
		</article>

		<article class="glass-card shade-card-emerald rounded-2xl p-4 sm:p-5 card-lift stagger-2">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Upcoming Approved</span>
				<span class="bg-transparent text-emerald-700 flex items-center justify-center text-sm shrink-0" aria-hidden="true">
					<i class="fa-solid fa-calendar-check"></i>
				</span>
			</div>
			<p class="text-2xl sm:text-3xl font-extrabold text-[#0b1f1c] mt-2.5 tabular-nums tracking-tight">{upcomingApproved.length}</p>
		</article>

		<article class="glass-card shade-card-blue rounded-2xl p-4 sm:p-5 card-lift stagger-3">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Active Staff</span>
				<span class="bg-transparent text-[#1073af] flex items-center justify-center text-sm shrink-0" aria-hidden="true">
					<i class="fa-solid fa-users"></i>
				</span>
			</div>
			<p class="text-2xl sm:text-3xl font-extrabold text-[#0b1f1c] mt-2.5 tabular-nums tracking-tight">{activeStaffCount}</p>
		</article>

		<article class="glass-card shade-card-slate rounded-2xl p-4 sm:p-5 card-lift stagger-4">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Total Liability Pool</span>
				<span class="bg-transparent text-slate-700 flex items-center justify-center text-sm shrink-0" aria-hidden="true">
					<i class="fa-solid fa-scale-balanced"></i>
				</span>
			</div>
			<p class="text-2xl sm:text-3xl font-extrabold text-[#0b1f1c] mt-2.5 tabular-nums tracking-tight">{formatDays(totalLiabilityDays)} d</p>
		</article>
	</section>

	<!-- Crisp Segmented Tabs -->
	<div
		role="tablist"
		aria-label="HR Dashboard Views"
		class="flex w-full sm:w-auto sm:inline-flex overflow-x-auto flex-nowrap no-scrollbar p-1 rounded-xl glass-pill gap-1"
	>
		<button
			type="button"
			role="tab"
			aria-selected={activeTab === 'queue'}
			onclick={() => (activeTab = 'queue')}
			class="shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 {activeTab === 'queue'
				? 'bg-white text-slate-900 shadow-xs border border-slate-200/70'
				: 'text-slate-600 hover:text-slate-900 border border-transparent'}"
		>
			HR Endorsement Queue ({tier2Queue.length})
		</button>
		<button
			type="button"
			role="tab"
			aria-selected={activeTab === 'wallchart'}
			onclick={() => (activeTab = 'wallchart')}
			class="shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 {activeTab === 'wallchart'
				? 'bg-white text-slate-900 shadow-xs border border-slate-200/70'
				: 'text-slate-600 hover:text-slate-900 border border-transparent'}"
		>
			Leave Wallchart &amp; Dept Breakdown
		</button>
		<button
			type="button"
			role="tab"
			aria-selected={activeTab === 'liability'}
			onclick={() => (activeTab = 'liability')}
			class="shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 {activeTab === 'liability'
				? 'bg-white text-slate-900 shadow-xs border border-slate-200/70'
				: 'text-slate-600 hover:text-slate-900 border border-transparent'}"
		>
			Financial Liability Pool
		</button>
	</div>

	{#if loading}
		<div class="glass-panel rounded-2xl p-12 text-center text-sm text-slate-600" role="status" aria-live="polite">
			<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-700" aria-hidden="true"></i>Loading HR insights...
		</div>
	{:else if loadError}
		<div role="alert" class="glass-panel rounded-2xl border-rose-200/90 p-10 text-center text-sm text-slate-600 space-y-3">
			<div class="bg-transparent text-rose-700 flex items-center justify-center mx-auto" aria-hidden="true">
				<i class="fa-solid fa-circle-exclamation text-2xl"></i>
			</div>
			<p class="font-semibold text-rose-900">Unable to load HR insights</p>
			<p class="text-xs text-rose-800">{loadError}</p>
			<button
				type="button"
				onclick={() => loadHR(true)}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
			>
				Retry
			</button>
		</div>
	{:else if activeTab === 'queue'}
		<section aria-label="HR Endorsement Queue" class="glass-panel rounded-2xl overflow-hidden">
			{#if tier2Queue.length === 0}
				<div class="p-12 text-center text-sm text-slate-600">
					<p class="font-semibold text-slate-800">Queue is clear</p>
					<p class="text-xs text-slate-600 mt-0.5 text-pretty">No applications awaiting HR Tier-2 endorsement.</p>
				</div>
			{:else}
				<div class="divide-y divide-slate-200/60">
					{#each tier2Queue as app (app.id)}
						{@const isOwnApplication =
							Boolean(appState.bootstrap?.user?.email) &&
							app.email.toLowerCase() === (appState.bootstrap?.user?.email || '').toLowerCase()}
						<article class="p-4 sm:p-5 space-y-3.5 hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
							<div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
								<div class="space-y-1.5 min-w-0">
									<div class="flex flex-wrap items-center gap-2">
										<span class="font-bold text-slate-900">{app.name}</span>
										<span class="text-xs font-medium text-slate-600">• {app.department}</span>
										<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(app.status)}">
											{app.status}
										</span>
										{#if isOwnApplication}
											<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300/80 inline-flex items-center gap-1">
												<i class="fa-solid fa-user-shield text-amber-700 text-[10px]" aria-hidden="true"></i>
												<span>Requires peer HR/Admin review</span>
											</span>
										{/if}
									</div>
									<p class="text-sm text-slate-700 tabular-nums">
										<strong class="text-slate-900">{app.leaveType}</strong>: {formatDate(app.startDate)} → {formatDate(app.endDate)}
										<span class="text-slate-600 font-medium">({formatDays(app.duration)} d)</span>
									</p>
									<p class="text-xs text-slate-600 text-pretty">{app.reason}</p>
									{#if app.handoverName}
										<div class="flex flex-wrap items-center gap-2 text-xs text-slate-700 pt-0.5">
											<span class="inline-flex items-center gap-1.5 font-medium text-slate-800">
												<i class="fa-solid fa-handshake text-[#1073af] bg-transparent text-[11px]" aria-hidden="true"></i>
												<span>Handover: <strong class="font-semibold text-slate-900">{app.handoverName}</strong></span>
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
												class="min-h-[44px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-emerald-800 hover:text-emerald-900 text-xs font-semibold inline-flex items-center gap-2 transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
											>
												<i class="fa-solid fa-paperclip bg-transparent text-emerald-700 shrink-0" aria-hidden="true"></i>
												<span>View Supporting Document</span>
												<i class="fa-solid fa-arrow-up-right-from-square text-[10px] bg-transparent text-slate-500 shrink-0" aria-hidden="true"></i>
											</a>
										</div>
									{/if}
								</div>
								<div class="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto shrink-0">
									<button
										type="button"
										disabled={endorsingId === app.id || isOwnApplication}
										title={isOwnApplication ? 'Requires peer HR/Admin review' : undefined}
										onclick={() => endorse(app.id, 'Approved')}
										class="flex-1 sm:flex-initial justify-center min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 inline-flex items-center gap-1.5"
									>
										<i class="fa-solid {endorsingId === app.id ? 'fa-circle-notch fa-spin' : 'fa-check'}" aria-hidden="true"></i>
										<span>{endorsingId === app.id ? 'Processing...' : 'Endorse & Approve'}</span>
									</button>
									<button
										type="button"
										disabled={endorsingId === app.id || isOwnApplication}
										title={isOwnApplication ? 'Requires peer HR/Admin review' : undefined}
										onclick={() => endorse(app.id, 'Declined')}
										class="flex-1 sm:flex-initial justify-center min-h-[44px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 inline-flex items-center gap-1.5"
									>
										<i class="fa-solid fa-xmark" aria-hidden="true"></i>
										<span>Decline</span>
									</button>
								</div>
							</div>

							<div class="space-y-2">
								<label for={`hr-comment-${app.id}`} class="sr-only">Optional HR Tier-2 review comment for {app.name}</label>
								<input
									id={`hr-comment-${app.id}`}
									type="text"
									bind:value={hrComments[app.id]}
									placeholder="Optional HR review comment..."
									class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200/90 text-base sm:text-xs text-slate-900 placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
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
						</article>
					{/each}
				</div>
			{/if}
		</section>
	{:else if activeTab === 'wallchart'}
		<div class="space-y-6">
			<TeamWallchart scope="hr" refreshKey={wallchartRefreshKey} />

			<div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
			<section aria-labelledby="wallchart-heading" class="lg:col-span-2 glass-panel rounded-2xl overflow-hidden">
				<div class="shade-card-emerald px-4 sm:px-6 py-4 border-b border-slate-200/70 flex items-center justify-between gap-2">
					<h2 id="wallchart-heading" class="text-sm font-bold text-slate-900 text-balance">
						Upcoming Approved Leave Wallchart
					</h2>
					<span class="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-[11px] font-bold text-emerald-800 tabular-nums shrink-0">
						{upcomingApproved.length}
					</span>
				</div>
				<div class="p-4 sm:p-6">
					{#if upcomingApproved.length === 0}
						<p class="text-xs text-slate-600 py-8 text-center">No upcoming approved leaves.</p>
					{:else}
						<div class="space-y-6">
							<!-- Visual Team Leave Wallchart (Grouped by Department + Timeline Pill View) -->
							<div class="space-y-4">
								<div class="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
									<span class="tabular-nums">Department Timeline ({wallchartData.groups.length} {wallchartData.groups.length === 1 ? 'dept' : 'depts'})</span>
									<span class="tabular-nums text-slate-700">
										{formatDate(wallchartData.windowStart)}
										{#if wallchartData.midDate}
											<span class="text-slate-300 mx-1.5" aria-hidden="true">•</span>
											{formatDate(wallchartData.midDate)}
										{/if}
										{#if wallchartData.windowEnd !== wallchartData.windowStart}
											<span class="text-slate-300 mx-1.5" aria-hidden="true">•</span>
											{formatDate(wallchartData.windowEnd)}
										{/if}
									</span>
								</div>

								{#each wallchartData.groups as group (group.department)}
									<div class="rounded-xl border border-slate-200/80 bg-slate-50/40 overflow-hidden">
										<div class="px-4 py-2.5 bg-slate-100/70 border-b border-slate-200/70 flex flex-wrap items-center justify-between gap-2">
											<div class="flex items-center gap-2">
												<span class="text-xs font-bold text-slate-900">{group.department}</span>
												<span class="px-2 py-0.5 rounded-full bg-white border border-slate-200/80 text-[11px] font-semibold text-slate-700 tabular-nums">
													{group.items.length} {group.items.length === 1 ? 'leave' : 'leaves'}
												</span>
											</div>
											{#if group.maxConcurrent > 1}
												<span class="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300/80 text-amber-900 text-[11px] font-semibold tabular-nums inline-flex items-center gap-1.5">
													<i class="fa-solid fa-triangle-exclamation text-amber-700 bg-transparent text-[10px]" aria-hidden="true"></i>
													<span>Up to {group.maxConcurrent} concurrent</span>
												</span>
											{:else}
												<span class="text-[11px] font-medium text-emerald-800">No overlap</span>
											{/if}
										</div>

										<div class="divide-y divide-slate-200/60">
											{#each group.items as entry (entry.app.id)}
												<div class="px-4 py-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 md:gap-4 items-center text-xs">
													<div class="md:col-span-5 min-w-0">
														<div class="font-semibold text-slate-900 truncate">{entry.app.name}</div>
														<div class="text-[11px] text-slate-600 tabular-nums">
															{entry.app.leaveType} • {formatDays(entry.app.duration)} d
														</div>
													</div>
													<div class="md:col-span-7 space-y-1">
														<div
															class="relative h-6 rounded-lg bg-slate-200/60 border border-slate-200/80 overflow-hidden"
															aria-label="{entry.app.name}: {formatDate(entry.app.startDate)} to {formatDate(entry.app.endDate)}"
														>
															<div
																class="absolute top-0.5 bottom-0.5 rounded-md bg-emerald-700 text-white text-[10px] font-semibold px-2 flex items-center justify-center truncate tabular-nums shadow-2xs"
																style="left: {entry.leftPct}%; width: {entry.widthPct}%;"
																title="{entry.app.name}: {formatDate(entry.app.startDate)} → {formatDate(entry.app.endDate)} ({formatDays(entry.app.duration)} d)"
															>
																<span class="truncate">{formatDays(entry.app.duration)}d</span>
															</div>
														</div>
														<div class="flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
															<span>{formatDate(entry.app.startDate)} → {formatDate(entry.app.endDate)}</span>
														</div>
													</div>
												</div>
											{/each}
										</div>
									</div>
								{/each}
							</div>

							<!-- Compact Chronological List -->
							<div class="pt-2 border-t border-slate-200/70">
								<h3 class="text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-2.5">
									Chronological Schedule
								</h3>
								<div class="space-y-2">
									{#each upcomingApproved as item (item.id)}
										<article class="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/40 hover:bg-slate-50/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition-[background-color] duration-150 ease-out">
											<div class="min-w-0">
												<p class="font-bold text-slate-900">
													{item.name} <span class="font-medium text-slate-600">({item.department})</span>
												</p>
												<p class="text-slate-600 mt-0.5 tabular-nums">{item.leaveType} • {formatDays(item.duration)} day(s)</p>
											</div>
											<span class="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200/80 font-semibold tabular-nums w-fit shrink-0">
												{formatDate(item.startDate)} → {formatDate(item.endDate)}
											</span>
										</article>
									{/each}
								</div>
							</div>
						</div>
					{/if}
				</div>
			</section>

			<section aria-labelledby="dept-liability-heading" class="glass-panel rounded-2xl overflow-hidden">
				<div class="shade-card-slate px-4 sm:px-6 py-4 border-b border-slate-200/70">
					<h2 id="dept-liability-heading" class="text-sm font-bold text-slate-900 text-balance">Department Liability</h2>
				</div>
				<div class="p-4 sm:p-6 space-y-1">
					{#if departmentalSummary.length === 0}
						<p class="text-xs text-slate-600 py-8 text-center">No departmental liability records available.</p>
					{:else}
						{#each departmentalSummary as d}
							<div class="flex items-center justify-between text-xs py-2.5 border-b border-slate-200/60 last:border-0 gap-3">
								<span class="font-semibold text-slate-800 truncate">{d.department}</span>
								<span class="text-slate-600 tabular-nums shrink-0 text-right">
									{d.staffCount} staff <span class="text-slate-300 mx-1" aria-hidden="true">•</span>
									<strong class="text-slate-900">{formatDays(d.liabilityDays)} d</strong>
								</span>
							</div>
						{/each}
					{/if}
				</div>
			</section>
			</div>
		</div>
	{:else}
		<section aria-label="Financial Liability Pool" class="glass-panel rounded-2xl overflow-hidden">
			<!-- Mobile Card List -->
			<div class="md:hidden divide-y divide-slate-200/60">
				{#if staffRecords.length === 0}
					<div class="px-4 py-10 text-center text-xs text-slate-600">
						No staff liability records available.
					</div>
				{:else}
					{#each staffRecords as row (row.email)}
						<article class="p-4 space-y-3">
							<div class="flex items-start justify-between gap-3">
								<div class="min-w-0">
									<p class="font-bold text-sm text-slate-900 truncate">{row.name}</p>
									<p class="text-xs text-slate-600 truncate mt-0.5">{row.department}</p>
								</div>
								<span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-xs font-bold text-emerald-900 tabular-nums shrink-0">
									{formatDays(row.remainingLiabilityDays)} d
								</span>
							</div>
							<div class="grid grid-cols-2 gap-2 text-xs">
								<div class="p-2.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
									<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Accrued YTD</span>
									<span class="block mt-0.5 font-semibold text-slate-900 tabular-nums">{formatDays(row.accruedThisYear)} d</span>
								</div>
								<div class="p-2.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
									<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">BFW</span>
									<span class="block mt-0.5 font-semibold text-slate-900 tabular-nums">{formatDays(row.carriedForwardDays)} d</span>
								</div>
								<div class="p-2.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
									<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">TOIL</span>
									<span class="block mt-0.5 font-semibold text-[#1073af] tabular-nums">{formatDays(row.compensationDays)} d</span>
								</div>
								<div class="p-2.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
									<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Taken</span>
									<span class="block mt-0.5 font-semibold text-slate-900 tabular-nums">{formatDays(row.daysTaken)} d</span>
								</div>
							</div>
						</article>
					{/each}
				{/if}
			</div>

			<!-- Desktop Table -->
			<div class="hidden md:block overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
							<th scope="col" class="px-5 py-3.5">Staff</th>
							<th scope="col" class="px-5 py-3.5">Department</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">Accrued YTD</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">BFW</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">TOIL</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">Taken</th>
							<th scope="col" class="px-5 py-3.5 text-right tabular-nums">Net Liability</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-200/60">
						{#if staffRecords.length === 0}
							<tr>
								<td colspan="7" class="px-5 py-10 text-center text-xs text-slate-600">
									No staff liability records available.
								</td>
							</tr>
						{:else}
							{#each staffRecords as row (row.email)}
							<tr class="hover:bg-slate-50/70 transition-[background-color] duration-150 ease-out">
								<td class="px-5 py-3.5 font-semibold text-slate-900 whitespace-nowrap">{row.name}</td>
								<td class="px-5 py-3.5 text-slate-600 whitespace-nowrap">{row.department}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.accruedThisYear)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.carriedForwardDays)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.compensationDays)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.daysTaken)}</td>
								<td class="px-5 py-3.5 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatDays(row.remainingLiabilityDays)} d</td>
							</tr>
						{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</section>
	{/if}
</div>
