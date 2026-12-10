<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let pending = $state<LeaveApplication[]>([]);
	let loading = $state(true);
	let selectedIds = $state<Set<string>>(new Set());
	let processing = $state(false);
	let comments = $state<Record<string, string>>({});

	let clashResults = $state<Record<string, LeaveApplication[]>>({});
	let checkingClashId = $state<string | null>(null);

	let actingActive = $state(false);
	let actingEmail = $state('');
	let actingStartDate = $state('');
	let actingEndDate = $state('');
	let actingNotes = $state('');
	let savingActing = $state(false);

	const colleagues = $derived(
		(appState.bootstrap?.colleagues ?? []).filter(
			(c) => c.email !== appState.bootstrap?.user?.email
		)
	);

	async function loadTeam() {
		loading = true;
		try {
			const [apps, acting] = await Promise.all([
				api.getPendingTeamApplications(),
				api.getActingSupervisor().catch(() => null)
			]);
			pending = apps;
			selectedIds = new Set();
			if (acting) {
				actingActive = acting.active;
				actingEmail = acting.actingEmail || '';
				actingStartDate = acting.startDate ? acting.startDate.slice(0, 10) : '';
				actingEndDate = acting.endDate ? acting.endDate.slice(0, 10) : '';
				actingNotes = acting.notes || '';
			}
		} catch {
			// handled by apiFetch
		} finally {
			loading = false;
		}
	}

	onMount(loadTeam);

	function toggleSelect(appId: string) {
		const next = new Set(selectedIds);
		if (next.has(appId)) next.delete(appId);
		else next.add(appId);
		selectedIds = next;
	}

	function toggleAll() {
		if (selectedIds.size === pending.length) {
			selectedIds = new Set();
		} else {
			selectedIds = new Set(pending.map((p) => p.id));
		}
	}

	async function handleSingleDecision(appId: string, decision: 'Approved' | 'Declined') {
		processing = true;
		try {
			const res = await api.processDecision(appId, decision, comments[appId] || '');
			notifySuccess(res.message || `Application ${decision.toLowerCase()}.`);
			await loadTeam();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to process decision.');
		} finally {
			processing = false;
		}
	}

	async function handleBatch(decision: 'Approved' | 'Declined') {
		if (selectedIds.size === 0) return;
		processing = true;
		try {
			const items = Array.from(selectedIds).map((appId) => ({
				appId,
				decision,
				comment: comments[appId] || ''
			}));
			const res = await api.batchDecision(items);
			notifySuccess(`Batch processed: ${res.processed} succeeded, ${res.failed} failed.`);
			await loadTeam();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Batch processing failed.');
		} finally {
			processing = false;
		}
	}

	async function checkClashes(app: LeaveApplication) {
		checkingClashId = app.id;
		try {
			const res = await api.checkTeamClashes(
				app.department,
				app.startDate.slice(0, 10),
				app.endDate.slice(0, 10),
				app.id
			);
			clashResults = { ...clashResults, [app.id]: res.clashes ?? [] };
		} catch {
			// handled by apiFetch
		} finally {
			checkingClashId = null;
		}
	}

	async function saveActingDelegation(active: boolean) {
		savingActing = true;
		try {
			const res = await api.setActingSupervisor({
				active,
				actingEmail: active ? actingEmail : null,
				startDate: active ? actingStartDate : null,
				endDate: active ? actingEndDate : null,
				notes: active ? actingNotes : null
			});
			notifySuccess(res.message || (active ? 'Acting supervisor assigned.' : 'Delegation cleared.'));
			await loadTeam();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to update delegation.');
		} finally {
			savingActing = false;
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Header & Batch Selection Toolbar -->
	<div class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
		<div>
			<h1 class="text-xl font-bold tracking-tight text-slate-900 text-balance">Team Leave Approvals</h1>
			<p class="text-sm text-slate-500 text-pretty mt-0.5">
				Review pending team requests, detect department overlaps, and delegate supervision.
			</p>
		</div>

		{#if selectedIds.size > 0}
			<div class="flex flex-wrap items-center gap-2.5 bg-white/90 border border-slate-200/80 px-3 py-2 rounded-xl shadow-2xs">
				<span class="text-xs font-semibold text-slate-700 px-1.5 tabular-nums">
					{selectedIds.size} selected
				</span>
				<button
					type="button"
					disabled={processing}
					onclick={() => handleBatch('Approved')}
					class="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					<i class="fa-solid fa-check mr-1.5"></i>Batch Approve
				</button>
				<button
					type="button"
					disabled={processing}
					onclick={() => handleBatch('Declined')}
					class="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					<i class="fa-solid fa-xmark mr-1.5"></i>Batch Decline
				</button>
			</div>
		{/if}
	</div>

	<!-- Pending Requests Queue -->
	<div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
		<div class="shade-card-slate px-6 py-4 border-b border-slate-200/70 flex items-center justify-between gap-4">
			<div class="flex items-center gap-3">
				{#if pending.length > 0}
					<label class="inline-flex items-center justify-center w-8 h-8 -ml-1.5 rounded-lg hover:bg-slate-200/50 cursor-pointer transition-[background-color] duration-150 ease-out">
						<input
							type="checkbox"
							checked={selectedIds.size === pending.length && pending.length > 0}
							onchange={toggleAll}
							aria-label="Select all pending requests"
							class="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500/40 cursor-pointer"
						/>
					</label>
				{/if}
				<div class="flex items-center gap-2">
					<h2 class="text-sm font-bold text-slate-900 text-balance">Pending Requests</h2>
					<span class="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums">
						{pending.length}
					</span>
				</div>
			</div>
			<button
				type="button"
				onclick={loadTeam}
				disabled={loading}
				class="px-3 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50/80 border border-transparent hover:border-emerald-200/70 cursor-pointer transition-[background-color,border-color,color] duration-150 ease-out inline-flex items-center gap-1.5"
			>
				<i class="fa-solid fa-rotate {loading ? 'fa-spin' : ''}"></i>
				<span>Refresh</span>
			</button>
		</div>

		{#if loading}
			<div class="p-12 text-center text-sm text-slate-500">
				<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading pending approvals...
			</div>
		{:else if pending.length === 0}
			<div class="p-12 text-center text-sm text-slate-500">
				<div class="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center mx-auto mb-3">
					<i class="fa-solid fa-circle-check text-lg"></i>
				</div>
				<p class="font-semibold text-slate-800">All caught up</p>
				<p class="text-xs text-slate-500 mt-0.5 text-pretty">No pending leave approvals in your queue.</p>
			</div>
		{:else}
			<div class="divide-y divide-slate-200/60">
				{#each pending as app (app.id)}
					<div class="p-6 space-y-3.5 hover:bg-slate-50/60 transition-[background-color] duration-150 ease-out">
						<div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
							<div class="flex items-start gap-3">
								<label class="inline-flex items-center justify-center w-8 h-8 -ml-1.5 -mt-1 rounded-lg hover:bg-slate-200/50 cursor-pointer shrink-0 transition-[background-color] duration-150 ease-out">
									<input
										type="checkbox"
										checked={selectedIds.has(app.id)}
										onchange={() => toggleSelect(app.id)}
										aria-label="Select application for {app.name}"
										class="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500/40 cursor-pointer"
									/>
								</label>
								<div class="space-y-1.5">
									<div class="flex flex-wrap items-center gap-2">
										<span class="font-bold text-slate-900">{app.name}</span>
										<span class="text-xs font-medium text-slate-500">• {app.department}</span>
										<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(app.status)}">
											{app.status}
										</span>
										{#if app.requiresDualApproval}
											<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200/80">
												Dual-Tier (HR Endorsement)
											</span>
										{/if}
									</div>
									<p class="text-sm text-slate-700 tabular-nums">
										<strong class="text-slate-900">{app.leaveType}</strong>
										<span class="text-slate-400 mx-1.5">•</span>
										<span>{formatDate(app.startDate)} → {formatDate(app.endDate)}</span>
										<span class="text-slate-400 mx-1.5">•</span>
										<strong class="text-slate-900">{formatDays(app.duration)} day(s)</strong>
									</p>
									<p class="text-xs text-slate-600 bg-slate-50/80 px-3.5 py-2.5 rounded-xl border border-slate-200/70 text-pretty">
										"{app.reason}"
									</p>
								</div>
							</div>

							<div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0 pl-8 lg:pl-0">
								<button
									type="button"
									onclick={() => checkClashes(app)}
									disabled={checkingClashId === app.id}
									class="min-h-[36px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 text-slate-700 text-xs font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.98] inline-flex items-center justify-center gap-1.5"
								>
									<i class="fa-solid {checkingClashId === app.id ? 'fa-circle-notch fa-spin' : 'fa-people-arrows'}"></i>
									<span>{checkingClashId === app.id ? 'Checking...' : 'Check Clashes'}</span>
								</button>
								<button
									type="button"
									disabled={processing}
									onclick={() => handleSingleDecision(app.id, 'Approved')}
									class="min-h-[36px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] inline-flex items-center justify-center gap-1.5"
								>
									<i class="fa-solid fa-check"></i>
									<span>Approve</span>
								</button>
								<button
									type="button"
									disabled={processing}
									onclick={() => handleSingleDecision(app.id, 'Declined')}
									class="min-h-[36px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] inline-flex items-center justify-center gap-1.5"
								>
									<i class="fa-solid fa-xmark"></i>
									<span>Decline</span>
								</button>
							</div>
						</div>

						<div class="pl-8 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
							<input
								type="text"
								bind:value={comments[app.id]}
								placeholder="Optional supervisor comment..."
								class="flex-1 px-3.5 py-2 rounded-xl border border-slate-200/90 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>

						{#if clashResults[app.id]}
							<div
								class="ml-8 p-3.5 rounded-xl text-xs border {clashResults[app.id].length > 0
									? 'shade-card-amber bg-amber-50/70 border-amber-200/80 text-amber-900'
									: 'shade-card-emerald bg-emerald-50/70 border-emerald-200/80 text-emerald-800'}"
							>
								{#if clashResults[app.id].length === 0}
									<div class="flex items-center gap-2 font-medium">
										<i class="fa-solid fa-circle-check text-emerald-600"></i>
										<span>No overlapping approved/pending leaves in {app.department}.</span>
									</div>
								{:else}
									<p class="font-semibold mb-1.5 flex items-center gap-1.5">
										<i class="fa-solid fa-triangle-exclamation text-amber-600"></i>
										<span class="tabular-nums">{clashResults[app.id].length} overlapping leave(s) in {app.department}:</span>
									</p>
									<div class="space-y-1 pl-5 tabular-nums">
										{#each clashResults[app.id] as c}
											<p>• <span class="font-semibold">{c.name}</span>: {formatDate(c.startDate)} – {formatDate(c.endDate)} ({c.status})</p>
										{/each}
									</div>
								{/if}
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<!-- Acting Supervisor Delegation Card -->
	<div class="bg-white shade-card-blue rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-5">
		<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
			<div>
				<h2 class="text-base font-bold text-slate-900 text-balance">Acting Supervisor Delegation</h2>
				<p class="text-xs text-slate-500 text-pretty mt-0.5">
					Temporarily delegate your approval authority while away.
				</p>
			</div>
			{#if actingActive}
				<span class="px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 w-fit inline-flex items-center gap-1.5">
					<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
					Delegation Active
				</span>
			{/if}
		</div>

		<div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
			<div>
				<label for="acting-email" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Delegate Colleague</label>
				<select
					id="acting-email"
					bind:value={actingEmail}
					class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
				>
					<option value="">Select colleague...</option>
					{#each colleagues as col (col.email)}
						<option value={col.email}>{col.name} ({col.department})</option>
					{/each}
				</select>
			</div>
			<div>
				<label for="acting-start" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Start Date</label>
				<input
					id="acting-start"
					type="date"
					bind:value={actingStartDate}
					class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
				/>
			</div>
			<div>
				<label for="acting-end" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">End Date</label>
				<input
					id="acting-end"
					type="date"
					bind:value={actingEndDate}
					min={actingStartDate}
					class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
				/>
			</div>
		</div>

		<div class="flex flex-wrap items-center justify-between gap-3">
			<input
				type="text"
				bind:value={actingNotes}
				placeholder="Delegation notes (optional)..."
				class="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
			/>
			<div class="flex items-center gap-2">
				{#if actingActive}
					<button
						type="button"
						disabled={savingActing}
						onclick={() => saveActingDelegation(false)}
						class="min-h-[40px] px-4 py-2 rounded-xl border border-rose-200/80 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
					>
						Clear Delegation
					</button>
				{/if}
				<button
					type="button"
					disabled={savingActing || !actingEmail || !actingStartDate || !actingEndDate}
					onclick={() => saveActingDelegation(true)}
					class="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					{savingActing ? 'Saving...' : 'Save Delegation'}
				</button>
			</div>
		</div>
	</div>
</div>
