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
	<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
		<div>
			<h1 class="text-xl font-bold text-slate-900">HR Executive Dashboard</h1>
			<p class="text-sm text-slate-500">Tier-2 dual-approval queue, leave wallchart, and unconsumed leave liability pool.</p>
		</div>

		<a
			href={api.exportCsvUrl()}
			download="agrileave-applications.csv"
			class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-2 w-fit"
		>
			<i class="fa-solid fa-file-csv"></i>
			<span>Export CSV</span>
		</a>
	</div>

	<div class="grid grid-cols-1 sm:grid-cols-4 gap-4">
		<div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
			<span class="text-xs font-semibold uppercase text-slate-500">HR Endorsement Queue</span>
			<p class="text-3xl font-extrabold text-amber-600 mt-2 tabular-nums">{tier2Queue.length}</p>
		</div>
		<div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
			<span class="text-xs font-semibold uppercase text-slate-500">Upcoming Approved</span>
			<p class="text-3xl font-extrabold text-emerald-600 mt-2 tabular-nums">{upcomingApproved.length}</p>
		</div>
		<div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
			<span class="text-xs font-semibold uppercase text-slate-500">Active Staff</span>
			<p class="text-3xl font-extrabold text-indigo-600 mt-2 tabular-nums">{activeStaffCount}</p>
		</div>
		<div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
			<span class="text-xs font-semibold uppercase text-slate-500">Total Liability Pool</span>
			<p class="text-3xl font-extrabold text-slate-900 mt-2 tabular-nums">{formatDays(totalLiabilityDays)} d</p>
		</div>
	</div>

	<div class="flex gap-2 border-b border-slate-200 pb-2">
		<button
			type="button"
			onclick={() => (activeTab = 'queue')}
			class="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer {activeTab === 'queue'
				? 'bg-emerald-600 text-white'
				: 'bg-white text-slate-600 border border-slate-200'}"
		>
			HR Endorsement Queue ({tier2Queue.length})
		</button>
		<button
			type="button"
			onclick={() => (activeTab = 'wallchart')}
			class="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer {activeTab === 'wallchart'
				? 'bg-emerald-600 text-white'
				: 'bg-white text-slate-600 border border-slate-200'}"
		>
			Leave Wallchart & Dept Breakdown
		</button>
		<button
			type="button"
			onclick={() => (activeTab = 'liability')}
			class="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer {activeTab === 'liability'
				? 'bg-emerald-600 text-white'
				: 'bg-white text-slate-600 border border-slate-200'}"
		>
			Financial Liability Pool
		</button>
	</div>

	{#if loading}
		<div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
			<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading HR insights...
		</div>
	{:else if activeTab === 'queue'}
		<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
			{#if tier2Queue.length === 0}
				<div class="p-10 text-center text-sm text-slate-500">No applications awaiting HR Tier-2 endorsement.</div>
			{:else}
				<div class="divide-y divide-slate-100">
					{#each tier2Queue as app (app.id)}
						<div class="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
							<div>
								<div class="flex items-center gap-2">
									<span class="font-bold text-slate-900">{app.name}</span>
									<span class="text-xs text-slate-500">• {app.department}</span>
									<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(app.status)}">
										{app.status}
									</span>
								</div>
								<p class="text-sm text-slate-700 mt-1">
									<strong>{app.leaveType}</strong>: {formatDate(app.startDate)} → {formatDate(app.endDate)} ({formatDays(app.duration)} d)
								</p>
								<p class="text-xs text-slate-500 mt-0.5">{app.reason}</p>
							</div>
							<div class="flex gap-2 shrink-0">
								<button
									type="button"
									onclick={() => endorse(app.id, 'Approved')}
									class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
								>
									Endorse & Approve
								</button>
								<button
									type="button"
									onclick={() => endorse(app.id, 'Declined')}
									class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
								>
									Decline
								</button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{:else if activeTab === 'wallchart'}
		<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
			<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
				<h2 class="text-sm font-bold text-slate-900">Upcoming Approved Leave Wallchart</h2>
				{#if upcomingApproved.length === 0}
					<p class="text-xs text-slate-500 py-6 text-center">No upcoming approved leaves.</p>
				{:else}
					<div class="space-y-2.5">
						{#each upcomingApproved as item (item.id)}
							<div class="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs">
								<div>
									<p class="font-bold text-slate-900">{item.name} ({item.department})</p>
									<p class="text-slate-500">{item.leaveType} • {formatDays(item.duration)} day(s)</p>
								</div>
								<span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
									{formatDate(item.startDate)} → {formatDate(item.endDate)}
								</span>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-3">
				<h2 class="text-sm font-bold text-slate-900">Department Liability</h2>
				{#each departmentalSummary as d}
					<div class="flex items-center justify-between text-xs py-2 border-b border-slate-100 last:border-0">
						<span class="font-semibold text-slate-700">{d.department}</span>
						<span class="text-slate-600">{d.staffCount} staff • <strong>{formatDays(d.liabilityDays)}d</strong></span>
					</div>
				{/each}
			</div>
		</div>
	{:else}
		<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
			<div class="overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
							<th class="px-5 py-3">Staff</th>
							<th class="px-5 py-3">Department</th>
							<th class="px-5 py-3 text-right">Accrued YTD</th>
							<th class="px-5 py-3 text-right">BFW</th>
							<th class="px-5 py-3 text-right">TOIL</th>
							<th class="px-5 py-3 text-right">Taken</th>
							<th class="px-5 py-3 text-right">Net Liability</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100">
						{#each staffRecords as row (row.email)}
							<tr class="hover:bg-slate-50">
								<td class="px-5 py-3 font-semibold text-slate-900">{row.name}</td>
								<td class="px-5 py-3 text-slate-600">{row.department}</td>
								<td class="px-5 py-3 text-right tabular-nums">{formatDays(row.accruedThisYear)}</td>
								<td class="px-5 py-3 text-right tabular-nums">{formatDays(row.carriedForwardDays)}</td>
								<td class="px-5 py-3 text-right tabular-nums">{formatDays(row.compensationDays)}</td>
								<td class="px-5 py-3 text-right tabular-nums">{formatDays(row.daysTaken)}</td>
								<td class="px-5 py-3 text-right font-bold text-slate-900 tabular-nums">{formatDays(row.remainingLiabilityDays)} d</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	{/if}
</div>
