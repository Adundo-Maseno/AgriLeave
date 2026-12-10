<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type LeaveApplication } from '$lib/api';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let applications = $state<LeaveApplication[]>([]);
	let loading = $state(true);
	let statusFilter = $state('All');
	let searchQuery = $state('');

	let selectedApp = $state<LeaveApplication | null>(null);
	let amendApp = $state<LeaveApplication | null>(null);
	let amendStart = $state('');
	let amendEnd = $state('');
	let amendReason = $state('');
	let amending = $state(false);

	let cancelApp = $state<LeaveApplication | null>(null);
	let cancelReason = $state('');
	let cancelling = $state(false);

	function isPendingApp(a: LeaveApplication): boolean {
		const s = (a.status || '').toLowerCase();
		const stage = (a.approvalStage || '').toLowerCase();
		return (
			s === 'pending' ||
			s === 'pending hr' ||
			s === 'pending supervisor' ||
			stage === 'pending_single' ||
			stage === 'pending_supervisor' ||
			stage === 'pending_hr'
		);
	}

	function displayStatusLabel(app: LeaveApplication): string {
		const stage = (app.approvalStage || '').toLowerCase();
		const s = (app.status || '').toLowerCase();
		if (stage === 'pending_hr' || s === 'pending hr') return 'Pending HR';
		if (stage === 'pending_supervisor' && s === 'pending') return 'Pending Supervisor';
		return app.status;
	}

	const filtered = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return applications.filter((a) => {
			if (statusFilter === 'Pending') {
				if (!isPendingApp(a)) return false;
			} else if (statusFilter !== 'All') {
				if ((a.status || '').toLowerCase() !== statusFilter.toLowerCase()) return false;
			}
			if (q) {
				const haystack = [a.id, a.leaveType, a.reason, a.startDate, a.endDate]
					.filter(Boolean)
					.join(' ')
					.toLowerCase();
				if (!haystack.includes(q)) return false;
			}
			return true;
		});
	});

	async function loadApplications() {
		loading = true;
		try {
			applications = await api.getApplications({ scope: 'mine' });
		} catch {
			// handled by apiFetch
		} finally {
			loading = false;
		}
	}

	onMount(loadApplications);

	function openAmend(app: LeaveApplication) {
		amendApp = app;
		amendStart = app.startDate.slice(0, 10);
		amendEnd = app.endDate.slice(0, 10);
		amendReason = '';
	}

	async function submitAmend(e: SubmitEvent) {
		e.preventDefault();
		if (!amendApp) return;
		amending = true;
		try {
			const res = await api.amendApplication(amendApp.id, amendStart, amendEnd, amendReason.trim());
			notifySuccess(res.message || 'Leave dates amended.');
			amendApp = null;
			await loadApplications();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to amend dates.');
		} finally {
			amending = false;
		}
	}

	async function submitCancel(e: SubmitEvent) {
		e.preventDefault();
		if (!cancelApp) return;
		cancelling = true;
		try {
			const res = await api.cancelApplication(cancelApp.id, cancelReason.trim());
			notifySuccess(res.message || 'Leave application cancelled.');
			cancelApp = null;
			cancelReason = '';
			await loadApplications();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to cancel application.');
		} finally {
			cancelling = false;
		}
	}

	function canModify(app: LeaveApplication): boolean {
		const s = (app.status || '').toLowerCase();
		return isPendingApp(app) || s === 'approved';
	}
</script>

