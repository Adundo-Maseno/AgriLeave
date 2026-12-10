<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type StaffMember } from '$lib/api';
	import { DEPARTMENTS, formatDays } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let staffList = $state<StaffMember[]>([]);
	let loading = $state(true);
	let search = $state('');
	let deptFilter = $state('All');
	let showInactive = $state(false);
	let reconciling = $state(false);

	let showStaffModal = $state(false);
	let editingEmail = $state<string | null>(null);
	let formEmail = $state('');
	let formName = $state('');
	let formRole = $state('staff');
	let formDepartment = $state('Operations');
	let formSupervisorEmail = $state('');
	let formAccrualRate = $state(1.75);
	let formWorkingHours = $state(8);
	let formPassword = $state('');
	let savingStaff = $state(false);

	let awardTarget = $state<StaffMember | null>(null);
	let awardDays = $state(1);
	let awardReason = $state('');
	let awardMode = $state<'award' | 'adjust'>('award');
	let awarding = $state(false);

	const filtered = $derived(
		staffList.filter((s) => {
			if (deptFilter !== 'All' && s.department !== deptFilter) return false;
			if (search.trim()) {
				const q = search.trim().toLowerCase();
				return s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q);
			}
			return true;
		})
	);

	async function loadStaff() {
		loading = true;
		try {
			staffList = await api.getStaff(showInactive);
		} catch {
			// handled by apiFetch
		} finally {
			loading = false;
		}
	}

	async function reconcileBalances() {
		reconciling = true;
		try {
			const res = await api.reconcileStaffBalances();
			notifySuccess(`Reconciled ${res.processedCount} staff record(s); updated ${res.updatedCount}.`);
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to reconcile balances.');
		} finally {
			reconciling = false;
		}
	}

	async function reactivate(email: string, name: string) {
		try {
			await api.updateStaff(email, { active: true });
			notifySuccess(`${name} reactivated.`);
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to reactivate staff.');
		}
	}

	onMount(loadStaff);

	function openAdd() {
		editingEmail = null;
		formEmail = '';
		formName = '';
		formRole = 'staff';
		formDepartment = 'Operations';
		formSupervisorEmail = '';
		formAccrualRate = 1.75;
		formWorkingHours = 8;
		formPassword = '';
		showStaffModal = true;
	}

	function openEdit(s: StaffMember) {
		editingEmail = s.email;
		formEmail = s.email;
		formName = s.name;
		formRole = s.role;
		formDepartment = s.department;
		formSupervisorEmail = s.supervisorEmail || '';
		formAccrualRate = Number(s.balances?.annual?.monthlyRate || 1.75);
		formWorkingHours = Number(s.workingHoursPerDay || 8);
		formPassword = '';
		showStaffModal = true;
	}

	async function saveStaff(e: SubmitEvent) {
		e.preventDefault();
		savingStaff = true;
		try {
			const sup = staffList.find((x) => x.email === formSupervisorEmail);
			if (editingEmail) {
				await api.updateStaff(editingEmail, {
					name: formName.trim(),
					role: formRole,
					department: formDepartment,
					supervisorEmail: formSupervisorEmail || null,
					supervisorName: sup?.name || null,
					monthlyAccrualRate: formAccrualRate,
					workingHoursPerDay: formWorkingHours
				});
				notifySuccess('Staff member updated.');
			} else {
				await api.createStaff({
					email: formEmail.trim().toLowerCase(),
					name: formName.trim(),
					role: formRole,
					department: formDepartment,
					supervisorEmail: formSupervisorEmail || null,
					supervisorName: sup?.name || null,
					monthlyAccrualRate: formAccrualRate,
					workingHoursPerDay: formWorkingHours,
					password: formPassword || undefined
				});
				notifySuccess('Staff member created.');
			}
			showStaffModal = false;
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to save staff.');
		} finally {
			savingStaff = false;
		}
	}

	async function deactivate(email: string, name: string) {
		if (!confirm(`Deactivate ${name} (${email})?`)) return;
		try {
			await api.deactivateStaff(email);
			notifySuccess(`${name} deactivated.`);
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to deactivate staff.');
		}
	}

	async function submitAward(e: SubmitEvent) {
		e.preventDefault();
		if (!awardTarget) return;
		awarding = true;
		try {
			await api.awardCompensation({
				email: awardTarget.email,
				days: awardDays,
				reason: awardReason.trim(),
				mode: awardMode
			});
			notifySuccess(`Compensation days updated for ${awardTarget.name}.`);
			awardTarget = null;
			awardReason = '';
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to award compensation.');
		} finally {
			awarding = false;
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
		<div>
			<h1 class="text-xl font-bold text-slate-900">Staff Management</h1>
			<p class="text-sm text-slate-500">Manage staff profiles, supervisors, roles, and compensation (TOIL) balances.</p>
		</div>

		<div class="flex flex-wrap items-center gap-2.5">
			<button
				type="button"
				onclick={reconcileBalances}
				disabled={reconciling}
				class="px-4 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 border border-indigo-200 text-xs font-semibold flex items-center gap-2 cursor-pointer"
			>
				<i class="fa-solid {reconciling ? 'fa-circle-notch fa-spin' : 'fa-scale-balanced'}"></i>
				<span>{reconciling ? 'Reconciling...' : 'Reconcile Balances'}</span>
			</button>
			<button
				type="button"
				onclick={openAdd}
				class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
			>
				<i class="fa-solid fa-user-plus"></i>
				<span>Add Staff Member</span>
			</button>
		</div>
	</div>

	<div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center gap-3">
		<input
			type="text"
			bind:value={search}
			placeholder="Search by name or email..."
			class="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
		/>
		<select bind:value={deptFilter} class="px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-white">
			<option value="All">All Departments</option>
			{#each DEPARTMENTS as d}
				<option value={d}>{d}</option>
			{/each}
		</select>
		<label class="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-slate-50 cursor-pointer select-none">
			<input
				type="checkbox"
				bind:checked={showInactive}
				onchange={() => loadStaff()}
				class="rounded text-emerald-600 focus:ring-emerald-500"
			/>
			<span>Show Inactive</span>
		</label>
	</div>

	<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
		{#if loading}
			<div class="p-10 text-center text-sm text-slate-500">Loading staff directory...</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
							<th class="px-5 py-3.5">Staff Member</th>
							<th class="px-5 py-3.5">Role & Dept</th>
							<th class="px-5 py-3.5">Supervisor</th>
							<th class="px-5 py-3.5 text-right">Annual</th>
							<th class="px-5 py-3.5 text-right">BFW</th>
							<th class="px-5 py-3.5 text-right">TOIL</th>
							<th class="px-5 py-3.5 text-right">Actions</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100">
						{#each filtered as s (s.email)}
							<tr class="hover:bg-slate-50/70 {!s.active ? 'opacity-50' : ''}">
								<td class="px-5 py-3.5">
									<div class="flex items-center gap-2">
										<span class="font-bold text-slate-900">{s.name}</span>
										{#if !s.active}
											<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-semibold uppercase">
												Inactive
											</span>
										{/if}
									</div>
									<div class="text-slate-500">{s.email}</div>
								</td>
								<td class="px-5 py-3.5">
									<span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold uppercase text-[10px]">
										{s.role}
									</span>
									<span class="ml-1 text-slate-600">{s.department}</span>
								</td>
								<td class="px-5 py-3.5 text-slate-600">{s.supervisorName || s.supervisorEmail || '—'}</td>
								<td class="px-5 py-3.5 text-right font-semibold tabular-nums">{formatDays(s.balances?.annual?.available)}</td>
								<td class="px-5 py-3.5 text-right tabular-nums">{formatDays(s.balances?.broughtForward?.available)}</td>
								<td class="px-5 py-3.5 text-right font-semibold text-sky-700 tabular-nums">{formatDays(s.balances?.compensation?.balance)}</td>
								<td class="px-5 py-3.5 text-right whitespace-nowrap space-x-1">
									<button
										type="button"
										onclick={() => {
											awardTarget = s;
											awardDays = 1;
											awardMode = 'award';
											awardReason = '';
										}}
										class="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold cursor-pointer"
									>
										TOIL
									</button>
									<button
										type="button"
										onclick={() => openEdit(s)}
										class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
									>
										Edit
									</button>
									{#if s.active}
										<button
											type="button"
											onclick={() => deactivate(s.email, s.name)}
											class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
										>
											Deactivate
										</button>
									{:else}
										<button
											type="button"
											onclick={() => reactivate(s.email, s.name)}
											class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold cursor-pointer"
										>
											Reactivate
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

{#if showStaffModal}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
				<h3 class="text-base font-bold text-slate-900">
					{editingEmail ? `Edit ${formName}` : 'Add Staff Member'}
				</h3>
				<button type="button" onclick={() => (showStaffModal = false)} class="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>

			<form onsubmit={saveStaff} class="p-6 space-y-4 text-sm">
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div>
						<label for="st-email" class="block text-xs font-semibold text-slate-600 mb-1">Email</label>
						<input id="st-email" type="email" bind:value={formEmail} disabled={Boolean(editingEmail)} required class="w-full px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-100" />
					</div>
					<div>
						<label for="st-name" class="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
						<input id="st-name" type="text" bind:value={formName} required class="w-full px-3 py-2 rounded-xl border border-slate-200" />
					</div>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div>
						<label for="st-role" class="block text-xs font-semibold text-slate-600 mb-1">Role</label>
						<select id="st-role" bind:value={formRole} class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
							<option value="staff">Staff</option>
							<option value="supervisor">Supervisor</option>
							<option value="hr">HR</option>
							<option value="admin">Admin</option>
						</select>
					</div>
					<div>
						<label for="st-dept" class="block text-xs font-semibold text-slate-600 mb-1">Department</label>
						<select id="st-dept" bind:value={formDepartment} class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
							{#each DEPARTMENTS as d}
								<option value={d}>{d}</option>
							{/each}
						</select>
					</div>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
					<div>
						<label for="st-accrual" class="block text-xs font-semibold text-slate-600 mb-1">Accrual/mo</label>
						<input id="st-accrual" type="number" step="0.05" bind:value={formAccrualRate} class="w-full px-3 py-2 rounded-xl border border-slate-200" />
					</div>
					<div>
						<label for="st-hours" class="block text-xs font-semibold text-slate-600 mb-1">Hours/Day</label>
						<input id="st-hours" type="number" step="0.5" bind:value={formWorkingHours} class="w-full px-3 py-2 rounded-xl border border-slate-200" />
					</div>
					<div>
						<label for="st-sup" class="block text-xs font-semibold text-slate-600 mb-1">Supervisor</label>
						<select id="st-sup" bind:value={formSupervisorEmail} class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
							<option value="">None</option>
							{#each staffList.filter((x) => x.email !== formEmail) as s (s.email)}
								<option value={s.email}>{s.name}</option>
							{/each}
						</select>
					</div>
				</div>

				{#if !editingEmail}
					<div>
						<label for="st-pw" class="block text-xs font-semibold text-slate-600 mb-1">Initial Password (optional)</label>
						<input id="st-pw" type="password" bind:value={formPassword} placeholder="Defaults to system temp password" class="w-full px-3 py-2 rounded-xl border border-slate-200" />
					</div>
				{/if}

				<div class="flex justify-end gap-2 pt-2">
					<button type="button" onclick={() => (showStaffModal = false)} class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer">
						Cancel
					</button>
					<button type="submit" disabled={savingStaff} class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
						{savingStaff ? 'Saving...' : 'Save Staff'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if awardTarget}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
		<div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden animate-slide-up">
			<div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
				<h3 class="text-base font-bold text-slate-900">Award / Adjust TOIL — {awardTarget.name}</h3>
				<button type="button" onclick={() => (awardTarget = null)} class="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>
			<form onsubmit={submitAward} class="p-6 space-y-4 text-sm">
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="aw-mode" class="block text-xs font-semibold text-slate-600 mb-1">Action</label>
						<select id="aw-mode" bind:value={awardMode} class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
							<option value="award">Award (+ Days)</option>
							<option value="adjust">Adjust Balance</option>
						</select>
					</div>
					<div>
						<label for="aw-days" class="block text-xs font-semibold text-slate-600 mb-1">Days</label>
						<input id="aw-days" type="number" step="0.25" bind:value={awardDays} required class="w-full px-3 py-2 rounded-xl border border-slate-200" />
					</div>
				</div>
				<div>
					<label for="aw-reason" class="block text-xs font-semibold text-slate-600 mb-1">Reason</label>
					<textarea id="aw-reason" rows="2" bind:value={awardReason} required placeholder="Reason for award or adjustment..." class="w-full px-3 py-2 rounded-xl border border-slate-200"></textarea>
				</div>
				<div class="flex justify-end gap-2">
					<button type="button" onclick={() => (awardTarget = null)} class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer">
						Cancel
					</button>
					<button type="submit" disabled={awarding} class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer">
						{awarding ? 'Updating...' : 'Apply'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
