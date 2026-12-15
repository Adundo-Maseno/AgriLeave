<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type CompensationClaim, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass, statusIconClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let handovers = $state<LeaveApplication[]>([]);
	let claims = $state<CompensationClaim[]>([]);
	let pendingTeamClaims = $state<CompensationClaim[]>([]);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let respondingHandoverId = $state<string | null>(null);
	let decidingClaimId = $state<string | null>(null);

	let dateWorked = $state('');
	let hoursWorked = $state<number>(8);
	let location = $state('');
	let reason = $state('');
	let submittingClaim = $state(false);

	const user = $derived(appState.bootstrap?.user);
	const config = $derived(appState.bootstrap?.dashboard?.config);
	const compensationEnabled = $derived(config?.feature_compensation_leave !== 'false');
	const handoverTasksEnabled = $derived(config?.feature_handover_tasks !== 'false');
	const isSupervisorOrAbove = $derived(
		['supervisor', 'hr', 'admin'].includes((user?.role || '').toLowerCase())
	);
	const workingHoursPerDay = $derived(user?.workingHoursPerDay || 8);
	const estimatedDays = $derived(hoursWorked > 0 ? Number((hoursWorked / workingHoursPerDay).toFixed(3)) : 0);

	async function loadData() {
		loading = true;
		loadError = null;
		try {
			const canReviewClaims = ['supervisor', 'hr', 'admin'].includes(
				(appState.bootstrap?.user?.role || '').toLowerCase()
			);
			const toilEnabled = appState.bootstrap?.dashboard?.config?.feature_compensation_leave !== 'false';
			const [h, mine, pending] = await Promise.all([
				api.getHandovers(),
				toilEnabled ? api.getCompensationClaims('mine') : Promise.resolve([]),
				toilEnabled && canReviewClaims ? api.getCompensationClaims('pending') : Promise.resolve([])
			]);
			handovers = h;
			claims = mine;
			pendingTeamClaims = pending.filter((c) => c.email !== appState.bootstrap?.user?.email);
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Failed to load handover and TOIL data.';
		} finally {
			loading = false;
		}
	}

	onMount(loadData);

	async function refreshBootstrap() {
		try {
			appState.bootstrap = await api.getBootstrap();
		} catch {
			// non-fatal background sync
		}
	}

	async function respondHandover(appId: string, status: 'Accepted' | 'Declined') {
		if (respondingHandoverId) return;
		respondingHandoverId = appId;
		try {
			await api.respondToHandover(appId, status);
			notifySuccess(`Handover request ${status.toLowerCase()}.`);
			await Promise.all([loadData(), refreshBootstrap()]);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to respond to handover.');
		} finally {
			respondingHandoverId = null;
		}
	}

	async function toggleTask(appId: string, taskId: string, completed: boolean) {
		try {
			const res = await api.toggleHandoverTask(appId, taskId, completed);
			handovers = handovers.map((h) =>
				h.id === appId ? { ...h, handoverTasks: res.handoverTasks } : h
			);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to update task.');
		}
	}

	async function submitClaim(e: SubmitEvent) {
		e.preventDefault();
		submittingClaim = true;
		try {
			await api.submitCompensationClaim({
				dateWorked,
				hoursWorked,
				reason: reason.trim(),
				location: location.trim() || undefined
			});
			notifySuccess('Compensation (TOIL) claim submitted.');
			dateWorked = '';
			hoursWorked = 8;
			location = '';
			reason = '';
			await Promise.all([loadData(), refreshBootstrap()]);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to submit TOIL claim.');
		} finally {
			submittingClaim = false;
		}
	}

	async function decideClaim(claimId: string, decision: 'Approved' | 'Declined') {
		if (decidingClaimId) return;
		decidingClaimId = claimId;
		try {
			await api.processCompensationClaim(claimId, decision);
			notifySuccess(`Claim ${decision.toLowerCase()}.`);
			await Promise.all([loadData(), refreshBootstrap()]);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to process claim.');
		} finally {
			decidingClaimId = null;
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Page Header -->
	<section
		aria-labelledby="handover-page-heading"
		class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex items-start gap-3"
	>
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
			<i class="fa-solid fa-handshake text-lg"></i>
		</span>
		<div>
			<h1 id="handover-page-heading" class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-agri-ink text-balance">
				{compensationEnabled ? 'Handover Requests & TOIL Claims' : 'Handover Requests'}
			</h1>
			<p class="text-sm text-agri-muted text-pretty mt-0.5">
				{compensationEnabled
					? 'Manage colleague coverage requests, track handover tasks, and claim Time Off In Lieu.'
					: 'Manage colleague coverage requests and track handover tasks.'}
			</p>
		</div>
	</section>

	{#if loadError}
		<div
			role="alert"
			class="bg-rose-50 border border-rose-200/90 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-sm text-rose-900"
		>
			<div class="flex items-start gap-3">
				<i class="fa-solid fa-circle-exclamation text-rose-700 mt-0.5 shrink-0" aria-hidden="true"></i>
				<div>
					<p class="font-semibold">Unable to load handover data</p>
					<p class="text-xs text-rose-800 mt-0.5">{loadError}</p>
				</div>
			</div>
			<button
				type="button"
				onclick={loadData}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer shrink-0 transition-[background-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
			>
				Retry
			</button>
		</div>
	{/if}

	<!-- Two-Section Structured Layout -->
	<div class="grid grid-cols-1 {compensationEnabled ? 'lg:grid-cols-2' : ''} gap-6 items-start">
		<!-- Section 1: Incoming Handover Coverage -->
		<section
			aria-labelledby="incoming-handovers-heading"
			class="glass-panel rounded-2xl overflow-hidden"
		>
			<div class="px-4 sm:px-6 py-4 bg-white/60 border-b border-agri-border flex items-center justify-between gap-3">
				<div class="flex items-center gap-2.5">
					<span class="text-brand-blue bg-transparent shrink-0" aria-hidden="true">
						<i class="fa-solid fa-people-carry-box text-sm"></i>
					</span>
					<h2 id="incoming-handovers-heading" class="text-sm font-bold text-agri-ink text-balance">
						Incoming Handover Coverage
					</h2>
				</div>
				<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums">
					{handovers.length}
				</span>
			</div>

			{#if loading}
				<div role="status" aria-live="polite" class="divide-y divide-agri-border/75">
					<span class="sr-only">Loading handovers...</span>
					{#each [0, 1, 2] as row (row)}
						<div class="p-4 sm:p-5 space-y-2.5 animate-pulse" aria-hidden="true">
							<div class="flex items-start justify-between gap-3">
								<div class="space-y-2 flex-1">
									<div class="h-4 w-40 rounded bg-slate-200/80"></div>
									<div class="h-3 w-52 rounded bg-slate-200/60"></div>
								</div>
								<div class="h-6 w-20 rounded-full bg-slate-200/75"></div>
							</div>
							<div class="h-3 w-3/4 rounded bg-slate-200/60"></div>
						</div>
					{/each}
				</div>
			{:else if loadError}
				<div class="p-8 text-center text-xs text-agri-muted">
					Incoming coverage requests could not be loaded. Use Retry above to try again.
				</div>
			{:else if handovers.length === 0}
				<div class="p-10 text-center text-sm text-agri-muted">
					<p class="font-semibold text-slate-800">No incoming coverage requests</p>
					<p class="text-xs text-agri-muted mt-0.5 text-pretty">Handover requests assigned to you will appear here.</p>
				</div>
			{:else}
				<div class="divide-y divide-agri-border/75">
					{#each handovers as h (h.id)}
						<article class="p-4 sm:p-5 space-y-3.5 hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
							<div class="flex items-start justify-between gap-3">
								<div class="space-y-1 min-w-0">
									<p class="font-bold text-sm text-agri-ink">
										{h.name} <span class="font-medium text-agri-muted">({h.department})</span>
									</p>
									<p class="text-xs text-agri-muted tabular-nums">
										<span class="font-semibold text-slate-800">{h.leaveType}</span>
										<span class="text-slate-400 mx-1.5" aria-hidden="true">•</span>
										{formatDate(h.startDate)} → {formatDate(h.endDate)}
									</p>
									{#if h.handoverNotes}
										<p class="text-xs text-slate-700 mt-2 bg-agri-bg/90 p-3 rounded-xl border border-agri-border text-pretty">
											{h.handoverNotes}
										</p>
									{/if}
								</div>
								<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border shrink-0 {statusBadgeClass(h.handoverStatus || 'Pending')}">
									<i class="fa-solid {statusIconClass(h.handoverStatus || 'Pending')} text-[10px]" aria-hidden="true"></i>
									<span>{h.handoverStatus || 'Pending'}</span>
								</span>
							</div>

							{#if handoverTasksEnabled && h.handoverTasks && h.handoverTasks.length > 0}
								<div class="space-y-1.5 pt-1">
									<p class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Task Checklist</p>
									<div class="space-y-1.5">
										{#each h.handoverTasks as task (task.id)}
											<label class="flex items-center gap-2.5 min-h-[44px] px-3 py-2 rounded-lg border border-agri-border bg-agri-bg/50 hover:bg-slate-100/70 text-xs text-slate-800 cursor-pointer transition-[background-color] duration-150 ease-out">
												<input
													type="checkbox"
													checked={task.completed}
													onchange={(e) => toggleTask(h.id, task.id, e.currentTarget.checked)}
													class="w-4 h-4 rounded border-slate-300 text-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue cursor-pointer"
												/>
												<span class="transition-[color] duration-150 ease-out {task.completed ? 'line-through text-agri-muted' : 'text-slate-800'}">{task.title}</span>
											</label>
										{/each}
									</div>
								</div>
							{/if}

							{#if !h.handoverStatus || h.handoverStatus.toLowerCase() === 'pending'}
								<div class="flex flex-wrap items-center gap-2 pt-1 w-full sm:w-auto">
									<button
										type="button"
										disabled={respondingHandoverId === h.id}
										onclick={() => respondHandover(h.id, 'Accepted')}
										class="min-h-[44px] px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue inline-flex items-center gap-1.5"
									>
										<i class="fa-solid {respondingHandoverId === h.id ? 'fa-circle-notch fa-spin' : 'fa-check'}" aria-hidden="true"></i>
										<span>{respondingHandoverId === h.id ? 'Saving...' : 'Accept Coverage'}</span>
									</button>
									<button
										type="button"
										disabled={respondingHandoverId === h.id}
										onclick={() => respondHandover(h.id, 'Declined')}
										class="min-h-[44px] px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-50 border border-rose-200/90 text-rose-800 text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
									>
										Decline
									</button>
								</div>
							{/if}
						</article>
					{/each}
				</div>
			{/if}
		</section>

		<!-- Section 2: TOIL / Compensation Claims -->
		{#if compensationEnabled}
		<div class="space-y-6">
			<section
				aria-labelledby="toil-form-heading"
				class="glass-panel rounded-2xl p-4 sm:p-6 space-y-4"
			>
				<div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
					<div class="flex items-start gap-2.5">
						<span class="mt-0.5 text-amber-700 bg-transparent shrink-0" aria-hidden="true">
							<i class="fa-solid fa-clock-rotate-left text-sm"></i>
						</span>
						<div>
							<h2 id="toil-form-heading" class="text-sm font-bold text-agri-ink text-balance">
								Submit Compensation (TOIL) Claim
							</h2>
							<p class="text-xs text-agri-muted text-pretty mt-0.5">
								Claim time worked on weekends or gazetted holidays.
							</p>
						</div>
					</div>
					<span class="px-3 py-1.5 rounded-xl bg-sky-50 text-brand-blue border border-sky-200/80 text-xs font-bold tabular-nums shrink-0 self-start">
						{estimatedDays <= 0 ? '—' : `+${formatDays(estimatedDays, 3)} ${estimatedDays === 1 ? 'Day' : 'Days'}`}
					</span>
				</div>

				<form onsubmit={submitClaim} class="space-y-3.5">
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
						<div>
							<label for="toil-date" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
								Date Worked
							</label>
							<input
								id="toil-date"
								type="date"
								bind:value={dateWorked}
								required
								class="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
							/>
						</div>
						<div>
							<label for="toil-hours" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
								Hours Worked
							</label>
							<input
								id="toil-hours"
								type="number"
								min="1"
								max="24"
								step="0.5"
								bind:value={hoursWorked}
								required
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
							/>
						</div>
					</div>
					<div>
						<label for="toil-location" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
							Location / Project
						</label>
						<input
							id="toil-location"
							type="text"
							bind:value={location}
							placeholder="e.g. Field Site / Nairobi Office"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
						/>
					</div>
					<div>
						<label for="toil-reason" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
							Work Description
						</label>
						<textarea
							id="toil-reason"
							rows="2"
							bind:value={reason}
							required
							placeholder="Describe the overtime or weekend duty..."
							class="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
						></textarea>
					</div>
					<button
						type="submit"
						disabled={submittingClaim}
						class="w-full min-h-[44px] py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						{submittingClaim ? 'Submitting...' : 'Submit TOIL Claim'}
					</button>
				</form>
			</section>

			{#if isSupervisorOrAbove}
				<section
					aria-labelledby="team-toil-claims-heading"
					class="glass-panel rounded-2xl overflow-hidden"
				>
					<div class="px-4 sm:px-6 py-4 bg-white/60 border-b border-agri-border flex items-center justify-between gap-3">
						<div class="flex items-center gap-2.5">
							<span class="text-brand-blue bg-transparent shrink-0" aria-hidden="true">
								<i class="fa-solid fa-user-check text-sm"></i>
							</span>
							<h2 id="team-toil-claims-heading" class="text-sm font-bold text-agri-ink text-balance">
								Team Pending TOIL Claims
							</h2>
						</div>
						<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums">
							{pendingTeamClaims.length}
						</span>
					</div>
					{#if loading}
						<div role="status" aria-live="polite" class="divide-y divide-agri-border/75">
							<span class="sr-only">Loading pending team TOIL claims...</span>
							{#each [0, 1] as row (row)}
								<div class="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 animate-pulse" aria-hidden="true">
									<div class="space-y-1.5 flex-1">
										<div class="h-3.5 w-44 rounded bg-slate-200/80"></div>
										<div class="h-3 w-56 rounded bg-slate-200/60"></div>
									</div>
									<div class="h-8 w-24 rounded-lg bg-slate-200/70"></div>
								</div>
							{/each}
						</div>
					{:else if loadError}
						<div class="p-8 text-center text-xs text-agri-muted">
							Team TOIL claims could not be loaded. Use Retry above to try again.
						</div>
					{:else if pendingTeamClaims.length === 0}
						<div class="p-8 text-center text-xs text-agri-muted">No pending team TOIL claims awaiting review.</div>
					{:else}
						<div class="divide-y divide-agri-border/75 max-h-96 overflow-y-auto">
							{#each pendingTeamClaims as c (c.claimId)}
								<article class="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
									<div class="space-y-1 min-w-0">
										<p class="font-semibold text-agri-ink tabular-nums">
											{c.name}
											{#if c.department}
												<span class="font-medium text-agri-muted">({c.department})</span>
											{/if}
											<span class="text-slate-400 mx-1" aria-hidden="true">•</span>
											{formatDate(c.dateWorked)}
											<span class="text-brand-blue font-bold ml-1">({formatDays(c.daysEarned)}d)</span>
										</p>
										<p class="text-agri-muted text-pretty line-clamp-2">{c.reason}</p>
									</div>
									<div class="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
										<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold border {statusBadgeClass(c.status)}">
											<i class="fa-solid {statusIconClass(c.status)} text-[9px]" aria-hidden="true"></i>
											<span>{c.status}</span>
										</span>
										<button
											type="button"
											disabled={decidingClaimId === c.claimId}
											onclick={() => decideClaim(c.claimId, 'Approved')}
											class="min-h-[44px] px-3.5 py-2 rounded-lg bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
										>
											{decidingClaimId === c.claimId ? 'Saving...' : 'Approve'}
										</button>
										<button
											type="button"
											disabled={decidingClaimId === c.claimId}
											onclick={() => decideClaim(c.claimId, 'Declined')}
											class="min-h-[44px] px-3.5 py-2 rounded-lg bg-status-rejected-text hover:opacity-90 disabled:opacity-50 text-white font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
										>
											Decline
										</button>
									</div>
								</article>
							{/each}
						</div>
					{/if}
				</section>
			{/if}

			<section
				aria-labelledby="toil-claims-heading"
				class="glass-panel rounded-2xl overflow-hidden"
			>
				<div class="px-4 sm:px-6 py-4 bg-white/60 border-b border-agri-border flex items-center justify-between">
					<h2 id="toil-claims-heading" class="text-sm font-bold text-agri-ink text-balance">My TOIL Claims</h2>
					<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums">
						{claims.length}
					</span>
				</div>
				{#if loading}
					<div role="status" aria-live="polite" class="divide-y divide-agri-border/75">
						<span class="sr-only">Loading your TOIL claims...</span>
						{#each [0, 1] as row (row)}
							<div class="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 animate-pulse" aria-hidden="true">
								<div class="space-y-1.5 flex-1">
									<div class="h-3.5 w-40 rounded bg-slate-200/80"></div>
									<div class="h-3 w-52 rounded bg-slate-200/60"></div>
								</div>
								<div class="h-6 w-16 rounded-full bg-slate-200/75"></div>
							</div>
						{/each}
					</div>
				{:else if loadError}
					<div class="p-8 text-center text-xs text-agri-muted">
						Your TOIL claims could not be loaded. Use Retry above to try again.
					</div>
				{:else if claims.length === 0}
					<div class="p-8 text-center text-xs text-agri-muted">No compensation claims submitted yet.</div>
				{:else}
					<div class="divide-y divide-agri-border/75 max-h-96 overflow-y-auto">
						{#each claims as c (c.claimId)}
							<article class="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
								<div class="space-y-1 min-w-0">
									<p class="font-semibold text-agri-ink tabular-nums">
										{c.name} <span class="text-slate-400" aria-hidden="true">•</span> {formatDate(c.dateWorked)}
										<span class="text-brand-blue font-bold ml-1">({formatDays(c.daysEarned)}d)</span>
									</p>
									<p class="text-agri-muted text-pretty line-clamp-2">{c.reason}</p>
								</div>
								<div class="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
									<span class="px-2.5 py-0.5 rounded-full font-semibold border {statusBadgeClass(c.status)}">
										{c.status}
									</span>
									{#if isSupervisorOrAbove && c.status === 'Pending' && c.email !== user?.email}
										<button
											type="button"
											disabled={decidingClaimId === c.claimId}
											onclick={() => decideClaim(c.claimId, 'Approved')}
											class="min-h-[44px] px-3.5 py-2 rounded-lg bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
										>
											{decidingClaimId === c.claimId ? 'Saving...' : 'Approve'}
										</button>
										<button
											type="button"
											disabled={decidingClaimId === c.claimId}
											onclick={() => decideClaim(c.claimId, 'Declined')}
											class="min-h-[44px] px-3.5 py-2 rounded-lg bg-status-rejected-text hover:opacity-90 disabled:opacity-50 text-white font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
										>
											Decline
										</button>
									{/if}
								</div>
							</article>
						{/each}
					</div>
				{/if}
			</section>
		</div>
		{/if}
	</div>
</div>
