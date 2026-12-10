<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type CompensationClaim, type LeaveApplication } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let handovers = $state<LeaveApplication[]>([]);
	let claims = $state<CompensationClaim[]>([]);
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
			const [h, c] = await Promise.all([api.getHandovers(), api.getCompensationClaims()]);
			handovers = h;
			claims = c;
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
	<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
		<h1 class="text-xl font-bold text-slate-900">Handover Requests & TOIL Claims</h1>
		<p class="text-sm text-slate-500">Manage colleague coverage requests, track handover tasks, and claim Time Off In Lieu.</p>
	</div>

	<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
		<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
			<div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
				<h2 class="text-sm font-bold text-slate-900">Incoming Handover Requests ({handovers.length})</h2>
			</div>

			{#if loading}
				<div class="p-8 text-center text-sm text-slate-500">Loading handovers...</div>
			{:else if handovers.length === 0}
				<div class="p-8 text-center text-sm text-slate-500">No handover requests assigned to you.</div>
			{:else}
				<div class="divide-y divide-slate-100">
					{#each handovers as h (h.id)}
						<div class="p-5 space-y-3">
							<div class="flex items-start justify-between gap-3">
								<div>
									<p class="font-bold text-sm text-slate-900">{h.name} ({h.department})</p>
									<p class="text-xs text-slate-500">
										{h.leaveType} • {formatDate(h.startDate)} → {formatDate(h.endDate)}
									</p>
									{#if h.handoverNotes}
										<p class="text-xs text-slate-700 mt-1.5 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
											{h.handoverNotes}
										</p>
									{/if}
								</div>
								<span class="px-2.5 py-1 rounded-full text-xs font-semibold border {statusBadgeClass(h.handoverStatus || 'Pending')}">
									{h.handoverStatus || 'Pending'}
								</span>
							</div>

							{#if h.handoverTasks && h.handoverTasks.length > 0}
								<div class="space-y-1.5 pt-1">
									<p class="text-[11px] font-semibold uppercase text-slate-500">Checklist</p>
									{#each h.handoverTasks as task (task.id)}
										<label class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
											<input
												type="checkbox"
												checked={task.completed}
												onchange={(e) => toggleTask(h.id, task.id, e.currentTarget.checked)}
												class="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
											/>
											<span class={task.completed ? 'line-through text-slate-400' : ''}>{task.title}</span>
										</label>
									{/each}
								</div>
							{/if}

							{#if !h.handoverStatus || h.handoverStatus.toLowerCase() === 'pending'}
								<div class="flex gap-2 pt-1">
									<button
										type="button"
										onclick={() => respondHandover(h.id, 'Accepted')}
										class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
									>
										Accept Coverage
									</button>
									<button
										type="button"
										onclick={() => respondHandover(h.id, 'Declined')}
										class="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold cursor-pointer"
									>
										Decline
									</button>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<div class="space-y-6">
			<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
				<div class="flex items-center justify-between">
					<div>
						<h2 class="text-sm font-bold text-slate-900">Submit Compensation (TOIL) Claim</h2>
						<p class="text-xs text-slate-500">Claim time worked on weekends or gazetted holidays.</p>
					</div>
					<span class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold">
						+{formatDays(estimatedDays, 3)} Day(s)
					</span>
				</div>

				<form onsubmit={submitClaim} class="space-y-3.5">
					<div class="grid grid-cols-2 gap-3">
						<div>
							<label for="toil-date" class="block text-xs font-semibold text-slate-600 mb-1">Date Worked</label>
							<input id="toil-date" type="date" bind:value={dateWorked} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
						</div>
						<div>
							<label for="toil-hours" class="block text-xs font-semibold text-slate-600 mb-1">Hours Worked</label>
							<input id="toil-hours" type="number" min="1" max="24" step="0.5" bind:value={hoursWorked} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
						</div>
					</div>
					<div>
						<label for="toil-location" class="block text-xs font-semibold text-slate-600 mb-1">Location / Project</label>
						<input id="toil-location" type="text" bind:value={location} placeholder="e.g. Field Site / Nairobi Office" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
					</div>
					<div>
						<label for="toil-reason" class="block text-xs font-semibold text-slate-600 mb-1">Work Description</label>
						<textarea id="toil-reason" rows="2" bind:value={reason} required placeholder="Describe the overtime or weekend duty..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
					</div>
					<button
						type="submit"
						disabled={submittingClaim}
						class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
					>
						{submittingClaim ? 'Submitting...' : 'Submit TOIL Claim'}
					</button>
				</form>
			</div>

			<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
				<div class="px-6 py-4 border-b border-slate-100">
					<h3 class="text-sm font-bold text-slate-900">TOIL Claims ({claims.length})</h3>
				</div>
				{#if claims.length === 0}
					<div class="p-6 text-center text-xs text-slate-500">No compensation claims submitted yet.</div>
				{:else}
					<div class="divide-y divide-slate-100 max-h-80 overflow-y-auto">
						{#each claims as c (c.claimId)}
							<div class="p-4 flex items-center justify-between gap-3 text-xs">
								<div>
									<p class="font-semibold text-slate-900">
										{c.name} • {formatDate(c.dateWorked)} ({formatDays(c.daysEarned)}d)
									</p>
									<p class="text-slate-500">{c.reason}</p>
								</div>
								<div class="flex items-center gap-2">
									<span class="px-2 py-0.5 rounded-full font-semibold border {statusBadgeClass(c.status)}">
										{c.status}
									</span>
									{#if isSupervisorOrAbove && c.status === 'Pending' && c.email !== user?.email}
										<button
											type="button"
											onclick={() => decideClaim(c.claimId, 'Approved')}
											class="px-2 py-1 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
										>
											Approve
										</button>
										<button
											type="button"
											onclick={() => decideClaim(c.claimId, 'Declined')}
											class="px-2 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
										>
											Decline
										</button>
									{/if}
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>
</div>
