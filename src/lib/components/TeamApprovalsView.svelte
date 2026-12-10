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
	<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
		<div>
			<h1 class="text-xl font-bold text-slate-900">Team Leave Approvals</h1>
			<p class="text-sm text-slate-500">Review pending team requests, detect department overlaps, and delegate supervision.</p>
		</div>

		{#if selectedIds.size > 0}
			<div class="flex items-center gap-2">
				<span class="text-xs font-semibold text-slate-600">{selectedIds.size} selected</span>
				<button
					type="button"
					disabled={processing}
					onclick={() => handleBatch('Approved')}
					class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
				>
					Batch Approve
				</button>
				<button
					type="button"
					disabled={processing}
					onclick={() => handleBatch('Declined')}
					class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
				>
					Batch Decline
				</button>
			</div>
		{/if}
	</div>

	<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
		<div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
			<div class="flex items-center gap-3">
				{#if pending.length > 0}
					<input
						type="checkbox"
						checked={selectedIds.size === pending.length && pending.length > 0}
						onchange={toggleAll}
						class="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
					/>
				{/if}
				<h2 class="text-sm font-bold text-slate-900">Pending Requests ({pending.length})</h2>
			</div>
			<button type="button" onclick={loadTeam} class="text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer">
				<i class="fa-solid fa-rotate mr-1"></i>Refresh
			</button>
		</div>

		{#if loading}
			<div class="p-10 text-center text-sm text-slate-500">
				<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading pending approvals...
			</div>
		{:else if pending.length === 0}
			<div class="p-10 text-center text-sm text-slate-500">
				<i class="fa-solid fa-circle-check text-emerald-500 text-2xl block mb-2"></i>
				All caught up! No pending leave approvals in your queue.
			</div>
		{:else}
			<div class="divide-y divide-slate-100">
				{#each pending as app (app.id)}
					<div class="p-6 space-y-3 hover:bg-slate-50/50 transition">
						<div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
							<div class="flex items-start gap-3">
								<input
									type="checkbox"
									checked={selectedIds.has(app.id)}
									onchange={() => toggleSelect(app.id)}
									class="mt-1 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
								/>
								<div>
									<div class="flex flex-wrap items-center gap-2">
										<span class="font-bold text-slate-900">{app.name}</span>
										<span class="text-xs text-slate-500">({app.department})</span>
										<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(app.status)}">
											{app.status}
										</span>
										{#if app.requiresDualApproval}
											<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
												Dual-Tier (HR Endorsement)
											</span>
										{/if}
									</div>
									<p class="text-sm text-slate-700 mt-1">
										<strong>{app.leaveType}</strong> • {formatDate(app.startDate)} → {formatDate(app.endDate)}
										(<strong>{formatDays(app.duration)} day(s)</strong>)
									</p>
									<p class="text-xs text-slate-600 mt-1 bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
										"{app.reason}"
									</p>
								</div>
							</div>

							<div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
								<button
									type="button"
									onclick={() => checkClashes(app)}
									disabled={checkingClashId === app.id}
									class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
								>
									<i class="fa-solid fa-people-arrows mr-1"></i>
									{checkingClashId === app.id ? 'Checking...' : 'Check Clashes'}
								</button>
								<button
									type="button"
									disabled={processing}
									onclick={() => handleSingleDecision(app.id, 'Approved')}
									class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
								>
									<i class="fa-solid fa-check mr-1"></i>Approve
								</button>
								<button
									type="button"
									disabled={processing}
									onclick={() => handleSingleDecision(app.id, 'Declined')}
									class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
								>
									<i class="fa-solid fa-xmark mr-1"></i>Decline
								</button>
							</div>
						</div>

						<div class="pl-7 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
							<input
								type="text"
								bind:value={comments[app.id]}
								placeholder="Optional supervisor comment..."
								class="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
							/>
						</div>

						{#if clashResults[app.id]}
							<div class="ml-7 p-3 rounded-xl text-xs {clashResults[app.id].length > 0 ? 'bg-amber-50 border border-amber-200 text-amber-900' : 'bg-emerald-50 border border-emerald-200 text-emerald-800'}">
								{#if clashResults[app.id].length === 0}
									<i class="fa-solid fa-circle-check mr-1"></i>No overlapping approved/pending leaves in {app.department}.
								{:else}
									<p class="font-semibold mb-1">
										<i class="fa-solid fa-triangle-exclamation mr-1"></i>
										{clashResults[app.id].length} overlapping leave(s) in {app.department}:
									</p>
									{#each clashResults[app.id] as c}
										<p>• {c.name}: {formatDate(c.startDate)} – {formatDate(c.endDate)} ({c.status})</p>
									{/each}
								{/if}
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
		<div class="flex items-center justify-between">
			<div>
				<h2 class="text-base font-bold text-slate-900">Acting Supervisor Delegation</h2>
				<p class="text-xs text-slate-500">Temporarily delegate your approval authority while away.</p>
			</div>
			{#if actingActive}
				<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
					Delegation Active
				</span>
			{/if}
		</div>

		<div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
			<div>
				<label for="acting-email" class="block text-xs font-semibold text-slate-600 mb-1">Delegate Colleague</label>
				<select id="acting-email" bind:value={actingEmail} class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white">
					<option value="">Select colleague...</option>
					{#each colleagues as col (col.email)}
						<option value={col.email}>{col.name} ({col.department})</option>
					{/each}
				</select>
			</div>
			<div>
				<label for="acting-start" class="block text-xs font-semibold text-slate-600 mb-1">Start Date</label>
				<input id="acting-start" type="date" bind:value={actingStartDate} class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
			</div>
			<div>
				<label for="acting-end" class="block text-xs font-semibold text-slate-600 mb-1">End Date</label>
				<input id="acting-end" type="date" bind:value={actingEndDate} min={actingStartDate} class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
			</div>
		</div>

		<div class="flex flex-wrap items-center justify-between gap-3">
			<input
				type="text"
				bind:value={actingNotes}
				placeholder="Delegation notes (optional)..."
				class="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-slate-200 text-sm"
			/>
			<div class="flex gap-2">
				{#if actingActive}
					<button
						type="button"
						disabled={savingActing}
						onclick={() => saveActingDelegation(false)}
						class="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold cursor-pointer"
					>
						Clear Delegation
					</button>
				{/if}
				<button
					type="button"
					disabled={savingActing || !actingEmail || !actingStartDate || !actingEndDate}
					onclick={() => saveActingDelegation(true)}
					class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
				>
					{savingActing ? 'Saving...' : 'Save Delegation'}
				</button>
			</div>
		</div>
	</div>
</div>
