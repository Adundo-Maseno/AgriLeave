<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type BalanceCheckResult, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { durationChipClass, formatDate, formatDays, statusBadgeClass, statusIconClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';
	import { focusTrap } from '$lib/actions/focusTrap';

	type AmendBalancePreview = BalanceCheckResult & {
		delta?: number;
		restoreDays?: number;
	};

	let applications = $state<LeaveApplication[]>([]);
	let loading = $state(true);
	let loadError = $state('');
	let statusFilter = $state('All');
	let searchQuery = $state('');

	let printMode = $state<'application' | 'statement'>('statement');

	let selectedApp = $state<LeaveApplication | null>(null);
	let amendApp = $state<LeaveApplication | null>(null);
	let amendStart = $state('');
	let amendEnd = $state('');
	let amendReason = $state('');
	let amending = $state(false);
	let amendPreview = $state<AmendBalancePreview | null>(null);
	let amendChecking = $state(false);
	let amendPreviewError = $state('');
	let amendPreviewSeq = 0;

	let cancelApp = $state<LeaveApplication | null>(null);
	let cancelReason = $state('');
	let cancelling = $state(false);

	const user = $derived(appState.bootstrap?.user);
	const generatedOnLabel = $derived(
		new Date().toLocaleDateString('en-KE', {
			day: '2-digit',
			month: 'short',
			year: 'numeric'
		})
	);

	function triggerPrint(mode: 'application' | 'statement') {
		printMode = mode;
		queueMicrotask(() => window.print());
	}

	function isPendingApp(a: LeaveApplication): boolean {
		const s = (a.status || '').toLowerCase();
		if (s === 'cancelled' || s === 'declined' || s === 'approved') return false;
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
		if (s === 'cancelled' || s === 'declined' || s === 'approved') return app.status;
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
		loadError = '';
		try {
			applications = await api.getApplications({ scope: 'mine' });
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Failed to load your leave applications.';
		} finally {
			loading = false;
		}
	}

	onMount(loadApplications);

	$effect(() => {
		const targetId = appState.selectedApplicationId;
		if (!targetId || loading) return;
		const match = applications.find((a) => a.id === targetId);
		if (match) {
			selectedApp = match;
		}
		appState.selectedApplicationId = null;
	});

	function openAmend(app: LeaveApplication) {
		amendApp = app;
		amendStart = app.startDate.slice(0, 10);
		amendEnd = app.endDate.slice(0, 10);
		amendReason = '';
		amendPreview = null;
		amendPreviewError = '';
	}

	async function submitAmend(e: SubmitEvent) {
		e.preventDefault();
		if (!amendApp || !canSaveAmend) return;
		amending = true;
		try {
			const res = await api.amendApplication(amendApp.id, amendStart, amendEnd, amendReason.trim());
			notifySuccess(res.message || 'Leave dates amended.');
			amendApp = null;
			await loadApplications();
			try {
				appState.bootstrap = await api.getBootstrap();
			} catch {
				// ignore bootstrap refresh error
			}
		} catch (err) {
			if (!(err instanceof ApiError)) {
				notifyError('Failed to amend dates.');
			}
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
			try {
				appState.bootstrap = await api.getBootstrap();
			} catch {
				// ignore bootstrap refresh error
			}
		} catch (err) {
			if (!(err instanceof ApiError)) {
				notifyError('Failed to cancel application.');
			}
		} finally {
			cancelling = false;
		}
	}

	const todayIso = (() => {
		const now = new Date();
		const y = now.getFullYear();
		const m = String(now.getMonth() + 1).padStart(2, '0');
		const d = String(now.getDate()).padStart(2, '0');
		return `${y}-${m}-${d}`;
	})();

	const isAdminOrHR = $derived(
		['hr', 'admin'].includes((appState.bootstrap?.user?.role || '').toLowerCase())
	);

	const amendBlackouts = $derived.by(() => {
		if (!amendApp || !amendStart || !amendEnd || amendStart > amendEnd) return [];
		const userDept = (user?.department || amendApp.department || '').toLowerCase();
		return (appState.bootstrap?.blackoutPeriods ?? []).filter((bp) => {
			const bpStart = (bp.startDate || '').slice(0, 10);
			const bpEnd = (bp.endDate || '').slice(0, 10);
			if (!bpStart || !bpEnd) return false;
			const overlaps = amendStart <= bpEnd && amendEnd >= bpStart;
			if (!overlaps) return false;
			const bpDept = (bp.department || '').toLowerCase();
			return bp.department === 'All' || bpDept === 'all' || bpDept === userDept;
		});
	});

	const amendStrictBlackouts = $derived(
		amendBlackouts.filter((bp) => bp.severity === 'strict')
	);
	const amendStrictBlackout = $derived(amendStrictBlackouts.length > 0 && !isAdminOrHR);
	const amendWarningBlackouts = $derived(
		isAdminOrHR
			? amendBlackouts
			: amendBlackouts.filter((bp) => bp.severity === 'warning')
	);

	const amendNetDelta = $derived.by(() => {
		if (!amendApp || !amendPreview) return 0;
		if (typeof amendPreview.delta === 'number' && Number.isFinite(amendPreview.delta)) {
			return amendPreview.delta;
		}
		return Math.round((amendPreview.businessDays - amendApp.duration) * 1000) / 1000;
	});

	const canSaveAmend = $derived.by(() => {
		if (!amendApp || amending || amendChecking) return false;
		if (!amendStart || !amendEnd || amendStart > amendEnd) return false;
		if (amendStrictBlackout) return false;
		if (amendPreview && !amendPreview.hasSufficientBalance) return false;
		return true;
	});

	$effect(() => {
		const currentApp = amendApp;
		const start = amendStart;
		const end = amendEnd;

		if (!currentApp || !start || !end || start > end) {
			amendPreviewSeq += 1;
			amendPreview = null;
			amendPreviewError = '';
			amendChecking = false;
			return;
		}

		const seq = ++amendPreviewSeq;
		amendChecking = true;
		amendPreviewError = '';

		const timer = setTimeout(async () => {
			const payload = {
				leaveType: currentApp.leaveType,
				leaveMode: currentApp.leaveMode,
				startDate: start,
				endDate: end,
				hours: currentApp.hours ?? null,
				priorDuration: currentApp.duration
			};
			try {
				const result = await api.checkBalance(payload);
				if (seq !== amendPreviewSeq) return;
				amendPreview = result;
				amendPreviewError = '';
			} catch (err) {
				if (seq !== amendPreviewSeq) return;
				amendPreview = null;
				amendPreviewError =
					err instanceof ApiError ? err.message : 'Could not calculate amendment impact.';
			} finally {
				if (seq === amendPreviewSeq) {
					amendChecking = false;
				}
			}
		}, 220);

		return () => clearTimeout(timer);
	});

	const statementApprovedTotals = $derived.by(() => {
		let annual = 0;
		let sick = 0;
		let other = 0;
		for (const app of filtered) {
			if ((app.status || '').toLowerCase() !== 'approved') continue;
			const dur = Number(app.duration) || 0;
			const t = (app.leaveType || '').trim().toLowerCase();
			if (t === 'annual leave') annual += dur;
			else if (t === 'sick leave') sick += dur;
			else other += dur;
		}
		return {
			annual: Math.round(annual * 1000) / 1000,
			sick: Math.round(sick * 1000) / 1000,
			other: Math.round(other * 1000) / 1000
		};
	});

	function canAmend(app: LeaveApplication): boolean {
		const s = (app.status || '').toLowerCase();
		const appEnd = (app.endDate || '').slice(0, 10);
		return s === 'approved' && appEnd >= todayIso;
	}

	function canCancel(app: LeaveApplication): boolean {
		const s = (app.status || '').toLowerCase();
		const appEnd = (app.endDate || '').slice(0, 10);
		return isPendingApp(app) || (s === 'approved' && appEnd >= todayIso);
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key !== 'Escape') return;
		if (cancelApp && !cancelling) cancelApp = null;
		else if (amendApp && !amending) amendApp = null;
		else if (selectedApp) selectedApp = null;
	}}
