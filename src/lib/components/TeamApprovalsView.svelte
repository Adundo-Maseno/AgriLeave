<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { durationChipClass, formatDate, formatDays, getInitials, statusBadgeClass, statusIconClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import TeamWallchart from '$lib/components/TeamWallchart.svelte';

	let pending = $state<LeaveApplication[]>([]);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let selectedIds = $state<Set<string>>(new Set());
	let processing = $state(false);
	let comments = $state<Record<string, string>>({});
	let wallchartRefreshKey = $state(0);
	let pendingBatchDecision = $state<'Approved' | 'Declined' | null>(null);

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

	async function loadTeam(syncWallchart = false) {
		loading = true;
		loadError = null;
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
			if (syncWallchart) {
				wallchartRefreshKey += 1;
			}
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Failed to load pending team approvals.';
		} finally {
			loading = false;
		}
	}

	onMount(() => loadTeam(false));

	async function refreshBootstrap() {
		try {
			appState.bootstrap = await api.getBootstrap();
		} catch {
			// non-fatal background sync
		}
	}

	const currentUserEmail = $derived((appState.bootstrap?.user?.email || '').trim().toLowerCase());

	function isOwnApplication(app: LeaveApplication): boolean {
		return Boolean(currentUserEmail) && app.email.toLowerCase() === currentUserEmail;
	}

	const selectablePending = $derived(pending.filter((app) => !isOwnApplication(app)));

	function toggleSelect(appId: string) {
		const target = pending.find((p) => p.id === appId);
		if (target && isOwnApplication(target)) return;
		const next = new Set(selectedIds);
		if (next.has(appId)) next.delete(appId);
		else next.add(appId);
		selectedIds = next;
	}

	function toggleAll() {
		if (selectedIds.size === selectablePending.length && selectablePending.length > 0) {
			selectedIds = new Set();
		} else {
			selectedIds = new Set(selectablePending.map((p) => p.id));
		}
	}

	async function handleSingleDecision(appId: string, decision: 'Approved' | 'Declined') {
		const trimmed = (comments[appId] || '').trim();
		if (decision === 'Declined' && trimmed.length < 5) {
			notifyError('Please enter a brief reason (at least 5 characters) before declining.');
			return;
		}
		processing = true;
		try {
			const res = await api.processDecision(appId, decision, trimmed);
			notifySuccess(res.message || `Application ${decision.toLowerCase()}.`);
			await Promise.all([loadTeam(true), refreshBootstrap()]);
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
			await Promise.all([loadTeam(true), refreshBootstrap()]);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Batch processing failed.');
		} finally {
			processing = false;
		}
	}

	async function confirmBatchDecision() {
		if (!pendingBatchDecision || processing) return;
		const decision = pendingBatchDecision;
		try {
			await handleBatch(decision);
		} finally {
			pendingBatchDecision = null;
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
	<section
		aria-labelledby="team-approvals-heading"
		class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
	>
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div class="flex items-start gap-3">
			<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
				<i class="fa-solid fa-user-check text-lg"></i>
			</span>
			<div>
				<h1 id="team-approvals-heading" class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-agri-ink text-balance">
					Team Leave Approvals
				</h1>
				<p class="text-sm text-agri-muted text-pretty mt-0.5">
					Review pending team requests, detect department overlaps, and delegate supervision.
				</p>
			</div>
		</div>

		{#if selectedIds.size > 0}
			<div
				role="region"
				aria-label="Batch approval actions"
				class="flex flex-wrap items-center justify-between sm:justify-start gap-2.5 w-full sm:w-auto bg-white/95 border border-agri-border px-3.5 py-2 rounded-xl shadow-2xs shrink-0"
			>
				<span class="text-xs font-semibold text-slate-700 px-1.5 tabular-nums">
					{selectedIds.size} selected
				</span>
				<button
					type="button"
					disabled={processing}
					onclick={() => (pendingBatchDecision = 'Approved')}
					class="min-h-[44px] px-4 py-2 rounded-lg bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue inline-flex items-center gap-1.5"
				>
					<i class="fa-solid fa-check" aria-hidden="true"></i>
					<span>Batch Approve</span>
				</button>
				<button
					type="button"
					disabled={processing}
					onclick={() => (pendingBatchDecision = 'Declined')}
					class="min-h-[44px] px-4 py-2 rounded-lg bg-status-rejected-text hover:opacity-90 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 inline-flex items-center gap-1.5"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
					<span>Batch Decline</span>
				</button>
			</div>
		{/if}
	</section>

	<!-- Pending Requests Queue -->
	<section
		aria-labelledby="pending-requests-heading"
		class="glass-panel rounded-2xl overflow-hidden"
	>
		<div class="px-4 sm:px-6 py-4 bg-white/60 border-b border-agri-border flex items-center justify-between gap-4">
			<div class="flex items-center gap-3">
				{#if pending.length > 0}
					<label class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -ml-2.5 rounded-xl hover:bg-slate-200/50 {selectablePending.length === 0 ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} transition-[background-color] duration-150 ease-out">
						<input
							type="checkbox"
							checked={selectedIds.size === selectablePending.length && selectablePending.length > 0}
							disabled={selectablePending.length === 0}
							onchange={toggleAll}
							aria-label="Select all eligible pending requests"
							class="w-4 h-4 rounded border-slate-300 text-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue cursor-pointer disabled:cursor-not-allowed"
						/>
					</label>
				{/if}
				<div class="flex items-center gap-2">
					<h2 id="pending-requests-heading" class="text-sm font-bold text-agri-ink text-balance">
						Pending Requests
					</h2>
					<span class="px-2 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums">
						{pending.length}
					</span>
				</div>
			</div>
			<button
				type="button"
				onclick={() => loadTeam(true)}
				disabled={loading}
				class="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50/80 border border-transparent hover:border-emerald-200/70 cursor-pointer transition-[background-color,border-color,color] duration-150 ease-out inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
			>
				<i class="fa-solid fa-rotate {loading ? 'fa-spin' : ''}" aria-hidden="true"></i>
				<span>Refresh</span>
			</button>
		</div>

		{#if loading}
			<div role="status" aria-live="polite" class="divide-y divide-agri-border/75">
				<span class="sr-only">Loading pending approvals...</span>
				{#each [0, 1, 2] as card (card)}
					<div class="p-4 sm:p-6 space-y-4 animate-pulse" aria-hidden="true">
						<div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
							<div class="space-y-2.5 flex-1">
								<div class="flex items-center gap-2">
									<div class="h-4 w-32 rounded bg-slate-200/80"></div>
									<div class="h-3.5 w-20 rounded bg-slate-200/60"></div>
									<div class="h-5 w-16 rounded-full bg-slate-200/70"></div>
								</div>
								<div class="h-4 w-64 rounded bg-slate-200/75"></div>
								<div class="h-10 w-full max-w-lg rounded-lg bg-slate-200/60"></div>
							</div>
							<div class="flex items-center gap-2 shrink-0">
								<div class="h-11 w-28 rounded-xl bg-slate-200/70"></div>
								<div class="h-11 w-24 rounded-xl bg-slate-200/80"></div>
								<div class="h-11 w-24 rounded-xl bg-slate-200/70"></div>
							</div>
						</div>
					</div>
				{/each}
			</div>
		{:else if loadError}
			<div role="alert" class="p-12 text-center text-sm text-agri-muted space-y-3">
				<div class="bg-transparent text-rose-700 flex items-center justify-center mx-auto" aria-hidden="true">
					<i class="fa-solid fa-circle-exclamation text-2xl"></i>
				</div>
				<p class="font-semibold text-rose-900">Unable to load pending approvals</p>
				<p class="text-xs text-rose-800">{loadError}</p>
				<button
					type="button"
					onclick={() => loadTeam(true)}
					class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
				>
					Retry
				</button>
			</div>
		{:else if pending.length === 0}
			<div class="p-12 text-center text-sm text-agri-muted">
				<div class="bg-transparent text-emerald-700 flex items-center justify-center mx-auto mb-2.5" aria-hidden="true">
					<i class="fa-solid fa-circle-check text-2xl"></i>
				</div>
				<p class="font-semibold text-agri-ink">All caught up</p>
				<p class="text-xs text-agri-muted mt-0.5 text-pretty">No pending leave approvals in your queue.</p>
			</div>
		{:else}
			<div class="divide-y divide-agri-border/75">
				{#each pending as app (app.id)}
					{@const ownApp = isOwnApplication(app)}
					<article class="p-4 sm:p-6 space-y-4 bg-brand-green-soft/25 hover:bg-brand-green-soft/50 transition-[background-color] duration-150 ease-[var(--ease-out-expo)]">
						<div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
							<div class="flex items-start gap-3 min-w-0">
								<label
									title={ownApp ? 'Requires peer HR/Admin review' : undefined}
									class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -ml-2.5 -mt-2 rounded-xl hover:bg-slate-200/50 {ownApp ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} shrink-0 transition-[background-color] duration-150 ease-out"
								>
									<input
										type="checkbox"
										checked={!ownApp && selectedIds.has(app.id)}
										disabled={ownApp}
										onchange={() => toggleSelect(app.id)}
										aria-label={ownApp ? `Cannot select own application for ${app.name}` : `Select application for ${app.name}`}
										class="w-4 h-4 rounded border-slate-300 text-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue cursor-pointer disabled:cursor-not-allowed"
									/>
								</label>
								<span
									class="hidden sm:flex w-9 h-9 rounded-full bg-agri-ink text-white text-xs font-bold items-center justify-center shrink-0 mt-0.5"
									aria-hidden="true"
								>
									{getInitials(app.name)}
								</span>
								<div class="space-y-2 min-w-0 flex-1">
									<div class="flex flex-wrap items-center gap-2">
										<span class="font-bold text-agri-ink">{app.name}</span>
										<span class="text-xs font-medium text-agri-muted">• {app.department}</span>
										<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(app.status)}">
											<i class="fa-solid {statusIconClass(app.status)} text-[9px]" aria-hidden="true"></i>
											<span>{app.status}</span>
										</span>
										<span class="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums {durationChipClass(app.status)}">
											{formatDays(app.duration)}d
										</span>
										{#if app.requiresDualApproval}
											<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-brand-blue border border-sky-200/80">
												Dual-Tier (HR Endorsement)
											</span>
										{/if}
										{#if ownApp}
											<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300/80 inline-flex items-center gap-1">
												<i class="fa-solid fa-user-shield text-amber-700 text-[10px]" aria-hidden="true"></i>
												<span>Requires peer HR/Admin review</span>
											</span>
										{/if}
									</div>
									<p class="text-sm text-slate-700 tabular-nums">
										<strong class="text-agri-ink">{app.leaveType}</strong>
										<span class="text-slate-400 mx-1.5" aria-hidden="true">•</span>
										<span>{formatDate(app.startDate)} → {formatDate(app.endDate)}</span>
										<span class="text-slate-400 mx-1.5" aria-hidden="true">•</span>
										<strong class="text-agri-ink">{formatDays(app.duration)} day(s)</strong>
									</p>
									<p class="text-xs bg-agri-bg/85 rounded-lg px-3 py-2 text-slate-700 text-pretty">
										{app.reason}
									</p>
									{#if app.handoverName}
										<div class="flex flex-wrap items-center gap-2 text-xs text-slate-700">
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
										<div>
											<a
												href={app.attachmentUrl}
												target="_blank"
												rel="noopener noreferrer"
												class="min-h-[44px] px-3.5 py-2 rounded-xl bg-agri-bg hover:bg-slate-100 border border-agri-border text-emerald-800 hover:text-emerald-900 text-xs font-semibold inline-flex items-center gap-2 transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
											>
												<i class="fa-solid fa-paperclip bg-transparent text-emerald-700 shrink-0" aria-hidden="true"></i>
												<span>View Supporting Document</span>
												<i class="fa-solid fa-arrow-up-right-from-square text-[10px] bg-transparent text-slate-500 shrink-0" aria-hidden="true"></i>
											</a>
										</div>
									{/if}
								</div>
							</div>

							<div class="grid grid-cols-2 sm:flex sm:flex-row items-stretch sm:items-center gap-2 shrink-0 sm:pl-9 lg:pl-0">
								<button
									type="button"
									onclick={() => checkClashes(app)}
									disabled={checkingClashId === app.id}
									class="col-span-2 sm:col-span-1 min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-agri-border text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700 inline-flex items-center justify-center gap-1.5"
								>
									<i class="fa-solid {checkingClashId === app.id ? 'fa-circle-notch fa-spin' : 'fa-people-arrows'}" aria-hidden="true"></i>
									<span>{checkingClashId === app.id ? 'Checking...' : 'Check Clashes'}</span>
								</button>
								<button
									type="button"
									disabled={processing || ownApp}
									title={ownApp ? 'Requires peer HR/Admin review' : undefined}
									onclick={() => handleSingleDecision(app.id, 'Approved')}
									class="min-h-[44px] px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue inline-flex items-center justify-center gap-1.5"
								>
									<i class="fa-solid fa-check" aria-hidden="true"></i>
									<span>Approve</span>
								</button>
								<button
									type="button"
									disabled={processing || ownApp}
									title={ownApp ? 'Requires peer HR/Admin review' : undefined}
									onclick={() => handleSingleDecision(app.id, 'Declined')}
									class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 inline-flex items-center justify-center gap-1.5"
								>
									<i class="fa-solid fa-xmark" aria-hidden="true"></i>
									<span>Decline</span>
								</button>
							</div>
						</div>

						<div class="sm:pl-9 space-y-2">
							<div class="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
								<label for={`comment-${app.id}`} class="sr-only">Optional supervisor comment for {app.name}</label>
								<input
									id={`comment-${app.id}`}
									type="text"
									bind:value={comments[app.id]}
									placeholder="Optional supervisor comment..."
									class="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-xs text-agri-ink placeholder:text-slate-500 bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
								/>
							</div>
							<div class="flex flex-wrap gap-1.5" aria-label="Quick comment chips">
								{#each ['Approved — enjoy your leave', 'Approved — handover confirmed', 'Please reschedule due to team clash'] as chip (chip)}
									<button
										type="button"
										onclick={() => (comments[app.id] = chip)}
										class="quick-chip"
									>
										{chip}
									</button>
								{/each}
							</div>
						</div>

						{#if clashResults[app.id]}
							<div
								role="status"
								aria-live="polite"
								class="sm:ml-9 border-t border-agri-border pt-3 text-xs {clashResults[app.id].length > 0
									? 'text-amber-950'
									: 'text-emerald-900'}"
							>
								{#if clashResults[app.id].length === 0}
									<div class="flex items-center gap-2 font-semibold">
										<i class="fa-solid fa-circle-check text-emerald-700 bg-transparent" aria-hidden="true"></i>
										<span>No overlapping approved/pending leaves in {app.department}.</span>
									</div>
								{:else}
									<p class="font-bold mb-1.5 flex items-center gap-2">
										<i class="fa-solid fa-triangle-exclamation text-amber-700 bg-transparent" aria-hidden="true"></i>
										<span class="tabular-nums">{clashResults[app.id].length} overlapping leave(s) in {app.department}:</span>
									</p>
									<ul class="space-y-1 pl-6 list-disc tabular-nums text-amber-900">
										{#each clashResults[app.id] as c}
											<li><span class="font-semibold">{c.name}</span>: {formatDate(c.startDate)} – {formatDate(c.endDate)} ({c.status})</li>
										{/each}
									</ul>
								{/if}
							</div>
						{/if}
					</article>
				{/each}
			</div>
		{/if}
	</section>

	<!-- Acting Supervisor Delegation Card -->
	<section
		aria-labelledby="acting-supervisor-heading"
		class="glass-panel rounded-2xl p-4 sm:p-6 space-y-5"
	>
		<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
			<div class="flex items-start gap-3">
				<span class="mt-0.5 text-brand-blue bg-transparent shrink-0" aria-hidden="true">
					<i class="fa-solid fa-user-shield text-base"></i>
				</span>
				<div>
					<h2 id="acting-supervisor-heading" class="text-base font-bold text-agri-ink text-balance">
						Acting Supervisor Delegation
					</h2>
					<p class="text-xs text-agri-muted text-pretty mt-0.5">
						Temporarily delegate your approval authority while away.
					</p>
				</div>
			</div>
			{#if actingActive}
				<span class="px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200/80 w-fit inline-flex items-center gap-1.5">
					<span class="w-1.5 h-1.5 rounded-full bg-emerald-600" aria-hidden="true"></span>
					Delegation Active
				</span>
			{/if}
		</div>

		<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
			<div class="sm:col-span-2">
				<label for="acting-email" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
					Delegate Colleague
				</label>
				<select
					id="acting-email"
					bind:value={actingEmail}
					class="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
				>
					<option value="">Select colleague...</option>
					{#each colleagues as col (col.email)}
						<option value={col.email}>{col.name} ({col.department})</option>
					{/each}
				</select>
			</div>
			<div>
				<label for="acting-start" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
					Start Date
				</label>
				<input
					id="acting-start"
					type="date"
					bind:value={actingStartDate}
					class="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
				/>
			</div>
			<div>
				<label for="acting-end" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
					End Date
				</label>
				<input
					id="acting-end"
					type="date"
					bind:value={actingEndDate}
					min={actingStartDate}
					class="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
				/>
			</div>
		</div>

		<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
			<div class="flex-1 min-w-0">
				<label for="acting-notes" class="sr-only">Delegation notes</label>
				<input
					id="acting-notes"
					type="text"
					bind:value={actingNotes}
					placeholder="Delegation notes (optional)..."
					class="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
				/>
			</div>
			<div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto shrink-0">
				{#if actingActive}
					<button
						type="button"
						disabled={savingActing}
						onclick={() => saveActingDelegation(false)}
						class="min-h-[44px] px-4 py-2 rounded-xl border border-rose-200/90 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-800 text-xs font-semibold inline-flex items-center justify-center cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
					>
						Clear Delegation
					</button>
				{/if}
				<button
					type="button"
					disabled={savingActing || !actingEmail || !actingStartDate || !actingEndDate}
					onclick={() => saveActingDelegation(true)}
					class="min-h-[44px] px-5 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					{savingActing ? 'Saving...' : 'Save Delegation'}
				</button>
			</div>
		</div>
	</section>

	<!-- Supervisor Team Availability Wallchart -->
	<TeamWallchart scope="supervisor" refreshKey={wallchartRefreshKey} />
</div>

<ConfirmDialog
	open={Boolean(pendingBatchDecision)}
	title={pendingBatchDecision === 'Approved' ? 'Confirm Batch Approval' : 'Confirm Batch Decline'}
	message={pendingBatchDecision
		? `Are you sure you want to ${pendingBatchDecision === 'Approved' ? 'approve' : 'decline'} ${selectedIds.size} selected leave ${selectedIds.size === 1 ? 'request' : 'requests'}?`
		: ''}
	confirmLabel={pendingBatchDecision === 'Approved'
		? `Approve ${selectedIds.size}`
		: `Decline ${selectedIds.size}`}
	tone={pendingBatchDecision === 'Approved' ? 'brand' : 'danger'}
	busy={processing}
	onConfirm={confirmBatchDecision}
	onCancel={() => {
		if (!processing) pendingBatchDecision = null;
	}}
/>