<div class="space-y-6 animate-fade-in">
	<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
		<div>
			<h1 class="text-xl font-bold text-slate-900">My Leave Applications</h1>
			<p class="text-sm text-slate-500">Track status, inspect deduction breakdowns, amend dates, or cancel requests.</p>
		</div>

		<div class="flex flex-col sm:flex-row sm:items-center gap-3">
			<div class="relative">
				<i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
				<input
					type="text"
					bind:value={searchQuery}
					placeholder="Search ID, type, reason, dates..."
					aria-label="Search applications"
					class="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white w-full sm:w-56 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
				/>
			</div>
			<div class="flex flex-wrap gap-1.5">
				{#each ['All', 'Pending', 'Approved', 'Declined', 'Cancelled'] as tab}
					<button
						type="button"
						onclick={() => (statusFilter = tab)}
						class="px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer {statusFilter === tab
							? 'bg-emerald-600 text-white'
							: 'bg-slate-100 text-slate-600 hover:bg-slate-200'}"
					>
						{tab}
					</button>
				{/each}
			</div>
		</div>
	</div>

	<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
		{#if loading}
			<div class="p-10 text-center text-sm text-slate-500">
				<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading your applications...
			</div>
		{:else if filtered.length === 0}
			<div class="p-10 text-center text-sm text-slate-500">No applications found for this filter.</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full text-left border-collapse">
					<thead>
						<tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
							<th class="px-5 py-3.5">Leave Type</th>
							<th class="px-5 py-3.5">Dates</th>
							<th class="px-5 py-3.5">Duration</th>
							<th class="px-5 py-3.5">Status</th>
							<th class="px-5 py-3.5">Handover</th>
							<th class="px-5 py-3.5 text-right">Actions</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100 text-sm">
						{#each filtered as app (app.id)}
							<tr class="hover:bg-slate-50/70 transition">
								<td class="px-5 py-4">
									<div class="font-semibold text-slate-900">{app.leaveType}</div>
									<div class="text-xs text-slate-400">{app.id}</div>
								</td>
								<td class="px-5 py-4 text-slate-700 whitespace-nowrap">
									{formatDate(app.startDate)}
									{#if app.startDate !== app.endDate}
										→ {formatDate(app.endDate)}
									{/if}
								</td>
								<td class="px-5 py-4 font-semibold text-slate-900 tabular-nums">
									{formatDays(app.duration)} d
									{#if app.leaveMode === 'Hourly' && app.hours}
										<span class="text-xs font-normal text-slate-500">({app.hours}h)</span>
									{/if}
								</td>
								<td class="px-5 py-4">
									<span
										class="px-2.5 py-1 rounded-full text-xs font-semibold border {displayStatusLabel(app) === 'Pending HR'
											? 'bg-indigo-50 text-indigo-700 border-indigo-200'
											: statusBadgeClass(app.status)}"
									>
										{displayStatusLabel(app)}
									</span>
								</td>
								<td class="px-5 py-4 text-xs text-slate-600">
									{#if app.handoverName || app.handoverEmail}
										<div>{app.handoverName || app.handoverEmail}</div>
										<div class="text-[11px] text-slate-400">{app.handoverStatus || 'Pending'}</div>
									{:else}
										<span class="text-slate-400">—</span>
									{/if}
								</td>
								<td class="px-5 py-4 text-right whitespace-nowrap space-x-1.5">
									<button
										type="button"
										onclick={() => (selectedApp = app)}
										class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
									>
										Details
									</button>
									{#if canModify(app)}
										<button
											type="button"
											onclick={() => openAmend(app)}
											class="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold cursor-pointer"
										>
											Amend
										</button>
										<button
											type="button"
											onclick={() => {
												cancelApp = app;
												cancelReason = '';
											}}
											class="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold cursor-pointer"
										>
											Cancel
										</button>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>
</div>

{#if selectedApp}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
				<div>
					<h3 class="text-base font-bold">{selectedApp.leaveType}</h3>
					<p class="text-xs text-slate-400">{selectedApp.id}</p>
				</div>
				<button
					type="button"
					onclick={() => (selectedApp = null)}
					class="text-slate-400 hover:text-white cursor-pointer"
					aria-label="Close"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>
			<div class="p-6 space-y-4 text-sm">
				<div class="grid grid-cols-2 gap-3 text-xs">
					<div class="p-3 rounded-xl bg-slate-50">
						<span class="text-slate-500 block">Dates</span>
						<strong class="text-slate-900">
							{formatDate(selectedApp.startDate)} – {formatDate(selectedApp.endDate)}
						</strong>
					</div>
					<div class="p-3 rounded-xl bg-slate-50">
						<span class="text-slate-500 block">Duration & Status</span>
						<strong class="text-slate-900">{formatDays(selectedApp.duration)} day(s) • {selectedApp.status}</strong>
					</div>
				</div>

				<div>
					<span class="text-xs font-semibold text-slate-500 uppercase">Reason</span>
					<p class="text-slate-800 mt-1 bg-slate-50 p-3 rounded-xl border border-slate-100">{selectedApp.reason}</p>
				</div>

				<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
					<div class="p-2.5 rounded-lg border border-slate-200">
						<span class="text-slate-400 block">TOIL</span>
						<strong>{formatDays(selectedApp.deductions.compensation)}d</strong>
					</div>
					<div class="p-2.5 rounded-lg border border-slate-200">
						<span class="text-slate-400 block">BFW</span>
						<strong>{formatDays(selectedApp.deductions.broughtForward)}d</strong>
					</div>
					<div class="p-2.5 rounded-lg border border-slate-200">
						<span class="text-slate-400 block">Annual</span>
						<strong>{formatDays(selectedApp.deductions.annual)}d</strong>
					</div>
					<div class="p-2.5 rounded-lg border border-slate-200">
						<span class="text-slate-400 block">Sick</span>
						<strong>{formatDays(selectedApp.deductions.sick)}d</strong>
					</div>
				</div>

				{#if selectedApp.comment}
					<div>
						<span class="text-xs font-semibold text-slate-500 uppercase">Reviewer Comment</span>
						<p class="text-slate-800 mt-1 text-xs bg-indigo-50 p-3 rounded-xl border border-indigo-100">
							{selectedApp.comment}
						</p>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

{#if amendApp}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
				<h3 class="text-base font-bold text-slate-900">Amend Leave Dates</h3>
				<button type="button" onclick={() => (amendApp = null)} class="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>
			<form onsubmit={submitAmend} class="p-6 space-y-4">
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="amend-start" class="block text-xs font-semibold text-slate-600 mb-1">New Start Date</label>
						<input id="amend-start" type="date" bind:value={amendStart} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
					</div>
					<div>
						<label for="amend-end" class="block text-xs font-semibold text-slate-600 mb-1">New End Date</label>
						<input id="amend-end" type="date" bind:value={amendEnd} min={amendStart} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
					</div>
				</div>
				<div>
					<label for="amend-reason" class="block text-xs font-semibold text-slate-600 mb-1">Reason for Amendment</label>
					<textarea id="amend-reason" rows="2" bind:value={amendReason} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
				</div>
				<div class="flex justify-end gap-2">
					<button type="button" onclick={() => (amendApp = null)} class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer">
						Close
					</button>
					<button type="submit" disabled={amending} class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer">
						{amending ? 'Saving...' : 'Save Amendment'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if cancelApp}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
				<h3 class="text-base font-bold text-rose-700">Cancel Leave Application</h3>
				<button type="button" onclick={() => (cancelApp = null)} class="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>
			<form onsubmit={submitCancel} class="p-6 space-y-4">
				<p class="text-xs text-slate-600">
					Are you sure you want to cancel <strong>{cancelApp.leaveType}</strong> ({formatDate(cancelApp.startDate)} – {formatDate(cancelApp.endDate)})? Any deducted leave days will be restored.
				</p>
				<div>
					<label for="cancel-reason" class="block text-xs font-semibold text-slate-600 mb-1">Cancellation Reason</label>
					<textarea id="cancel-reason" rows="2" bind:value={cancelReason} required placeholder="Reason for cancelling..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
				</div>
				<div class="flex justify-end gap-2">
					<button type="button" onclick={() => (cancelApp = null)} class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer">
						Keep Application
					</button>
					<button type="submit" disabled={cancelling} class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer">
						{cancelling ? 'Cancelling...' : 'Confirm Cancel'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
