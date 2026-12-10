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
	<div class="bg-white shade-card-slate rounded-2xl border border-slate-200/80 p-6 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
		<div>
			<div class="text-xs font-semibold uppercase tracking-wider text-emerald-700">Leave History</div>
			<h1 class="text-xl font-bold text-slate-900 mt-0.5 [text-wrap:balance]">My Leave Applications</h1>
			<p class="text-sm text-slate-500 mt-0.5 [text-wrap:pretty]">
				Track status, inspect deduction breakdowns, amend dates, or cancel requests.
			</p>
		</div>

		<div class="flex flex-col sm:flex-row sm:items-center gap-3">
			<div class="relative">
				<i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
				<input
					type="text"
					bind:value={searchQuery}
					placeholder="Search ID, type, reason, dates..."
					aria-label="Search applications"
					class="pl-8 pr-3 py-2 rounded-xl border border-slate-200/80 text-xs bg-white w-full sm:w-56 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
				/>
			</div>
			<div class="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200/60">
				{#each ['All', 'Pending', 'Approved', 'Declined', 'Cancelled'] as tab}
					<button
						type="button"
						onclick={() => (statusFilter = tab)}
						class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 ease-out cursor-pointer {statusFilter === tab
							? 'bg-white text-emerald-700 shadow-2xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						{tab}
					</button>
				{/each}
			</div>
		</div>
	</div>

	<div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
		{#if loading}
			<div class="p-10 text-center text-sm text-slate-500">
				<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading your applications...
			</div>
		{:else if filtered.length === 0}
			<div class="p-10 text-center text-sm text-slate-500 [text-wrap:pretty]">No applications found for this filter.</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full text-left border-collapse">
					<thead>
						<tr class="bg-slate-50/80 border-b border-slate-200/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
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
							{@const statusLabel = displayStatusLabel(app)}
							<tr class="hover:bg-slate-50/70 transition-colors duration-150">
								<td class="px-5 py-4">
									<div class="font-semibold text-slate-900">{app.leaveType}</div>
									<div class="text-xs text-slate-400 tabular-nums font-mono">{app.id}</div>
								</td>
								<td class="px-5 py-4 text-slate-700 whitespace-nowrap tabular-nums">
									{formatDate(app.startDate)}
									{#if app.startDate !== app.endDate}
										→ {formatDate(app.endDate)}
									{/if}
								</td>
								<td class="px-5 py-4 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
									{formatDays(app.duration)} d
									{#if app.leaveMode === 'Hourly' && app.hours}
										<span class="text-xs font-normal text-slate-500">({app.hours}h)</span>
									{/if}
								</td>
								<td class="px-5 py-4 whitespace-nowrap">
									<span
										class="px-2.5 py-1 rounded-full text-xs font-semibold border {statusLabel === 'Pending HR'
											? 'bg-sky-50 text-[#0b5f9e] border-sky-200/80'
											: statusBadgeClass(app.status)}"
									>
										{statusLabel}
									</span>
								</td>
								<td class="px-5 py-4 text-xs text-slate-600">
									{#if app.handoverName || app.handoverEmail}
										<div class="font-medium text-slate-700">{app.handoverName || app.handoverEmail}</div>
										<div class="text-[11px] text-slate-400">{app.handoverStatus || 'Pending'}</div>
									{:else}
										<span class="text-slate-400">—</span>
									{/if}
								</td>
								<td class="px-5 py-4 text-right whitespace-nowrap space-x-1.5">
									<button
										type="button"
										onclick={() => (selectedApp = app)}
										class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.97] text-slate-700 text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer"
									>
										Details
									</button>
									{#if canModify(app)}
										<button
											type="button"
											onclick={() => openAmend(app)}
											class="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 active:scale-[0.97] text-[#0b5f9e] border border-sky-200/70 text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer"
										>
											Amend
										</button>
										<button
											type="button"
											onclick={() => {
												cancelApp = app;
												cancelReason = '';
											}}
											class="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 active:scale-[0.97] text-rose-700 border border-rose-200/70 text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer"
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
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-fade-in">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200/80 max-w-lg w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 bg-[#0d1914] text-white flex items-center justify-between">
				<div>
					<h3 class="text-base font-bold [text-wrap:balance]">{selectedApp.leaveType}</h3>
					<p class="text-xs text-emerald-200/70 tabular-nums font-mono">{selectedApp.id}</p>
				</div>
				<button
					type="button"
					onclick={() => (selectedApp = null)}
					class="w-9 h-9 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors duration-150 cursor-pointer"
					aria-label="Close"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>
			<div class="p-6 space-y-4 text-sm">
				<div class="grid grid-cols-2 gap-3 text-xs">
					<div class="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70">
						<span class="text-slate-500 block mb-0.5">Dates</span>
						<strong class="text-slate-900 tabular-nums">
							{formatDate(selectedApp.startDate)} – {formatDate(selectedApp.endDate)}
						</strong>
					</div>
					<div class="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70">
						<span class="text-slate-500 block mb-0.5">Duration &amp; Status</span>
						<strong class="text-slate-900 tabular-nums">{formatDays(selectedApp.duration)} day(s) • {displayStatusLabel(selectedApp)}</strong>
					</div>
				</div>

				<div>
					<span class="text-xs font-semibold text-slate-500 uppercase tracking-wider">Reason</span>
					<p class="text-slate-800 mt-1.5 bg-slate-50/80 p-3.5 rounded-xl border border-slate-200/70 [text-wrap:pretty]">{selectedApp.reason}</p>
				</div>

				<div>
					<span class="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1.5">Deduction Breakdown</span>
					<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
						<div class="p-2.5 rounded-lg border border-slate-200/80 bg-white">
							<span class="text-slate-400 block">TOIL</span>
							<strong class="tabular-nums text-slate-900">{formatDays(selectedApp.deductions.compensation)}d</strong>
						</div>
						<div class="p-2.5 rounded-lg border border-slate-200/80 bg-white">
							<span class="text-slate-400 block">BFW</span>
							<strong class="tabular-nums text-slate-900">{formatDays(selectedApp.deductions.broughtForward)}d</strong>
						</div>
						<div class="p-2.5 rounded-lg border border-slate-200/80 bg-white">
							<span class="text-slate-400 block">Annual</span>
							<strong class="tabular-nums text-slate-900">{formatDays(selectedApp.deductions.annual)}d</strong>
						</div>
						<div class="p-2.5 rounded-lg border border-slate-200/80 bg-white">
							<span class="text-slate-400 block">Sick</span>
							<strong class="tabular-nums text-slate-900">{formatDays(selectedApp.deductions.sick)}d</strong>
						</div>
					</div>
				</div>

				{#if selectedApp.comment}
					<div>
						<span class="text-xs font-semibold text-slate-500 uppercase tracking-wider">Reviewer Comment</span>
						<p class="text-slate-800 mt-1.5 text-xs bg-sky-50/80 p-3.5 rounded-xl border border-sky-200/70 [text-wrap:pretty]">
							{selectedApp.comment}
						</p>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

{#if amendApp}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-fade-in">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200/80 max-w-md w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 shade-card-blue border-b border-slate-200/70 flex items-center justify-between">
				<h3 class="text-base font-bold text-slate-900 [text-wrap:balance]">Amend Leave Dates</h3>
				<button
					type="button"
					onclick={() => (amendApp = null)}
					class="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors duration-150 cursor-pointer"
					aria-label="Close"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>
			<form onsubmit={submitAmend} class="p-6 space-y-4">
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="amend-start" class="block text-xs font-semibold text-slate-600 mb-1">New Start Date</label>
						<input id="amend-start" type="date" bind:value={amendStart} required class="w-full px-3 py-2 rounded-xl border border-slate-200/80 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-[#0b5f9e]" />
					</div>
					<div>
						<label for="amend-end" class="block text-xs font-semibold text-slate-600 mb-1">New End Date</label>
						<input id="amend-end" type="date" bind:value={amendEnd} min={amendStart} required class="w-full px-3 py-2 rounded-xl border border-slate-200/80 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-[#0b5f9e]" />
					</div>
				</div>
				<div>
					<label for="amend-reason" class="block text-xs font-semibold text-slate-600 mb-1">Reason for Amendment</label>
					<textarea id="amend-reason" rows="2" bind:value={amendReason} required class="w-full px-3 py-2 rounded-xl border border-slate-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-[#0b5f9e]"></textarea>
				</div>
				<div class="flex justify-end gap-2 pt-1">
					<button
						type="button"
						onclick={() => (amendApp = null)}
						class="px-4 py-2 rounded-xl border border-slate-200/80 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-[0.98] transition-[background-color,transform] duration-150 cursor-pointer"
					>
						Close
					</button>
					<button
						type="submit"
						disabled={amending}
						class="px-4 py-2 rounded-xl bg-[#0b5f9e] hover:bg-[#094e82] active:scale-[0.98] disabled:opacity-50 text-white text-xs font-semibold transition-[background-color,transform,opacity] duration-150 cursor-pointer"
					>
						{amending ? 'Saving...' : 'Save Amendment'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if cancelApp}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-fade-in">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200/80 max-w-md w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 shade-card-rose border-b border-slate-200/70 flex items-center justify-between">
				<h3 class="text-base font-bold text-rose-700 [text-wrap:balance]">Cancel Leave Application</h3>
				<button
					type="button"
					onclick={() => (cancelApp = null)}
					class="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-rose-100/60 flex items-center justify-center transition-colors duration-150 cursor-pointer"
					aria-label="Close"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>
			<form onsubmit={submitCancel} class="p-6 space-y-4">
				<p class="text-xs text-slate-600 tabular-nums [text-wrap:pretty]">
					Are you sure you want to cancel <strong>{cancelApp.leaveType}</strong> ({formatDate(cancelApp.startDate)} – {formatDate(cancelApp.endDate)})? Any deducted leave days will be restored.
				</p>
				<div>
					<label for="cancel-reason" class="block text-xs font-semibold text-slate-600 mb-1">Cancellation Reason</label>
					<textarea id="cancel-reason" rows="2" bind:value={cancelReason} required placeholder="Reason for cancelling..." class="w-full px-3 py-2 rounded-xl border border-slate-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-600"></textarea>
				</div>
				<div class="flex justify-end gap-2 pt-1">
					<button
						type="button"
						onclick={() => (cancelApp = null)}
						class="px-4 py-2 rounded-xl border border-slate-200/80 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-[0.98] transition-[background-color,transform] duration-150 cursor-pointer"
					>
						Keep Application
					</button>
					<button
						type="submit"
						disabled={cancelling}
						class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-[0.98] disabled:opacity-50 text-white text-xs font-semibold transition-[background-color,transform,opacity] duration-150 cursor-pointer"
					>
						{cancelling ? 'Cancelling...' : 'Confirm Cancel'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