/>

<section class="space-y-6 animate-fade-in print:hidden" aria-label="My Leave Applications">
	<header class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div>
			<h1 class="font-display text-2xl sm:text-3xl font-bold text-agri-ink tracking-tight">My Leave Applications</h1>
			<p class="text-sm text-agri-muted mt-1">
				Track status, inspect deduction breakdowns, amend dates, or cancel requests.
			</p>
		</div>

		<div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
			<div class="relative">
				<i class="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-agri-muted text-xs" aria-hidden="true"></i>
				<input
					type="text"
					bind:value={searchQuery}
					placeholder="Search ID, type, reason, dates..."
					aria-label="Search applications"
					class="min-h-[44px] pl-9 pr-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-xs text-agri-ink placeholder:text-slate-500 bg-white caret-brand-green-dark w-full sm:w-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
				/>
			</div>
			<div
				class="flex w-full sm:w-auto overflow-x-auto flex-nowrap no-scrollbar gap-1 rounded-xl bg-slate-100 p-1 border border-agri-border"
				role="group"
				aria-label="Filter applications by status"
			>
				{#each ['All', 'Pending', 'Approved', 'Declined', 'Cancelled'] as opt}
					<button
						type="button"
						aria-pressed={statusFilter === opt}
						onclick={() => (statusFilter = opt)}
						class="min-h-[44px] shrink-0 whitespace-nowrap px-3.5 py-2 rounded-lg text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 ease-out cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {statusFilter === opt
							? 'bg-white text-emerald-700 shadow-2xs'
							: 'text-agri-muted hover:text-agri-ink'}"
					>
						{opt}
					</button>
				{/each}
			</div>
			<button
				type="button"
				onclick={() => triggerPrint('statement')}
				disabled={loading || filtered.length === 0}
				class="min-h-[44px] px-4 py-2 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 active:scale-[0.98] disabled:opacity-50 text-agri-ink text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 transition-[background-color,transform,opacity] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
			>
				<i class="fa-solid fa-print text-brand-green-dark" aria-hidden="true"></i>
				<span>Print Statement</span>
			</button>
		</div>
	</header>

	<section aria-label="Applications List" class="glass-panel rounded-2xl overflow-hidden">
		{#if loading}
			<div role="status" aria-live="polite" class="divide-y divide-agri-border/60">
				<span class="sr-only">Loading your applications...</span>
				{#each [0, 1, 2, 3, 4] as row (row)}
					<div class="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 animate-pulse" aria-hidden="true">
						<div class="space-y-2 flex-1">
							<div class="h-4 w-32 rounded bg-slate-200/80"></div>
							<div class="h-3 w-24 rounded bg-slate-200/60"></div>
						</div>
						<div class="h-3.5 w-40 rounded bg-slate-200/70"></div>
						<div class="h-6 w-20 rounded-full bg-slate-200/80"></div>
						<div class="h-8 w-24 rounded-lg bg-slate-200/70"></div>
					</div>
				{/each}
			</div>
		{:else if loadError}
			<div role="alert" class="p-10 text-center space-y-3">
				<div class="w-12 h-12 rounded-full bg-rose-50 text-rose-700 flex items-center justify-center mx-auto">
					<i class="fa-solid fa-triangle-exclamation text-lg" aria-hidden="true"></i>
				</div>
				<div>
					<p class="text-sm font-semibold text-agri-ink">Unable to load applications</p>
					<p class="text-xs text-agri-muted mt-1">{loadError}</p>
				</div>
				<button
					type="button"
					onclick={loadApplications}
					class="min-h-[44px] px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green text-white text-xs font-semibold transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
				>
					<i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
					<span>Retry</span>
				</button>
			</div>
		{:else if filtered.length === 0}
			<div class="p-12 text-center">
				<div class="w-12 h-12 rounded-full bg-transparent ring-1 ring-slate-200 text-slate-500 flex items-center justify-center mx-auto mb-3">
					<i class="fa-solid fa-folder-open text-lg" aria-hidden="true"></i>
				</div>
				<p class="text-sm font-semibold text-slate-800">No applications found</p>
				<p class="text-xs text-agri-muted mt-1">Try adjusting your search query or status filter.</p>
			</div>
		{:else}
			<!-- Mobile Card View -->
			<div class="md:hidden divide-y divide-agri-border/60">
				{#each filtered as app (app.id)}
					{@const statusLabel = displayStatusLabel(app)}
					{@const allowAmend = canAmend(app)}
					{@const allowCancel = canCancel(app)}
					{@const actionCount = 1 + (allowAmend ? 1 : 0) + (allowCancel ? 1 : 0)}
					<article class="p-4 space-y-3 hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-[var(--ease-out-expo)]">
						<div class="flex items-start justify-between gap-3">
							<div class="min-w-0">
								<div class="font-semibold text-sm text-agri-ink">{app.leaveType}</div>
								<div class="text-xs text-agri-muted tabular-nums font-mono">{app.id}</div>
							</div>
							<span
								class="px-2.5 py-1 rounded-full text-xs font-semibold border shrink-0 {statusLabel === 'Pending HR'
									? 'bg-sky-50 text-brand-blue border-sky-200/80'
									: statusBadgeClass(app.status)}"
							>
								{statusLabel}
							</span>
						</div>

						<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 text-xs">
							<div>
								<span class="text-agri-muted block">Dates</span>
								<span class="font-medium text-slate-800 tabular-nums">
									{formatDate(app.startDate)}
									{#if app.startDate !== app.endDate}
										→ {formatDate(app.endDate)}
									{/if}
								</span>
							</div>
							<div class="text-right">
								<span class="text-agri-muted block">Duration</span>
								<span class="font-semibold text-agri-ink tabular-nums">
									{formatDays(app.duration)} d
									{#if app.leaveMode === 'Hourly' && app.hours}
										<span class="font-normal text-agri-muted">({app.hours}h)</span>
									{/if}
								</span>
							</div>
						</div>

						<div class="grid {actionCount === 3 ? 'grid-cols-3' : actionCount === 2 ? 'grid-cols-2' : 'grid-cols-1'} sm:flex sm:flex-wrap items-center gap-2 pt-1">
							<button
								type="button"
								onclick={() => (selectedApp = app)}
								class="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-800 text-xs font-semibold inline-flex items-center justify-center transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
							>
								Details
							</button>
							{#if allowAmend}
								<button
									type="button"
									onclick={() => openAmend(app)}
									class="min-h-[44px] px-3.5 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark active:scale-[0.98] text-white text-xs font-semibold inline-flex items-center justify-center transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
								>
									Amend
								</button>
							{/if}
							{#if allowCancel}
								<button
									type="button"
									onclick={() => {
										cancelApp = app;
										cancelReason = '';
									}}
									class="min-h-[44px] px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 active:scale-[0.98] text-rose-700 border border-rose-200/80 text-xs font-semibold inline-flex items-center justify-center transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
								>
									Cancel
								</button>
							{/if}
						</div>
					</article>
				{/each}
			</div>

			<!-- Desktop Table View -->
			<div class="hidden md:block overflow-x-auto">
				<table class="w-full text-left border-collapse">
					<thead>
						<tr class="bg-agri-bg/90 border-b border-agri-border text-[11px] font-semibold uppercase tracking-wider text-agri-muted">
							<th scope="col" class="px-5 py-3.5">Leave Type</th>
							<th scope="col" class="px-5 py-3.5">Dates</th>
							<th scope="col" class="px-5 py-3.5 text-right">Duration</th>
							<th scope="col" class="px-5 py-3.5">Status</th>
							<th scope="col" class="px-5 py-3.5">Handover</th>
							<th scope="col" class="px-5 py-3.5 text-right">Actions</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-agri-border/60 text-sm">
						{#each filtered as app (app.id)}
							{@const statusLabel = displayStatusLabel(app)}
							{@const isPendingRow = app.status === 'Pending' || statusLabel === 'Pending HR'}
							<tr class="{isPendingRow ? 'bg-brand-green-soft/35 hover:bg-brand-green-soft/60' : 'hover:bg-agri-bg/80'} transition-[background-color] duration-150 ease-[var(--ease-out-expo)]">
								<td class="px-5 py-4">
									<div class="font-semibold text-agri-ink">{app.leaveType}</div>
									<div class="text-xs text-agri-muted tabular-nums font-mono">{app.id}</div>
								</td>
								<td class="px-5 py-4 text-slate-700 whitespace-nowrap tabular-nums">
									{formatDate(app.startDate)}
									{#if app.startDate !== app.endDate}
										→ {formatDate(app.endDate)}
									{/if}
								</td>
								<td class="px-5 py-4 text-right whitespace-nowrap">
									<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-xs font-bold tabular-nums {durationChipClass(statusLabel)}">
										{formatDays(app.duration)}d{#if app.leaveMode === 'Hourly' && app.hours}<span class="font-medium opacity-80">({app.hours}h)</span>{/if}
									</span>
								</td>
								<td class="px-5 py-4 whitespace-nowrap">
									<span
										class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border {statusLabel === 'Pending HR'
											? 'bg-sky-50 text-brand-blue border-sky-200/80'
											: statusBadgeClass(app.status)}"
									>
										<i class="fa-solid {statusIconClass(statusLabel)} text-[10px]" aria-hidden="true"></i>
										<span>{statusLabel}</span>
									</span>
								</td>
								<td class="px-5 py-4 text-xs text-slate-700">
									{#if app.handoverName || app.handoverEmail}
										<div class="font-medium text-slate-800">{app.handoverName || app.handoverEmail}</div>
										<div class="text-[11px] text-agri-muted">{app.handoverStatus || 'Pending'}</div>
									{:else}
										<span class="text-agri-muted">—</span>
									{/if}
								</td>
								<td class="px-5 py-4 text-right whitespace-nowrap">
									<div class="inline-flex items-center justify-end gap-1.5">
										<button
											type="button"
											onclick={() => (selectedApp = app)}
											class="min-h-[44px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.97] text-slate-800 text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
										>
											Details
										</button>
										{#if canAmend(app)}
											<button
												type="button"
												onclick={() => openAmend(app)}
												class="min-h-[44px] px-3 py-1.5 rounded-lg bg-brand-blue hover:bg-brand-blue-dark active:scale-[0.97] text-white text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
											>
												Amend
											</button>
										{/if}
										{#if canCancel(app)}
											<button
												type="button"
												onclick={() => {
													cancelApp = app;
													cancelReason = '';
												}}
												class="min-h-[44px] px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 active:scale-[0.97] text-rose-700 border border-rose-200/80 text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
											>
												Cancel
											</button>
										{/if}
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
</section>

{#if selectedApp}
	{@const supState =
		selectedApp.status === 'Declined' && selectedApp.approvalStage !== 'pending_hr'
			? 'declined'
			: selectedApp.status === 'Approved' || selectedApp.approvalStage === 'pending_hr'
				? 'completed'
				: selectedApp.status === 'Pending'
					? 'current'
					: 'idle'}
	{@const hrState =
		selectedApp.status === 'Approved'
			? 'completed'
			: selectedApp.status === 'Declined' && selectedApp.approvalStage === 'pending_hr'
				? 'declined'
				: selectedApp.approvalStage === 'pending_hr'
					? 'current'
					: 'idle'}
	<div
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in print:hidden"
		role="dialog"
		aria-modal="true"
		aria-labelledby="details-modal-title"
		tabindex="-1"
		onclick={(e) => { if (e.target === e.currentTarget) selectedApp = null; }}
		onkeydown={(e) => { if (e.key === 'Escape') selectedApp = null; }}
	>
		<div use:focusTrap class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto animate-modal-pop">
			<header class="sticky top-0 z-10 px-4 sm:px-6 py-4 bg-white/95 backdrop-blur-sm border-b border-agri-border flex items-center justify-between gap-3">
				<div class="min-w-0">
					<h2 id="details-modal-title" class="text-base font-bold text-agri-ink truncate">{selectedApp.leaveType}</h2>
					<p class="text-xs text-agri-muted tabular-nums font-mono">{selectedApp.id}</p>
				</div>
				<div class="flex items-center gap-1.5 shrink-0">
					<button
						type="button"
						onclick={() => triggerPrint('application')}
						class="min-h-[44px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-agri-border text-agri-ink text-xs font-semibold inline-flex items-center gap-1.5 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						aria-label="Print or save leave certificate as PDF"
					>
						<i class="fa-solid fa-print text-[11px] text-brand-green-dark" aria-hidden="true"></i>
						<span>Print / PDF</span>
					</button>
					<button
						type="button"
						onclick={() => (selectedApp = null)}
						class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-agri-muted hover:text-agri-ink hover:bg-slate-100 flex items-center justify-center transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						aria-label="Close application details"
					>
						<i class="fa-solid fa-xmark" aria-hidden="true"></i>
					</button>
				</div>
			</header>
			<div class="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] divide-y divide-agri-border/75 text-sm">
				<div class="pb-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
					<div>
						<span class="text-agri-muted block mb-0.5">Dates</span>
						<strong class="text-agri-ink tabular-nums">
							{formatDate(selectedApp.startDate)} – {formatDate(selectedApp.endDate)}
						</strong>
					</div>
					<div>
						<span class="text-agri-muted block mb-0.5">Duration &amp; Status</span>
						<strong class="text-agri-ink tabular-nums">{formatDays(selectedApp.duration)} day(s) • {displayStatusLabel(selectedApp)}</strong>
					</div>
				</div>

				<div class="py-4">
					<span class="text-xs font-semibold text-agri-muted uppercase tracking-wider block mb-3">Approval Journey</span>
					<ol class="grid {selectedApp.requiresDualApproval ? 'grid-cols-3' : 'grid-cols-2'} gap-2 text-xs">
						<li class="relative flex flex-col gap-1">
							<div class="flex items-center gap-2">
								<span class="w-6 h-6 rounded-full bg-brand-green-dark text-white flex items-center justify-center shrink-0 text-[10px]" aria-hidden="true">
									<i class="fa-solid fa-check"></i>
								</span>
								<div class="h-[2px] flex-1 bg-brand-green-dark/60 rounded-full" aria-hidden="true"></div>
							</div>
							<p class="font-semibold text-agri-ink leading-tight">Submitted</p>
							<p class="text-[11px] text-agri-muted tabular-nums">{formatDate(selectedApp.dateApplied || selectedApp.createdAt)}</p>
						</li>

						<li class="relative flex flex-col gap-1">
							<div class="flex items-center gap-2">
								<span
									class="w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-[10px] {supState === 'completed'
										? 'bg-brand-green-dark text-white'
										: supState === 'declined'
											? 'bg-rose-700 text-white'
											: supState === 'current'
												? 'bg-amber-100 text-amber-900 ring-2 ring-amber-500/50'
												: 'bg-slate-200 text-agri-muted'}"
									aria-hidden="true"
								>
									<i class="fa-solid {supState === 'completed' ? 'fa-check' : supState === 'declined' ? 'fa-xmark' : 'fa-clock'}"></i>
								</span>
								{#if selectedApp.requiresDualApproval}
									<div class="h-[2px] flex-1 {supState === 'completed' ? 'bg-brand-green-dark/60' : 'bg-slate-200'} rounded-full" aria-hidden="true"></div>
								{/if}
							</div>
							<p class="font-semibold text-agri-ink leading-tight">Supervisor</p>
							<p class="text-[11px] text-agri-muted leading-snug">
								{#if supState === 'completed'}
									Endorsed{selectedApp.supervisorName ? ` · ${selectedApp.supervisorName}` : ''}
								{:else if supState === 'declined'}
									Declined
								{:else if selectedApp.status === 'Cancelled'}
									Cancelled
								{:else}
									Awaiting review
								{/if}
							</p>
						</li>

						{#if selectedApp.requiresDualApproval}
							<li class="relative flex flex-col gap-1">
								<div class="flex items-center gap-2">
									<span
										class="w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-[10px] {hrState === 'completed'
											? 'bg-brand-green-dark text-white'
											: hrState === 'declined'
												? 'bg-rose-700 text-white'
												: hrState === 'current'
													? 'bg-sky-100 text-brand-blue ring-2 ring-brand-blue/40'
													: 'bg-slate-200 text-agri-muted'}"
										aria-hidden="true"
									>
										<i class="fa-solid {hrState === 'completed' ? 'fa-check' : hrState === 'declined' ? 'fa-xmark' : 'fa-clock'}"></i>
									</span>
								</div>
								<p class="font-semibold text-agri-ink leading-tight">HR Tier-2</p>
								<p class="text-[11px] text-agri-muted leading-snug">
									{#if hrState === 'completed'}
										Finalized{selectedApp.processedBy ? ` · ${selectedApp.processedBy}` : ''}
									{:else if hrState === 'declined'}
										Declined
									{:else if hrState === 'current'}
										Pending HR review
									{:else}
										Queued next
									{/if}
								</p>
							</li>
						{/if}
					</ol>
				</div>

				<div class="py-4">
					<span class="text-xs font-semibold text-agri-muted uppercase tracking-wider block mb-1.5">Reason</span>
					<p class="text-slate-800 text-xs leading-relaxed">{selectedApp.reason}</p>
				</div>

				<div class="py-4">
					<span class="text-xs font-semibold text-agri-muted uppercase tracking-wider block mb-1.5">Deduction Breakdown</span>
					<div class="divide-y divide-agri-border/75 text-xs">
						<div class="py-2 flex items-center justify-between">
							<span class="text-agri-muted">TOIL</span>
							<strong class="tabular-nums {selectedApp.deductions.compensation > 0 ? 'text-agri-ink' : 'text-agri-muted font-medium'}">
								{selectedApp.deductions.compensation > 0 ? `${formatDays(selectedApp.deductions.compensation)} d` : '—'}
							</strong>
						</div>
						<div class="py-2 flex items-center justify-between">
							<span class="text-agri-muted">Brought Forward (BFW)</span>
							<strong class="tabular-nums {selectedApp.deductions.broughtForward > 0 ? 'text-agri-ink' : 'text-agri-muted font-medium'}">
								{selectedApp.deductions.broughtForward > 0 ? `${formatDays(selectedApp.deductions.broughtForward)} d` : '—'}
							</strong>
						</div>
						<div class="py-2 flex items-center justify-between">
							<span class="text-agri-muted">Annual</span>
							<strong class="tabular-nums {selectedApp.deductions.annual > 0 ? 'text-agri-ink' : 'text-agri-muted font-medium'}">
								{selectedApp.deductions.annual > 0 ? `${formatDays(selectedApp.deductions.annual)} d` : '—'}
							</strong>
						</div>
						<div class="py-2 flex items-center justify-between">
							<span class="text-agri-muted">Sick</span>
							<strong class="tabular-nums {selectedApp.deductions.sick > 0 ? 'text-agri-ink' : 'text-agri-muted font-medium'}">
								{selectedApp.deductions.sick > 0 ? `${formatDays(selectedApp.deductions.sick)} d` : '—'}
							</strong>
						</div>
					</div>
				</div>

				{#if selectedApp.handoverName || selectedApp.handoverEmail || selectedApp.handoverNotes || (selectedApp.handoverTasks && selectedApp.handoverTasks.length > 0)}
					<div class="py-4 space-y-2.5 text-xs">
						<span class="text-xs font-semibold text-agri-muted uppercase tracking-wider block">Handover &amp; Coverage</span>
						<div class="divide-y divide-agri-border/75">
							<div class="py-2 flex flex-wrap items-center justify-between gap-2">
								<div class="min-w-0">
									<span class="text-agri-muted block">Covering Colleague</span>
									<strong class="text-agri-ink">
										{selectedApp.handoverName || selectedApp.handoverEmail || 'Not assigned'}
									</strong>
									{#if selectedApp.handoverName && selectedApp.handoverEmail}
										<span class="text-agri-muted block text-[11px]">{selectedApp.handoverEmail}</span>
									{/if}
								</div>
								<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 {statusBadgeClass(selectedApp.handoverStatus || 'Pending')}">
									{selectedApp.handoverStatus || 'Pending'}
								</span>
							</div>

							{#if selectedApp.handoverNotes}
								<div class="py-2">
									<span class="text-agri-muted block mb-0.5">Handover Notes</span>
									<p class="text-slate-800">{selectedApp.handoverNotes}</p>
								</div>
							{/if}

							{#if selectedApp.handoverTasks && selectedApp.handoverTasks.length > 0}
								{@const completedTasks = selectedApp.handoverTasks.filter((t) => t.completed).length}
								<div class="py-2 space-y-1.5">
									<div class="flex items-center justify-between gap-2">
										<span class="text-agri-muted font-medium">Task Checklist</span>
										<span class="text-[11px] font-semibold text-brand-green-dark tabular-nums">
											{completedTasks}/{selectedApp.handoverTasks.length} completed
										</span>
									</div>
									<ul class="divide-y divide-agri-border/75">
										{#each selectedApp.handoverTasks as task (task.id)}
											<li class="flex items-start gap-2 py-1.5">
												<i
													class="{task.completed ? 'fa-solid fa-circle-check text-brand-green-dark' : 'fa-regular fa-circle text-slate-400'} mt-0.5 shrink-0"
													aria-hidden="true"
												></i>
												<span class={task.completed ? 'text-agri-muted line-through' : 'text-slate-800'}>
													{task.title}
												</span>
											</li>
										{/each}
									</ul>
								</div>
							{/if}
						</div>
					</div>
				{/if}

				{#if selectedApp.attachmentUrl}
					<div class="py-4">
						<span class="text-xs font-semibold text-agri-muted uppercase tracking-wider block mb-1.5">Supporting Document</span>
						<a
							href={selectedApp.attachmentUrl}
							target="_blank"
							rel="noopener noreferrer"
							class="min-h-[44px] px-3.5 py-2 rounded-xl bg-agri-bg hover:bg-slate-100 border border-agri-border text-emerald-800 hover:text-emerald-900 text-xs font-semibold inline-flex items-center gap-2 transition-[background-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							<i class="fa-solid fa-paperclip bg-transparent text-emerald-700 shrink-0" aria-hidden="true"></i>
							<span>View Supporting Document</span>
							<i class="fa-solid fa-arrow-up-right-from-square text-[10px] bg-transparent text-agri-muted shrink-0" aria-hidden="true"></i>
						</a>
					</div>
				{/if}

				{#if selectedApp.comment}
					<div class="pt-4">
						<span class="text-xs font-semibold text-agri-muted uppercase tracking-wider block mb-1.5">Reviewer Comment</span>
						<p class="text-slate-800 text-xs leading-relaxed">
							{selectedApp.comment}
						</p>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

{#if amendApp}
	<div
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in print:hidden"
		role="dialog"
		aria-modal="true"
		aria-labelledby="amend-modal-title"
		tabindex="-1"
		onclick={(e) => { if (e.target === e.currentTarget) amendApp = null; }}
		onkeydown={(e) => { if (e.key === 'Escape') amendApp = null; }}
	>
		<div use:focusTrap class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto animate-modal-pop">
			<header class="sticky top-0 z-10 px-4 sm:px-6 py-4 bg-white/95 backdrop-blur-sm border-b border-agri-border flex items-center justify-between gap-3">
				<h2 id="amend-modal-title" class="text-base font-bold text-agri-ink">Amend Leave Dates</h2>
				<button
					type="button"
					onclick={() => (amendApp = null)}
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-agri-muted hover:text-agri-ink hover:bg-slate-100 flex items-center justify-center transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					aria-label="Close amend modal"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</header>
			<form onsubmit={submitAmend} class="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4">
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div>
						<label for="amend-start" class="block text-xs font-semibold text-agri-muted mb-1.5">New Start Date</label>
						<input id="amend-start" type="date" bind:value={amendStart} required class="min-h-[44px] w-full min-w-0 max-w-full px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]" />
					</div>
					<div>
						<label for="amend-end" class="block text-xs font-semibold text-agri-muted mb-1.5">New End Date</label>
						<input id="amend-end" type="date" bind:value={amendEnd} min={amendStart} required class="min-h-[44px] w-full min-w-0 max-w-full px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]" />
					</div>
				</div>

				<!-- Live Amendment Impact Preview -->
				<div
					class="border-t border-b border-agri-border py-3.5 space-y-2.5 text-xs"
					aria-live="polite"
				>
					<div class="flex items-center justify-between gap-2">
						<span class="font-semibold uppercase tracking-wider text-[11px] text-agri-muted">
							Live Amendment Impact
						</span>
						{#if amendChecking}
							<span role="status" class="inline-flex items-center gap-1.5 text-[11px] text-brand-blue font-medium">
								<span class="h-2 w-12 rounded-full bg-brand-blue/25 animate-pulse" aria-hidden="true"></span>
								<span>Recalculating...</span>
							</span>
						{/if}
					</div>

					{#if amendStart && amendEnd && amendStart > amendEnd}
						<p role="alert" class="text-rose-700 font-medium flex items-start gap-2">
							<i class="fa-solid fa-circle-exclamation mt-0.5 shrink-0" aria-hidden="true"></i>
							<span>New end date must be on or after the new start date.</span>
						</p>
					{:else if amendPreviewError}
						<p role="alert" class="text-rose-700 font-medium flex items-start gap-2">
							<i class="fa-solid fa-circle-exclamation mt-0.5 shrink-0" aria-hidden="true"></i>
							<span>{amendPreviewError}</span>
						</p>
					{:else if amendPreview}
						<div class="divide-y divide-agri-border/75">
							<div class="py-1.5 flex items-center justify-between">
								<span class="text-agri-muted">Current Duration</span>
								<strong class="text-agri-ink tabular-nums">{formatDays(amendApp.duration)} d</strong>
							</div>
							<div class="py-1.5 flex items-center justify-between">
								<span class="text-agri-muted">New Duration</span>
								<strong class="text-agri-ink tabular-nums">{formatDays(amendPreview.businessDays)} d</strong>
							</div>
							<div class="py-1.5 flex items-center justify-between">
								<span class="text-agri-muted">Net Delta</span>
								{#if amendNetDelta > 0}
									<strong class="tabular-nums {amendPreview.willBorrow > 0 || !amendPreview.hasSufficientBalance ? 'text-amber-700' : 'text-brand-green-dark'}">
										+{formatDays(amendNetDelta)} d deducted
									</strong>
								{:else if amendNetDelta < 0}
									<strong class="tabular-nums text-brand-green-dark">
										-{formatDays(Math.abs(amendNetDelta))} d restored
									</strong>
								{:else}
									<strong class="tabular-nums text-slate-700">0 d date shift</strong>
								{/if}
							</div>
						</div>

						{#if amendPreview.holidaysExcluded && amendPreview.holidaysExcluded.length > 0}
							<div class="pt-2 border-t border-agri-border text-emerald-900 flex items-start gap-2">
								<i class="fa-solid fa-calendar-check text-brand-green-dark mt-0.5 shrink-0" aria-hidden="true"></i>
								<div>
									<span class="font-semibold">Gazetted holidays excluded:</span>
									<span> {amendPreview.holidaysExcluded.join(', ')}</span>
								</div>
							</div>
						{/if}

						{#if !amendPreview.hasSufficientBalance}
							<div role="alert" class="pt-2 border-t border-agri-border text-rose-800 font-medium flex items-start gap-2">
								<i class="fa-solid fa-circle-xmark text-rose-700 mt-0.5 shrink-0" aria-hidden="true"></i>
								<span>
									{amendPreview.warning || 'Insufficient leave balance for the additional days requested.'}
								</span>
							</div>
						{:else if amendPreview.warning}
							<div class="pt-2 border-t border-agri-border text-amber-900 flex items-start gap-2">
								<i class="fa-solid fa-triangle-exclamation text-amber-700 mt-0.5 shrink-0" aria-hidden="true"></i>
								<span>{amendPreview.warning}</span>
							</div>
						{/if}
					{:else if !amendChecking}
						<p class="text-agri-muted">Select valid dates to preview balance delta and blackout periods.</p>
					{/if}

					{#if amendStrictBlackout}
						<div role="alert" class="pt-2 border-t border-agri-border text-rose-800 space-y-1">
							<div class="font-semibold flex items-center gap-1.5">
								<i class="fa-solid fa-ban text-rose-700 shrink-0" aria-hidden="true"></i>
								<span>Strict Blackout Period — Amendment Blocked</span>
							</div>
							{#each amendStrictBlackouts as bp (bp.id)}
								<p class="text-[11px]">
									<strong>{bp.name}</strong> ({formatDate(bp.startDate)} – {formatDate(bp.endDate)}){bp.reason ? ` — ${bp.reason}` : ''}
								</p>
							{/each}
						</div>
					{:else if amendWarningBlackouts.length > 0}
						<div class="pt-2 border-t border-agri-border text-amber-900 space-y-1">
							<div class="font-semibold flex items-center gap-1.5">
								<i class="fa-solid fa-triangle-exclamation text-amber-700 shrink-0" aria-hidden="true"></i>
								<span>
									{isAdminOrHR && amendStrictBlackouts.length > 0
										? 'Blackout Period Overlap (HR/Admin Override Permitted)'
										: 'Blackout Period Advisory'}
								</span>
							</div>
							{#each amendWarningBlackouts as bp (bp.id)}
								<p class="text-[11px]">
									<strong>{bp.name}</strong> ({formatDate(bp.startDate)} – {formatDate(bp.endDate)}){bp.reason ? ` — ${bp.reason}` : ''}
								</p>
							{/each}
						</div>
					{/if}
				</div>

				<div>
					<label for="amend-reason" class="block text-xs font-semibold text-agri-muted mb-1.5">Reason for Amendment</label>
					<textarea id="amend-reason" rows="2" bind:value={amendReason} required class="min-h-[44px] w-full min-w-0 px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"></textarea>
				</div>
				<div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
					<button
						type="button"
						onclick={() => (amendApp = null)}
						class="min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl border border-agri-border text-xs font-semibold text-slate-700 hover:bg-agri-bg/80 active:scale-[0.98] inline-flex items-center justify-center transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
					>
						Close
					</button>
					<button
						type="submit"
						disabled={!canSaveAmend}
						class="min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark active:scale-[0.98] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center transition-[background-color,transform,opacity] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
					>
						{amending ? 'Saving...' : 'Save Amendment'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if cancelApp}
	<div
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in print:hidden"
		role="dialog"
		aria-modal="true"
		aria-labelledby="cancel-modal-title"
		tabindex="-1"
		onclick={(e) => { if (e.target === e.currentTarget) cancelApp = null; }}
		onkeydown={(e) => { if (e.key === 'Escape') cancelApp = null; }}
	>
		<div use:focusTrap class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto animate-modal-pop">
			<header class="sticky top-0 z-10 px-4 sm:px-6 py-4 bg-white/95 backdrop-blur-sm border-b border-agri-border flex items-center justify-between gap-3">
				<h2 id="cancel-modal-title" class="text-base font-bold text-agri-ink">Cancel Leave Application</h2>
				<button
					type="button"
					onclick={() => (cancelApp = null)}
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-agri-muted hover:text-agri-ink hover:bg-slate-100 flex items-center justify-center transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					aria-label="Close cancel modal"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</header>
			<form onsubmit={submitCancel} class="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4">
				<p class="text-xs text-slate-700 tabular-nums">
					Are you sure you want to cancel <strong>{cancelApp.leaveType}</strong> ({formatDate(cancelApp.startDate)} – {formatDate(cancelApp.endDate)})? Any deducted leave days will be restored.
				</p>
				<div>
					<label for="cancel-reason" class="block text-xs font-semibold text-agri-muted mb-1.5">Cancellation Reason</label>
					<textarea id="cancel-reason" rows="2" bind:value={cancelReason} required placeholder="Reason for cancelling..." class="min-h-[44px] w-full min-w-0 px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"></textarea>
				</div>
				<div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
					<button
						type="button"
						onclick={() => (cancelApp = null)}
						class="min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl border border-agri-border text-xs font-semibold text-slate-700 hover:bg-agri-bg/80 active:scale-[0.98] inline-flex items-center justify-center transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600"
					>
						Keep Application
					</button>
					<button
						type="submit"
						disabled={cancelling}
						class="min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 active:scale-[0.98] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center transition-[background-color,transform,opacity] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
					>
						{cancelling ? 'Cancelling...' : 'Confirm Cancel'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Print-Only Document: Leave Application Certificate OR Leave History Statement -->
<section class="hidden print:block bg-white text-agri-ink text-xs leading-relaxed" aria-label="Printable Leave Document">
	{#if printMode === 'application' && selectedApp}
		<div class="space-y-5">
			<!-- Corporate Header -->
			<header class="pb-4 border-b-2 border-brand-green-dark flex items-start justify-between gap-4">
				<div class="flex items-center gap-3">
					<img
						src="/images/agri-experience-logo.png"
						alt="Agri Experience Limited"
						class="h-12 w-auto object-contain"
					/>
					<div>
						<p class="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-green-dark">
							Agri Experience Limited
						</p>
						<h1 class="text-xl font-bold text-agri-ink tracking-tight">
							Leave Application Certificate
						</h1>
						<p class="text-[11px] text-agri-muted">
							Official Human Resources Leave Record
						</p>
					</div>
				</div>
				<div class="text-right tabular-nums">
					<p class="text-[10px] uppercase tracking-wider text-slate-500">Application ID</p>
					<p class="font-mono font-bold text-sm text-agri-ink">{selectedApp.id}</p>
					<p class="text-[11px] text-agri-muted mt-1">Generated: {generatedOnLabel}</p>
				</div>
			</header>

			<!-- Employee & Application Summary -->
			<div class="grid grid-cols-2 gap-4">
				<div class="p-3.5 rounded-xl border border-slate-300 space-y-1.5">
					<h2 class="text-[10px] font-bold uppercase tracking-wider text-brand-blue">Employee Details</h2>
					<dl class="space-y-1">
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Full Name</dt>
							<dd class="font-semibold text-agri-ink text-right">{selectedApp.name || user?.name || '—'}</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Email</dt>
							<dd class="font-medium text-agri-ink text-right">{selectedApp.email || user?.email || '—'}</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Department</dt>
							<dd class="font-semibold text-agri-ink text-right">{selectedApp.department || user?.department || '—'}</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Supervisor</dt>
							<dd class="font-medium text-agri-ink text-right">{selectedApp.supervisorName || user?.supervisorName || '—'}</dd>
						</div>
					</dl>
				</div>

				<div class="p-3.5 rounded-xl border border-slate-300 space-y-1.5">
					<h2 class="text-[10px] font-bold uppercase tracking-wider text-brand-green-dark">Leave Summary</h2>
					<dl class="space-y-1">
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Leave Type</dt>
							<dd class="font-semibold text-agri-ink text-right">
								{selectedApp.leaveType}{selectedApp.leaveMode === 'Hourly' ? ' (Hourly)' : ''}
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Dates</dt>
							<dd class="font-semibold text-agri-ink tabular-nums text-right">
								{formatDate(selectedApp.startDate)} – {formatDate(selectedApp.endDate)}
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Duration</dt>
							<dd class="font-semibold text-agri-ink tabular-nums text-right">
								{formatDays(selectedApp.duration)} business day(s)
								{#if selectedApp.leaveMode === 'Hourly' && selectedApp.hours}
									({selectedApp.hours}h)
								{/if}
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-agri-muted">Status</dt>
							<dd class="font-bold text-agri-ink text-right">{displayStatusLabel(selectedApp)}</dd>
						</div>
					</dl>
				</div>
			</div>

			<!-- Reason -->
			<div class="p-3.5 rounded-xl border border-slate-300">
				<h2 class="text-[10px] font-bold uppercase tracking-wider text-agri-muted mb-1">Reason for Leave</h2>
				<p class="text-agri-ink">{selectedApp.reason || '—'}</p>
			</div>

			<!-- 4-Tier Deduction Breakdown -->
			<div class="space-y-1.5">
				<h2 class="text-[10px] font-bold uppercase tracking-wider text-agri-muted">
					4-Tier Deduction Breakdown
				</h2>
				<div class="grid grid-cols-4 gap-2.5">
					<div class="p-2.5 rounded-lg border border-slate-300">
						<span class="block text-[10px] text-agri-muted">Tier 1: TOIL</span>
						<strong class="text-sm tabular-nums text-agri-ink">{selectedApp.deductions.compensation > 0 ? `${formatDays(selectedApp.deductions.compensation)} d` : '—'}</strong>
					</div>
					<div class="p-2.5 rounded-lg border border-slate-300">
						<span class="block text-[10px] text-agri-muted">Tier 2: Brought Forward</span>
						<strong class="text-sm tabular-nums text-agri-ink">{selectedApp.deductions.broughtForward > 0 ? `${formatDays(selectedApp.deductions.broughtForward)} d` : '—'}</strong>
					</div>
					<div class="p-2.5 rounded-lg border border-slate-300">
						<span class="block text-[10px] text-agri-muted">Tier 3: Annual</span>
						<strong class="text-sm tabular-nums text-agri-ink">{selectedApp.deductions.annual > 0 ? `${formatDays(selectedApp.deductions.annual)} d` : '—'}</strong>
					</div>
					<div class="p-2.5 rounded-lg border border-slate-300">
						<span class="block text-[10px] text-agri-muted">Tier 4: Sick</span>
						<strong class="text-sm tabular-nums text-agri-ink">{selectedApp.deductions.sick > 0 ? `${formatDays(selectedApp.deductions.sick)} d` : '—'}</strong>
					</div>
				</div>
			</div>

			<!-- Handover Details -->
			{#if selectedApp.handoverName || selectedApp.handoverEmail || selectedApp.handoverNotes || (selectedApp.handoverTasks && selectedApp.handoverTasks.length > 0)}
				<div class="p-3.5 rounded-xl border border-slate-300 space-y-2">
					<div class="flex items-center justify-between gap-2">
						<h2 class="text-[10px] font-bold uppercase tracking-wider text-agri-muted">Handover &amp; Coverage</h2>
						<span class="text-[11px] font-semibold text-agri-ink">
							Status: {selectedApp.handoverStatus || 'Pending'}
						</span>
					</div>
					<p>
						<strong>Covering Colleague:</strong>
						{selectedApp.handoverName || selectedApp.handoverEmail || 'Not assigned'}
						{#if selectedApp.handoverName && selectedApp.handoverEmail}
							({selectedApp.handoverEmail})
						{/if}
					</p>
					{#if selectedApp.handoverNotes}
						<p><strong>Handover Notes:</strong> {selectedApp.handoverNotes}</p>
					{/if}
					{#if selectedApp.handoverTasks && selectedApp.handoverTasks.length > 0}
						<div class="pt-1">
							<p class="font-semibold text-slate-700 mb-1">Handover Checklist:</p>
							<ul class="list-disc pl-5 space-y-0.5">
								{#each selectedApp.handoverTasks as task (task.id)}
									<li>
										[{task.completed ? 'Completed' : 'Pending'}] {task.title}
									</li>
								{/each}
							</ul>
						</div>
					{/if}
				</div>
			{/if}

			<!-- Approval Timeline -->
			<div class="p-3.5 rounded-xl border border-slate-300 space-y-2">
				<h2 class="text-[10px] font-bold uppercase tracking-wider text-agri-muted">Approval Timeline</h2>
				<ol class="space-y-1.5 list-decimal pl-5">
					<li>
						<strong>Application Submitted:</strong>
						<span class="tabular-nums">{formatDate(selectedApp.dateApplied || selectedApp.createdAt)}</span>
					</li>
					<li>
						<strong>Supervisor Review:</strong>
						{#if selectedApp.approvalStage === 'pending_hr' || selectedApp.status === 'Approved'}
							Endorsed{selectedApp.supervisorName ? ` by ${selectedApp.supervisorName}` : ''}
						{:else if selectedApp.status === 'Declined'}
							Declined
						{:else if selectedApp.status === 'Cancelled'}
							Cancelled by applicant
						{:else}
							Awaiting supervisor decision
						{/if}
					</li>
					{#if selectedApp.requiresDualApproval}
						<li>
							<strong>HR Tier-2 Endorsement:</strong>
							{#if selectedApp.status === 'Approved'}
								Finalized{selectedApp.processedBy ? ` by ${selectedApp.processedBy}` : ''}
							{:else if selectedApp.approvalStage === 'pending_hr'}
								Pending HR review
							{:else}
								Queued after supervisor endorsement
							{/if}
						</li>
					{/if}
				</ol>
			</div>

			<!-- Reviewer Comment -->
			{#if selectedApp.comment}
				<div class="p-3.5 rounded-xl border border-slate-300">
					<h2 class="text-[10px] font-bold uppercase tracking-wider text-agri-muted mb-1">Reviewer Comment</h2>
					<p class="text-agri-ink">{selectedApp.comment}</p>
				</div>
			{/if}

			<!-- Formal Signature Lines -->
			<div class="pt-8 grid grid-cols-3 gap-6">
				<div class="space-y-1.5">
					<div class="h-10 border-b border-slate-400"></div>
					<p class="font-semibold text-agri-ink">Employee Signature</p>
					<p class="text-[11px] text-agri-muted">Name: {selectedApp.name || user?.name || '____________________'}</p>
					<p class="text-[11px] text-agri-muted">Date: _____________________</p>
				</div>
				<div class="space-y-1.5">
					<div class="h-10 border-b border-slate-400"></div>
					<p class="font-semibold text-agri-ink">Supervisor Signature</p>
					<p class="text-[11px] text-agri-muted">Name: {selectedApp.supervisorName || user?.supervisorName || '____________________'}</p>
					<p class="text-[11px] text-agri-muted">Date: _____________________</p>
				</div>
				<div class="space-y-1.5">
					<div class="h-10 border-b border-slate-400"></div>
					<p class="font-semibold text-agri-ink">HR / Admin Verification</p>
					<p class="text-[11px] text-agri-muted">Name: {selectedApp.processedBy || '____________________'}</p>
					<p class="text-[11px] text-agri-muted">Date: _____________________</p>
				</div>
			</div>
		</div>
	{:else}
		<div class="space-y-5">
			<!-- Corporate Statement Header -->
			<header class="pb-4 border-b-2 border-brand-green-dark flex items-start justify-between gap-4">
				<div class="flex items-center gap-3">
					<img
						src="/images/agri-experience-logo.png"
						alt="Agri Experience Limited"
						class="h-12 w-auto object-contain"
					/>
					<div>
						<p class="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-green-dark">
							Agri Experience Limited
						</p>
						<h1 class="text-xl font-bold text-agri-ink tracking-tight">
							Leave History Statement
						</h1>
						<p class="text-[11px] text-agri-muted">
							Filter: {statusFilter}{searchQuery.trim() ? ` • Search: "${searchQuery.trim()}"` : ''}
						</p>
					</div>
				</div>
				<div class="text-right tabular-nums shrink-0">
					<p class="text-[10px] uppercase tracking-wider text-slate-500">Generated</p>
					<p class="font-semibold text-agri-ink">{generatedOnLabel}</p>
					<p class="text-[11px] text-agri-muted mt-0.5 whitespace-nowrap">
						{filtered.length} {filtered.length === 1 ? 'record' : 'records'} • {formatDays(statementApprovedTotals.annual)}d Annual • {formatDays(statementApprovedTotals.sick)}d Sick{#if statementApprovedTotals.other > 0} • {formatDays(statementApprovedTotals.other)}d Other{/if}
					</p>
				</div>
			</header>

			<!-- Employee & Segregated Approved Totals Bar -->
			<div class="grid {statementApprovedTotals.other > 0 ? 'grid-cols-6' : 'grid-cols-5'} gap-3 p-3.5 rounded-xl border border-slate-300 bg-slate-50/50 print-avoid-break">
				<div class="min-w-0">
					<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Employee</span>
					<strong class="text-agri-ink block truncate mt-0.5">{user?.name || '—'}</strong>
				</div>
				<div class="min-w-0">
					<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Email</span>
					<strong class="text-agri-ink block truncate mt-0.5">{user?.email || '—'}</strong>
				</div>
				<div class="min-w-0">
					<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Department</span>
					<strong class="text-agri-ink block truncate mt-0.5">{user?.department || '—'}</strong>
				</div>
				<div class="text-right tabular-nums">
					<span class="block text-[10px] font-semibold uppercase tracking-wider text-brand-green-dark">Total Annual</span>
					<strong class="text-agri-ink block mt-0.5">
						{formatDays(statementApprovedTotals.annual)} {statementApprovedTotals.annual === 1 ? 'day' : 'days'}
					</strong>
				</div>
				<div class="text-right tabular-nums">
					<span class="block text-[10px] font-semibold uppercase tracking-wider text-brand-blue">Total Sick</span>
					<strong class="text-agri-ink block mt-0.5">
						{formatDays(statementApprovedTotals.sick)} {statementApprovedTotals.sick === 1 ? 'day' : 'days'}
					</strong>
				</div>
				{#if statementApprovedTotals.other > 0}
					<div class="text-right tabular-nums">
						<span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-600">Total Other</span>
						<strong class="text-agri-ink block mt-0.5">
							{formatDays(statementApprovedTotals.other)} {statementApprovedTotals.other === 1 ? 'day' : 'days'}
						</strong>
					</div>
				{/if}
			</div>

			<!-- Statement Table -->
			<table class="w-full text-left border-collapse border border-slate-300">
				<thead>
					<tr class="bg-slate-100 border-b border-slate-300 text-[10px] font-bold uppercase tracking-wider text-slate-700">
						<th scope="col" class="px-2.5 py-2 border-r border-agri-border">ID</th>
						<th scope="col" class="px-2.5 py-2 border-r border-agri-border">Leave Type</th>
						<th scope="col" class="px-2.5 py-2 border-r border-agri-border">Dates</th>
						<th scope="col" class="px-2.5 py-2 border-r border-agri-border text-right">Duration</th>
						<th scope="col" class="px-2.5 py-2 border-r border-agri-border">Status</th>
						<th scope="col" class="px-2.5 py-2 border-r border-agri-border">Handover</th>
						<th scope="col" class="px-2.5 py-2">Applied</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-agri-border/75">
					{#each filtered as app (app.id)}
						<tr>
							<td class="px-2.5 py-2 border-r border-agri-border font-mono text-[10px] tabular-nums whitespace-nowrap">
								{app.id}
							</td>
							<td class="px-2.5 py-2 border-r border-agri-border font-semibold text-agri-ink whitespace-nowrap">
								{app.leaveType}
							</td>
							<td class="px-2.5 py-2 border-r border-agri-border tabular-nums whitespace-nowrap">
								{formatDate(app.startDate)}{app.startDate !== app.endDate ? ` – ${formatDate(app.endDate)}` : ''}
							</td>
							<td class="px-2.5 py-2 border-r border-agri-border text-right font-semibold tabular-nums whitespace-nowrap">
								{formatDays(app.duration)} {Number(app.duration) === 1 ? 'day' : 'days'}{app.leaveMode === 'Hourly' && app.hours ? ` (${app.hours}h)` : ''}
							</td>
							<td class="px-2.5 py-2 border-r border-agri-border font-semibold whitespace-nowrap">
								{displayStatusLabel(app)}
							</td>
							<td class="px-2.5 py-2 border-r border-agri-border">
								{app.handoverName || app.handoverEmail || '—'}
							</td>
							<td class="px-2.5 py-2 tabular-nums whitespace-nowrap">
								{formatDate(app.dateApplied || app.createdAt)}
							</td>
						</tr>
					{/each}
				</tbody>
				<tfoot>
					<tr class="bg-slate-100 border-t-2 border-slate-400 font-bold text-agri-ink">
						<td colspan="3" class="px-2.5 py-2 border-r border-agri-border text-[11px]">
							Total Approved Annual Leave
						</td>
						<td class="px-2.5 py-2 border-r border-agri-border text-right tabular-nums whitespace-nowrap">
							{formatDays(statementApprovedTotals.annual)} {statementApprovedTotals.annual === 1 ? 'day' : 'days'}
						</td>
						<td colspan="3" class="px-2.5 py-2"></td>
					</tr>
					<tr class="bg-slate-50 border-t border-slate-300 font-bold text-agri-ink">
						<td colspan="3" class="px-2.5 py-2 border-r border-agri-border text-[11px]">
							Total Approved Sick Leave
						</td>
						<td class="px-2.5 py-2 border-r border-agri-border text-right tabular-nums whitespace-nowrap">
							{formatDays(statementApprovedTotals.sick)} {statementApprovedTotals.sick === 1 ? 'day' : 'days'}
						</td>
						<td colspan="3" class="px-2.5 py-2"></td>
					</tr>
					{#if statementApprovedTotals.other > 0}
						<tr class="bg-slate-50 border-t border-slate-300 font-bold text-agri-ink">
							<td colspan="3" class="px-2.5 py-2 border-r border-agri-border text-[11px]">
								Total Approved Other Leave
							</td>
							<td class="px-2.5 py-2 border-r border-agri-border text-right tabular-nums whitespace-nowrap">
								{formatDays(statementApprovedTotals.other)} {statementApprovedTotals.other === 1 ? 'day' : 'days'}
							</td>
							<td colspan="3" class="px-2.5 py-2"></td>
						</tr>
					{/if}
				</tfoot>
			</table>

			<footer class="pt-3 border-t border-agri-border flex items-center justify-between text-[10px] text-slate-500">
				<span>AgriLeave — Agri Experience Limited Leave Management System</span>
				<span>Printed on {generatedOnLabel}</span>
			</footer>
		</div>
	{/if}
</section>
