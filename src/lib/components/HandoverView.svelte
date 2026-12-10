<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type CompensationClaim, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let handovers = $state<LeaveApplication[]>([]);
	let claims = $state<CompensationClaim[]>([]);
	let pendingTeamClaims = $state<CompensationClaim[]>([]);
	let loading = $state(true);

	let dateWorked = $state('');
	let hoursWorked = $state<number>(8);
	let location = $state('');
	let reason = $state('');
	let submittingClaim = $state(false);

	const user = $derived(appState.bootstrap?.user);
	const isSupervisorOrAbove = $derived(
		['supervisor', 'hr', 'admin'].includes((user?.role || '').toLowerCase())
	);
	const workingHoursPerDay = $derived(user?.workingHoursPerDay || 8);
	const estimatedDays = $derived(hoursWorked > 0 ? Number((hoursWorked / workingHoursPerDay).toFixed(3)) : 0);

	async function loadData() {
		loading = true;
		try {
			const canReviewClaims = ['supervisor', 'hr', 'admin'].includes(
				(appState.bootstrap?.user?.role || '').toLowerCase()
			);
			const [h, mine, pending] = await Promise.all([
				api.getHandovers(),
				api.getCompensationClaims('mine'),
				canReviewClaims ? api.getCompensationClaims('pending') : Promise.resolve([])
			]);
			handovers = h;
			claims = mine;
			pendingTeamClaims = pending.filter((c) => c.email !== appState.bootstrap?.user?.email);
		} catch {
			// handled by apiFetch
		} finally {
			loading = false;
		}
	}

	onMount(loadData);

	async function respondHandover(appId: string, status: 'Accepted' | 'Declined') {
		try {
			await api.respondToHandover(appId, status);
			notifySuccess(`Handover request ${status.toLowerCase()}.`);
			await loadData();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to respond to handover.');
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
			await loadData();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to submit TOIL claim.');
		} finally {
			submittingClaim = false;
		}
	}

	async function decideClaim(claimId: string, decision: 'Approved' | 'Declined') {
		try {
			await api.processCompensationClaim(claimId, decision);
			notifySuccess(`Claim ${decision.toLowerCase()}.`);
			await loadData();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to process claim.');
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Page Header -->
	<section
		aria-labelledby="handover-page-heading"
		class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-6 shadow-xs flex items-start gap-3"
	>
		<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
			<i class="fa-solid fa-handshake text-lg"></i>
		</span>
		<div>
			<h1 id="handover-page-heading" class="text-xl font-bold tracking-tight text-slate-900 text-balance">
				Handover Requests &amp; TOIL Claims
			</h1>
			<p class="text-sm text-slate-600 text-pretty mt-0.5">
				Manage colleague coverage requests, track handover tasks, and claim Time Off In Lieu.
			</p>
		</div>
	</section>

	<!-- Two-Section Structured Layout -->
	<div class="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
		<!-- Section 1: Incoming Handover Coverage -->
		<section
			aria-labelledby="incoming-handovers-heading"
			class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden"
		>
			<div class="shade-card-blue px-6 py-4 border-b border-slate-200/70 flex items-center justify-between gap-3">
				<div class="flex items-center gap-2.5">
					<span class="text-[#0b5f9e] bg-transparent shrink-0" aria-hidden="true">
						<i class="fa-solid fa-people-carry-box text-sm"></i>
					</span>
					<h2 id="incoming-handovers-heading" class="text-sm font-bold text-slate-900 text-balance">
						Incoming Handover Coverage
					</h2>
				</div>
				<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums">
					{handovers.length}
				</span>
			</div>

			{#if loading}
				<div class="p-10 text-center text-sm text-slate-600" role="status" aria-live="polite">
					<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-700" aria-hidden="true"></i>Loading handovers...
				</div>
			{:else if handovers.length === 0}
				<div class="p-10 text-center text-sm text-slate-600">
					<p class="font-semibold text-slate-800">No incoming coverage requests</p>
					<p class="text-xs text-slate-600 mt-0.5 text-pretty">Handover requests assigned to you will appear here.</p>
				</div>
			{:else}
				<div class="divide-y divide-slate-200/60">
					{#each handovers as h (h.id)}
						<article class="p-5 space-y-3.5 hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
							<div class="flex items-start justify-between gap-3">
								<div class="space-y-1 min-w-0">
									<p class="font-bold text-sm text-slate-900">
										{h.name} <span class="font-medium text-slate-600">({h.department})</span>
									</p>
									<p class="text-xs text-slate-600 tabular-nums">
										<span class="font-semibold text-slate-800">{h.leaveType}</span>
										<span class="text-slate-400 mx-1.5" aria-hidden="true">•</span>
										{formatDate(h.startDate)} → {formatDate(h.endDate)}
									</p>
									{#if h.handoverNotes}
										<p class="text-xs text-slate-700 mt-2 bg-slate-50/90 p-3 rounded-xl border border-slate-200/70 text-pretty">
											{h.handoverNotes}
										</p>
									{/if}
								</div>
								<span class="px-2.5 py-1 rounded-full text-xs font-semibold border shrink-0 {statusBadgeClass(h.handoverStatus || 'Pending')}">
									{h.handoverStatus || 'Pending'}
								</span>
							</div>

							{#if h.handoverTasks && h.handoverTasks.length > 0}
								<div class="space-y-1.5 pt-1">
									<p class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Task Checklist</p>
									<div class="space-y-1.5">
										{#each h.handoverTasks as task (task.id)}
											<label class="flex items-center gap-2.5 min-h-[40px] px-3 py-2 rounded-lg border border-slate-200/70 bg-slate-50/50 hover:bg-slate-100/70 text-xs text-slate-800 cursor-pointer transition-[background-color] duration-150 ease-out">
												<input
													type="checkbox"
													checked={task.completed}
													onchange={(e) => toggleTask(h.id, task.id, e.currentTarget.checked)}
													class="w-4 h-4 rounded border-slate-300 text-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 cursor-pointer"
												/>
												<span class="transition-[color] duration-150 ease-out {task.completed ? 'line-through text-slate-500' : 'text-slate-800'}">{task.title}</span>
											</label>
										{/each}
									</div>
								</div>
							{/if}

							{#if !h.handoverStatus || h.handoverStatus.toLowerCase() === 'pending'}
								<div class="flex flex-wrap items-center gap-2 pt-1">
									<button
										type="button"
										onclick={() => respondHandover(h.id, 'Accepted')}
										class="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 inline-flex items-center gap-1.5"
									>
										<i class="fa-solid fa-check" aria-hidden="true"></i>
										<span>Accept Coverage</span>
									</button>
									<button
										type="button"
										onclick={() => respondHandover(h.id, 'Declined')}
										class="min-h-[44px] px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200/90 text-rose-800 text-xs font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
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
		<div class="space-y-6">
			<section
				aria-labelledby="toil-form-heading"
				class="bg-white shade-card-amber rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4"
			>
				<div class="flex items-start justify-between gap-3">
					<div class="flex items-start gap-2.5">
						<span class="mt-0.5 text-amber-700 bg-transparent shrink-0" aria-hidden="true">
							<i class="fa-solid fa-clock-rotate-left text-sm"></i>
						</span>
						<div>
							<h2 id="toil-form-heading" class="text-sm font-bold text-slate-900 text-balance">
								Submit Compensation (TOIL) Claim
							</h2>
							<p class="text-xs text-slate-600 text-pretty mt-0.5">
								Claim time worked on weekends or gazetted holidays.
							</p>
						</div>
					</div>
					<span class="px-3 py-1.5 rounded-xl bg-sky-50 text-sky-800 border border-sky-200/80 text-xs font-bold tabular-nums shrink-0">
						+{formatDays(estimatedDays, 3)} Day(s)
					</span>
				</div>

				<form onsubmit={submitClaim} class="space-y-3.5">
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
						<div>
							<label for="toil-date" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
								Date Worked
							</label>
							<input
								id="toil-date"
								type="date"
								bind:value={dateWorked}
								required
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm text-slate-900 bg-white tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
						<div>
							<label for="toil-hours" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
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
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm text-slate-900 bg-white tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
					</div>
					<div>
						<label for="toil-location" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
							Location / Project
						</label>
						<input
							id="toil-location"
							type="text"
							bind:value={location}
							placeholder="e.g. Field Site / Nairobi Office"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm text-slate-900 placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div>
						<label for="toil-reason" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
							Work Description
						</label>
						<textarea
							id="toil-reason"
							rows="2"
							bind:value={reason}
							required
							placeholder="Describe the overtime or weekend duty..."
							class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 text-sm text-slate-900 placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						></textarea>
					</div>
					<button
						type="submit"
						disabled={submittingClaim}
						class="w-full min-h-[44px] py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
					>
						{submittingClaim ? 'Submitting...' : 'Submit TOIL Claim'}
					</button>
				</form>
			</section>

			{#if isSupervisorOrAbove}
				<section
					aria-labelledby="team-toil-claims-heading"
					class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden"
				>
					<div class="shade-card-blue px-6 py-4 border-b border-slate-200/70 flex items-center justify-between gap-3">
						<div class="flex items-center gap-2.5">
							<span class="text-[#0b5f9e] bg-transparent shrink-0" aria-hidden="true">
								<i class="fa-solid fa-user-check text-sm"></i>
							</span>
							<h3 id="team-toil-claims-heading" class="text-sm font-bold text-slate-900 text-balance">
								Team Pending TOIL Claims
							</h3>
						</div>
						<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums">
							{pendingTeamClaims.length}
						</span>
					</div>
					{#if pendingTeamClaims.length === 0}
						<div class="p-8 text-center text-xs text-slate-600">No pending team TOIL claims awaiting review.</div>
					{:else}
						<div class="divide-y divide-slate-200/60 max-h-96 overflow-y-auto">
							{#each pendingTeamClaims as c (c.claimId)}
								<article class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
									<div class="space-y-1 min-w-0">
										<p class="font-semibold text-slate-900 tabular-nums">
											{c.name}
											{#if c.department}
												<span class="font-medium text-slate-600">({c.department})</span>
											{/if}
											<span class="text-slate-400 mx-1" aria-hidden="true">•</span>
											{formatDate(c.dateWorked)}
											<span class="text-[#0b5f9e] font-bold ml-1">({formatDays(c.daysEarned)}d)</span>
										</p>
										<p class="text-slate-600 text-pretty line-clamp-2">{c.reason}</p>
									</div>
									<div class="flex items-center gap-2 shrink-0">
										<span class="px-2.5 py-0.5 rounded-full font-semibold border {statusBadgeClass(c.status)}">
											{c.status}
										</span>
										<button
											type="button"
											onclick={() => decideClaim(c.claimId, 'Approved')}
											class="min-h-[44px] px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
										>
											Approve
										</button>
										<button
											type="button"
											onclick={() => decideClaim(c.claimId, 'Declined')}
											class="min-h-[44px] px-3.5 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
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
				class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden"
			>
				<div class="shade-card-slate px-6 py-4 border-b border-slate-200/70 flex items-center justify-between">
					<h3 id="toil-claims-heading" class="text-sm font-bold text-slate-900 text-balance">My TOIL Claims</h3>
					<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums">
						{claims.length}
					</span>
				</div>
				{#if claims.length === 0}
					<div class="p-8 text-center text-xs text-slate-600">No compensation claims submitted yet.</div>
				{:else}
					<div class="divide-y divide-slate-200/60 max-h-96 overflow-y-auto">
						{#each claims as c (c.claimId)}
							<article class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
								<div class="space-y-1 min-w-0">
									<p class="font-semibold text-slate-900 tabular-nums">
										{c.name} <span class="text-slate-400" aria-hidden="true">•</span> {formatDate(c.dateWorked)}
										<span class="text-[#0b5f9e] font-bold ml-1">({formatDays(c.daysEarned)}d)</span>
									</p>
									<p class="text-slate-600 text-pretty line-clamp-2">{c.reason}</p>
								</div>
								<div class="flex items-center gap-2 shrink-0">
									<span class="px-2.5 py-0.5 rounded-full font-semibold border {statusBadgeClass(c.status)}">
										{c.status}
									</span>
									{#if isSupervisorOrAbove && c.status === 'Pending' && c.email !== user?.email}
										<button
											type="button"
											onclick={() => decideClaim(c.claimId, 'Approved')}
											class="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
										>
											Approve
										</button>
										<button
											type="button"
											onclick={() => decideClaim(c.claimId, 'Declined')}
											class="min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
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
	</div>
</div>
