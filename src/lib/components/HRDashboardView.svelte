<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type LeaveApplication } from '$lib/api';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let loading = $state(true);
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

	async function loadHR() {
		loading = true;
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
		} catch {
			// handled by apiFetch
		} finally {
			loading = false;
		}
	}

	onMount(loadHR);

	async function endorse(appId: string, decision: 'Approved' | 'Declined') {
		try {
			const res = await api.processDecision(appId, decision, 'HR Tier-2 Review');
			notifySuccess(res.message || `Application ${decision.toLowerCase()}.`);
			await loadHR();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to process HR decision.');
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Executive Header -->
	<div class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
		<div>
			<h1 class="text-xl font-bold tracking-tight text-slate-900 text-balance">HR Executive Dashboard</h1>
			<p class="text-sm text-slate-500 text-pretty mt-0.5">
				Tier-2 dual-approval queue, leave wallchart, and unconsumed leave liability pool.
			</p>
		</div>

		<a
			href={api.exportCsvUrl()}
			download="agrileave-applications.csv"
			class="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 w-fit transition-[background-color,transform] duration-150 ease-out active:scale-[0.98]"
		>
			<i class="fa-solid fa-file-csv"></i>
			<span>Export CSV</span>
		</a>
	</div>

	<!-- Executive KPI Summary -->
	<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
		<div class="bg-white shade-card-amber rounded-2xl border border-slate-200/80 p-5 shadow-xs">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">HR Endorsement Queue</span>
				<span class="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/70 text-amber-600 flex items-center justify-center text-xs">
					<i class="fa-solid fa-stamp"></i>
				</span>
			</div>
			<p class="text-3xl font-extrabold text-amber-600 mt-2.5 tabular-nums">{tier2Queue.length}</p>
		</div>

		<div class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-5 shadow-xs">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Upcoming Approved</span>
				<span class="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center text-xs">
					<i class="fa-solid fa-calendar-check"></i>
				</span>
			</div>
			<p class="text-3xl font-extrabold text-emerald-600 mt-2.5 tabular-nums">{upcomingApproved.length}</p>
		</div>

		<div class="bg-white shade-card-blue rounded-2xl border border-slate-200/80 p-5 shadow-xs">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Active Staff</span>
				<span class="w-8 h-8 rounded-lg bg-sky-50 border border-sky-200/70 text-sky-700 flex items-center justify-center text-xs">
					<i class="fa-solid fa-users"></i>
				</span>
			</div>
			<p class="text-3xl font-extrabold text-sky-700 mt-2.5 tabular-nums">{activeStaffCount}</p>
		</div>

		<div class="bg-white shade-card-slate rounded-2xl border border-slate-200/80 p-5 shadow-xs">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Total Liability Pool</span>
				<span class="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/80 text-slate-700 flex items-center justify-center text-xs">
					<i class="fa-solid fa-scale-balanced"></i>
				</span>
			</div>
			<p class="text-3xl font-extrabold text-slate-900 mt-2.5 tabular-nums">{formatDays(totalLiabilityDays)} d</p>
		</div>
	</div>

	<!-- Crisp Segmented Tabs -->
	<div class="inline-flex flex-wrap p-1 rounded-xl bg-slate-100/90 border border-slate-200/80 gap-1">
		<button
			type="button"
			onclick={() => (activeTab = 'queue')}
			class="px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out tabular-nums {activeTab === 'queue'
				? 'bg-white text-slate-900 shadow-xs border border-slate-200/70'
				: 'text-slate-600 hover:text-slate-900 border border-transparent'}"
		>
			HR Endorsement Queue ({tier2Queue.length})
		</button>
		<button
			type="button"
			onclick={() => (activeTab = 'wallchart')}
			class="px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out {activeTab === 'wallchart'
				? 'bg-white text-slate-900 shadow-xs border border-slate-200/70'
				: 'text-slate-600 hover:text-slate-900 border border-transparent'}"
		>
			Leave Wallchart & Dept Breakdown
		</button>
		<button
			type="button"
			onclick={() => (activeTab = 'liability')}
			class="px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out {activeTab === 'liability'
				? 'bg-white text-slate-900 shadow-xs border border-slate-200/70'
				: 'text-slate-600 hover:text-slate-900 border border-transparent'}"
		>
			Financial Liability Pool
		</button>
	</div>

	{#if loading}
		<div class="bg-white rounded-2xl border border-slate-200/80 p-12 text-center text-sm text-slate-500 shadow-xs">
			<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading HR insights...
		</div>
	{:else if activeTab === 'queue'}
		<div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
			{#if tier2Queue.length === 0}
				<div class="p-12 text-center text-sm text-slate-500">
					<p class="font-semibold text-slate-700">Queue is clear</p>
					<p class="text-xs text-slate-500 mt-0.5 text-pretty">No applications awaiting HR Tier-2 endorsement.</p>
				</div>
			{:else}
				<div class="divide-y divide-slate-200/60">
					{#each tier2Queue as app (app.id)}
						<div class="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
							<div class="space-y-1">
								<div class="flex flex-wrap items-center gap-2">
									<span class="font-bold text-slate-900">{app.name}</span>
									<span class="text-xs font-medium text-slate-500">• {app.department}</span>
									<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(app.status)}">
										{app.status}
									</span>
								</div>
								<p class="text-sm text-slate-700 tabular-nums">
									<strong class="text-slate-900">{app.leaveType}</strong>: {formatDate(app.startDate)} → {formatDate(app.endDate)}
									<span class="text-slate-500 font-medium">({formatDays(app.duration)} d)</span>
								</p>
								<p class="text-xs text-slate-500 text-pretty">{app.reason}</p>
							</div>
							<div class="flex items-center gap-2 shrink-0">
								<button
									type="button"
									onclick={() => endorse(app.id, 'Approved')}
									class="min-h-[36px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98]"
								>
									<i class="fa-solid fa-check mr-1.5"></i>Endorse & Approve
								</button>
								<button
									type="button"
									onclick={() => endorse(app.id, 'Declined')}
									class="min-h-[36px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98]"
								>
									<i class="fa-solid fa-xmark mr-1.5"></i>Decline
								</button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{:else if activeTab === 'wallchart'}
		<div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
			<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
				<div class="shade-card-emerald px-6 py-4 border-b border-slate-200/70 flex items-center justify-between">
					<h2 class="text-sm font-bold text-slate-900 text-balance">Upcoming Approved Leave Wallchart</h2>
					<span class="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-[11px] font-bold text-emerald-700 tabular-nums">
						{upcomingApproved.length}
					</span>
				</div>
				<div class="p-6">
					{#if upcomingApproved.length === 0}
						<p class="text-xs text-slate-500 py-8 text-center">No upcoming approved leaves.</p>
					{:else}
						<div class="space-y-2.5">
							{#each upcomingApproved as item (item.id)}
								<div class="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/40 hover:bg-slate-50/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition-[background-color] duration-150 ease-out">
									<div>
										<p class="font-bold text-slate-900">{item.name} <span class="font-medium text-slate-500">({item.department})</span></p>
										<p class="text-slate-500 mt-0.5 tabular-nums">{item.leaveType} • {formatDays(item.duration)} day(s)</p>
									</div>
									<span class="px-3 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200/80 font-semibold tabular-nums w-fit">
										{formatDate(item.startDate)} → {formatDate(item.endDate)}
									</span>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			</div>

			<div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
				<div class="shade-card-slate px-6 py-4 border-b border-slate-200/70">
					<h2 class="text-sm font-bold text-slate-900 text-balance">Department Liability</h2>
				</div>
				<div class="p-6 space-y-1">
					{#each departmentalSummary as d}
						<div class="flex items-center justify-between text-xs py-2.5 border-b border-slate-200/60 last:border-0">
							<span class="font-semibold text-slate-800">{d.department}</span>
							<span class="text-slate-600 tabular-nums">
								{d.staffCount} staff <span class="text-slate-300 mx-1">•</span>
								<strong class="text-slate-900">{formatDays(d.liabilityDays)}d</strong>
							</span>
						</div>
					{/each}
				</div>
			</div>
		</div>
	{:else}
		<div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
			<div class="overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
							<th class="px-5 py-3.5">Staff</th>
							<th class="px-5 py-3.5">Department</th>
							<th class="px-5 py-3.5 text-right">Accrued YTD</th>
							<th class="px-5 py-3.5 text-right">BFW</th>
							<th class="px-5 py-3.5 text-right">TOIL</th>
							<th class="px-5 py-3.5 text-right">Taken</th>
							<th class="px-5 py-3.5 text-right">Net Liability</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-200/60">
						{#each staffRecords as row (row.email)}
							<tr class="hover:bg-slate-50/70 transition-[background-color] duration-150 ease-out">
								<td class="px-5 py-3.5 font-semibold text-slate-900">{row.name}</td>
								<td class="px-5 py-3.5 text-slate-600">{row.department}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.accruedThisYear)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.carriedForwardDays)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.compensationDays)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">{formatDays(row.daysTaken)}</td>
								<td class="px-5 py-3.5 text-right font-bold text-slate-900 tabular-nums">{formatDays(row.remainingLiabilityDays)} d</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	{/if}
</div>
