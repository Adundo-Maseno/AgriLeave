<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type StaffMember } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { DEPARTMENTS, formatDate, formatDays } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import { focusTrap } from '$lib/actions/focusTrap';

	let staffList = $state<StaffMember[]>([]);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let togglingEmail = $state<string | null>(null);
	let search = $state('');
	let deptFilter = $state('All');
	let showInactive = $state(false);
	let reconciling = $state(false);

	const compensationEnabled = $derived(
		appState.bootstrap?.dashboard?.config?.feature_compensation_leave !== 'false'
	);
	const currentUserEmail = $derived((appState.bootstrap?.user?.email || '').toLowerCase());
	const isAdmin = $derived((appState.bootstrap?.user?.role || '').toLowerCase() === 'admin');
	const defaultSickAllocation = $derived(
		Number(appState.bootstrap?.dashboard?.config?.sick_leave_allocation || 7)
	);

	let showStaffModal = $state(false);
	let editingEmail = $state<string | null>(null);
	let editingIsSuperAdmin = $state(false);
	let editingOriginalDepartment = $state<string | null>(null);
	let formEmail = $state('');
	let formName = $state('');
	let formRole = $state('staff');
	let formDepartment = $state('Operations');
	let formSupervisorEmail = $state('');
	let formJoinDate = $state('');
	let formEligibleForLeave = $state(true);
	let formAccrualRate = $state(1.75);
	let formWorkingHours = $state(8);
	let formPassword = $state('');

	// Balance calibration fields (when editing existing staff)
	let formAccruedYtd = $state(0);
	let formUsedYtd = $state(0);
	let formBfwDays = $state(0);
	let formBfwExpiryDate = $state('');
	let formSickUsed = $state(0);
	let formSickAllocation = $state(7);
	let formCompBalance = $state(0);
	let formDeficitAmount = $state(0);
	let formBalanceReason = $state('');
	let originalBalances = $state<{
		accrued: number;
		used: number;
		bfw: number;
		bfwExpiry: string;
		sickUsed: number;
		comp: number;
		deficit: number;
	} | null>(null);
	let savingStaff = $state(false);

	const balancesModified = $derived.by(() => {
		if (!editingEmail || !originalBalances) return false;
		return (
			Number(formAccruedYtd) !== originalBalances.accrued ||
			Number(formUsedYtd) !== originalBalances.used ||
			Number(formBfwDays) !== originalBalances.bfw ||
			(formBfwExpiryDate || '') !== originalBalances.bfwExpiry ||
			Number(formSickUsed) !== originalBalances.sickUsed ||
			Number(formCompBalance) !== originalBalances.comp ||
			Number(formDeficitAmount) !== originalBalances.deficit
		);
	});

	const previewNetAnnual = $derived(
		Math.round((Number(formAccruedYtd || 0) - Number(formUsedYtd || 0) + Number(formDeficitAmount || 0)) * 1000) / 1000
	);
	const previewSickRemaining = $derived(
		Math.max(0, Math.round((Number(formSickAllocation || defaultSickAllocation) - Number(formSickUsed || 0)) * 1000) / 1000)
	);

	let awardTarget = $state<StaffMember | null>(null);
	let awardDays = $state(1);
	let awardReason = $state('');
	let awardMode = $state<'award' | 'adjust'>('award');
	let awarding = $state(false);
	let deactivateTarget = $state<{ email: string; name: string } | null>(null);
	let deleteTarget = $state<{ email: string; name: string } | null>(null);
	let deletingEmail = $state<string | null>(null);
	let openActionMenu = $state<{
		staff: StaffMember;
		top: number;
		right: number;
		openUp: boolean;
	} | null>(null);

	function closeActionMenu() {
		openActionMenu = null;
	}

	function toggleActionMenu(s: StaffMember, event: MouseEvent) {
		event.stopPropagation();
		if (openActionMenu?.staff.email === s.email) {
			openActionMenu = null;
			return;
		}
		const btn = event.currentTarget as HTMLElement | null;
		if (!btn) return;
		const rect = btn.getBoundingClientRect();
		const spaceBelow = window.innerHeight - rect.bottom;
		const openUp = spaceBelow < 240 && rect.top > 240;
		openActionMenu = {
			staff: s,
			top: openUp ? rect.top - 6 : rect.bottom + 6,
			right: Math.max(12, window.innerWidth - rect.right),
			openUp
		};
	}

	let resetPwTarget = $state<StaffMember | null>(null);
	let resetCustomPassword = $state('');
	let resettingPw = $state(false);
	let issuedTempPassword = $state<string | null>(null);
	let copiedTempPw = $state(false);

	const modalDepartmentOptions = $derived.by(() => {
		const opts: string[] = [...DEPARTMENTS];
		if (editingOriginalDepartment && !opts.includes(editingOriginalDepartment)) {
			opts.push(editingOriginalDepartment);
		}
		if (formDepartment && !opts.includes(formDepartment)) {
			opts.push(formDepartment);
		}
		return opts;
	});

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
		loadError = null;
		try {
			staffList = await api.getStaff(showInactive);
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Failed to load staff directory.';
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
		if (togglingEmail) return;
		togglingEmail = email;
		try {
			await api.updateStaff(email, { active: true });
			notifySuccess(`${name} reactivated.`);
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to reactivate staff.');
		} finally {
			togglingEmail = null;
		}
	}

	onMount(loadStaff);

	function openAdd() {
		editingEmail = null;
		editingIsSuperAdmin = false;
		editingOriginalDepartment = null;
		originalBalances = null;
		formEmail = '';
		formName = '';
		formRole = 'staff';
		formDepartment = 'Operations';
		formSupervisorEmail = '';
		formJoinDate = new Date().toISOString().slice(0, 10);
		formEligibleForLeave = true;
		formAccrualRate = 1.75;
		formWorkingHours = 8;
		formPassword = '';
		formBalanceReason = '';
		showStaffModal = true;
	}

	function openEdit(s: StaffMember) {
		editingEmail = s.email;
		editingIsSuperAdmin = Boolean(s.isSuperAdmin);
		editingOriginalDepartment = s.department || null;
		formEmail = s.email;
		formName = s.name;
		formRole = s.role;
		formDepartment = s.department;
		formSupervisorEmail = s.supervisorEmail || '';
		formJoinDate = s.joinDate ? s.joinDate.slice(0, 10) : '';
		formEligibleForLeave = Boolean(s.eligibleForLeave);
		formAccrualRate = Number(s.balances?.annual?.monthlyRate || 1.75);
		formWorkingHours = Number(s.workingHoursPerDay || 8);
		formPassword = '';

		const accrued = Number(s.balances?.annual?.accrued || 0);
		const used = Number(s.balances?.annual?.used || 0);
		const bfw = Number(s.balances?.broughtForward?.available || 0);
		const bfwExpiry = s.balances?.broughtForward?.expiryDate ? s.balances.broughtForward.expiryDate.slice(0, 10) : '';
		const sickUsed = Number(s.balances?.sick?.used || 0);
		const sickAlloc = Number(s.balances?.sick?.allocation || defaultSickAllocation);
		const comp = Number(s.balances?.compensation?.balance || 0);
		const def = Number(s.balances?.annual?.deficit || 0) > 0 ? -Math.abs(Number(s.balances?.annual?.deficit || 0)) : 0;

		formAccruedYtd = accrued;
		formUsedYtd = used;
		formBfwDays = bfw;
		formBfwExpiryDate = bfwExpiry;
		formSickUsed = sickUsed;
		formSickAllocation = sickAlloc;
		formCompBalance = comp;
		formDeficitAmount = def;
		formBalanceReason = '';
		originalBalances = {
			accrued,
			used,
			bfw,
			bfwExpiry,
			sickUsed,
			comp,
			deficit: def
		};
		showStaffModal = true;
	}

	async function saveStaff(e: SubmitEvent) {
		e.preventDefault();
		if (editingEmail && balancesModified && formBalanceReason.trim().length < 5) {
			notifyError('Please provide a calibration reason (at least 5 characters) when modifying leave balances.');
			return;
		}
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
					joinDate: formJoinDate || null,
					eligibleForLeave: formEligibleForLeave,
					monthlyAccrualRate: formAccrualRate,
					workingHoursPerDay: formWorkingHours,
					...(balancesModified
						? {
								accruedYearToDate: Number(formAccruedYtd),
								usedYearToDate: Number(formUsedYtd),
								bfwDays: Number(formBfwDays),
								bfwExpiryDate: formBfwExpiryDate || null,
								sickUsed: Number(formSickUsed),
								compBalance: Number(formCompBalance),
								annualDeficitAmount: Number(formDeficitAmount),
								balanceAdjustmentReason: formBalanceReason.trim()
							}
						: {})
				});
				notifySuccess(balancesModified ? 'Staff profile and leave balances calibrated.' : 'Staff member updated.');
			} else {
				await api.createStaff({
					email: formEmail.trim().toLowerCase(),
					name: formName.trim(),
					role: formRole,
					department: formDepartment,
					supervisorEmail: formSupervisorEmail || null,
					supervisorName: sup?.name || null,
					joinDate: formJoinDate || null,
					eligibleForLeave: formEligibleForLeave,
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

	function requestDeactivate(email: string, name: string) {
		if (togglingEmail) return;
		deactivateTarget = { email, name };
	}

	function requestDelete(email: string, name: string) {
		if (deletingEmail) return;
		deleteTarget = { email, name };
	}

	async function confirmDelete() {
		if (!deleteTarget || deletingEmail) return;
		const { email, name } = deleteTarget;
		deletingEmail = email;
		try {
			await api.deleteStaff(email);
			notifySuccess(`${name} permanently deleted. Historical leave and TOIL records preserved.`);
			deleteTarget = null;
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to delete staff account.');
		} finally {
			deletingEmail = null;
		}
	}

	async function confirmDeactivate() {
		if (!deactivateTarget || togglingEmail) return;
		const { email, name } = deactivateTarget;
		togglingEmail = email;
		try {
			await api.deactivateStaff(email);
			notifySuccess(`${name} deactivated.`);
			deactivateTarget = null;
			await loadStaff();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to deactivate staff.');
		} finally {
			togglingEmail = null;
		}
	}

	function openResetPw(s: StaffMember) {
		resetPwTarget = s;
		resetCustomPassword = '';
		issuedTempPassword = null;
		copiedTempPw = false;
	}

	function closeResetPw() {
		if (resettingPw) return;
		resetPwTarget = null;
		resetCustomPassword = '';
		issuedTempPassword = null;
		copiedTempPw = false;
	}

	async function submitResetPassword(e: SubmitEvent) {
		e.preventDefault();
		if (!resetPwTarget || resettingPw) return;
		const custom = resetCustomPassword.trim().length > 0 ? resetCustomPassword : undefined;
		if (custom !== undefined && custom.length < 8) {
			notifyError('Custom temporary password must be at least 8 characters.');
			return;
		}
		resettingPw = true;
		try {
			const res = await api.resetStaffPassword(resetPwTarget.email, custom);
			issuedTempPassword = res.temporaryPassword;
			copiedTempPw = false;
			notifySuccess(res.message || `Temporary password issued for ${resetPwTarget.name}.`);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to reset password.');
		} finally {
			resettingPw = false;
		}
	}

	async function copyIssuedPassword() {
		if (!issuedTempPassword) return;
		try {
			await navigator.clipboard.writeText(issuedTempPassword);
			copiedTempPw = true;
			notifySuccess('Temporary password copied to clipboard.');
			setTimeout(() => {
				copiedTempPw = false;
			}, 2500);
		} catch {
			notifyError('Unable to copy password. Please select and copy it manually.');
		}
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		if (openActionMenu) {
			openActionMenu = null;
		} else if (showStaffModal && !savingStaff) {
			showStaffModal = false;
		} else if (awardTarget && !awarding) {
			awardTarget = null;
		} else if (resetPwTarget && !resettingPw) {
			closeResetPw();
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

<svelte:window
	onkeydown={handleWindowKeydown}
	onclick={closeActionMenu}
	onresize={closeActionMenu}
	onscroll={closeActionMenu}
/>

<div class="space-y-6 animate-fade-in">
	<!-- Header -->
	<section
		aria-labelledby="staff-mgmt-heading"
		class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
	>
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div class="flex items-start gap-3">
			<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
				<i class="fa-solid fa-users-gear text-lg"></i>
			</span>
			<div>
				<h1 id="staff-mgmt-heading" class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-agri-ink text-balance">
					Staff Management
				</h1>
				<p class="text-sm text-agri-muted text-pretty mt-0.5">
					{compensationEnabled
						? 'Manage staff profiles, supervisors, roles, and compensation (TOIL) balances.'
						: 'Manage staff profiles, supervisors, and roles.'}
				</p>
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-2.5 w-full sm:w-auto shrink-0">
			<button
				type="button"
				onclick={reconcileBalances}
				disabled={reconciling}
				class="flex-1 sm:flex-initial justify-center min-h-[44px] px-4 py-2 rounded-xl bg-brand-blue/10 hover:bg-brand-blue/15 disabled:opacity-50 text-brand-blue-dark border border-brand-blue/25 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
			>
				<i class="fa-solid {reconciling ? 'fa-circle-notch fa-spin' : 'fa-scale-balanced'}" aria-hidden="true"></i>
				<span>{reconciling ? 'Reconciling...' : 'Reconcile Balances'}</span>
			</button>
			<button
				type="button"
				onclick={openAdd}
				class="flex-1 sm:flex-initial justify-center min-h-[44px] px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
			>
				<i class="fa-solid fa-user-plus" aria-hidden="true"></i>
				<span>Add Staff Member</span>
			</button>
		</div>
	</section>

	<!-- Filter Bar -->
	<section
		aria-label="Filter staff directory"
		class="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-3"
	>
		<div class="relative flex-1">
			<i class="fa-solid fa-magnifying-glass text-agri-muted text-xs absolute left-3 sm:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true"></i>
			<label for="staff-search" class="sr-only">Search staff by name or email</label>
			<input
				id="staff-search"
				type="text"
				bind:value={search}
				placeholder="Search by name or email..."
				class="w-full min-h-[44px] pl-8 sm:pl-9 pr-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
			/>
		</div>
		<div class="w-full sm:w-auto">
			<label for="staff-dept-filter" class="sr-only">Filter by department</label>
			<select
				id="staff-dept-filter"
				bind:value={deptFilter}
				class="w-full sm:w-auto min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
			>
				<option value="All">All Departments</option>
				{#each DEPARTMENTS as d}
					<option value={d}>{d}</option>
				{/each}
			</select>
		</div>
		<label class="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-agri-border text-xs font-semibold text-slate-700 bg-agri-bg/90 hover:bg-slate-100/80 cursor-pointer select-none transition-[background-color] duration-150 ease-out">
			<input
				type="checkbox"
				bind:checked={showInactive}
				onchange={() => loadStaff()}
				class="w-4 h-4 rounded border-slate-300 text-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue cursor-pointer"
			/>
			<span>Show Inactive</span>
		</label>
	</section>

	<!-- Directory Table -->
	<section aria-label="Staff Directory" class="glass-panel rounded-2xl overflow-hidden">
		{#if loading}
			<div class="p-4 sm:p-6 divide-y divide-agri-border/75 animate-pulse" role="status" aria-live="polite">
				<span class="sr-only">Loading staff directory...</span>
				{#each Array(6) as _, i (i)}
					<div class="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
						<div class="space-y-1.5 flex-1">
							<div class="h-4 w-40 rounded bg-slate-200/80"></div>
							<div class="h-3 w-52 max-w-full rounded bg-slate-100"></div>
						</div>
						<div class="flex items-center gap-3 shrink-0">
							<div class="h-4 w-12 rounded bg-slate-100"></div>
							<div class="h-4 w-12 rounded bg-slate-100"></div>
							<div class="h-9 w-24 rounded-lg bg-slate-200/70"></div>
						</div>
					</div>
				{/each}
			</div>
		{:else if loadError}
			<div role="alert" class="p-12 text-center text-sm text-agri-muted space-y-3">
				<div class="bg-transparent text-rose-700 flex items-center justify-center mx-auto" aria-hidden="true">
					<i class="fa-solid fa-circle-exclamation text-2xl"></i>
				</div>
				<p class="font-semibold text-rose-900">Unable to load staff directory</p>
				<p class="text-xs text-rose-800">{loadError}</p>
				<button
					type="button"
					onclick={loadStaff}
					class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
				>
					Retry
				</button>
			</div>
		{:else if filtered.length === 0}
			<div class="p-12 text-center text-sm text-agri-muted space-y-3">
				<div class="space-y-1">
					<p class="font-semibold text-slate-800">No staff members match your filters</p>
					<p class="text-xs text-agri-muted">Try clearing the search query or changing the department filter.</p>
				</div>
				{#if search.trim() || deptFilter !== 'All'}
					<button
						type="button"
						onclick={() => {
							search = '';
							deptFilter = 'All';
						}}
						class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-agri-border text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
					>
						Reset filters
					</button>
				{/if}
			</div>
		{:else}
			<!-- Mobile & Tablet Card Grid -->
			<div class="lg:hidden grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-3 sm:p-4 divide-agri-border/75">
				{#each filtered as s (s.email)}
					{@const isSelf = s.email.toLowerCase() === currentUserEmail}
					{@const annualDeficit = Number(s.balances?.annual?.deficit || 0)}
					{@const sickAvail = Number(s.balances?.sick?.available ?? defaultSickAllocation)}
					{@const sickAlloc = Number(s.balances?.sick?.allocation ?? defaultSickAllocation)}
					<article class="p-4 sm:rounded-xl sm:border sm:border-agri-border sm:bg-agri-surface/75 space-y-3 {!s.active ? 'opacity-65' : ''}">
						<div class="space-y-1 min-w-0">
							<div class="flex flex-wrap items-center gap-1.5">
								<span class="font-bold text-sm text-agri-ink">{s.name}</span>
								{#if s.isSuperAdmin}
									<span class="px-1.5 py-0.5 rounded-md bg-brand-blue-soft text-brand-blue text-[10px] font-semibold uppercase tracking-wider">
										System
									</span>
								{/if}
								{#if !s.active}
									<span class="px-1.5 py-0.5 rounded-md bg-agri-bg border border-agri-border text-agri-muted text-[10px] font-semibold uppercase tracking-wider">
										Inactive
									</span>
								{/if}
								{#if !s.eligibleForLeave && !s.isSuperAdmin}
									<span class="px-1.5 py-0.5 rounded-md bg-status-pending-bg text-status-pending-text text-[10px] font-semibold uppercase tracking-wider">
										Ineligible
									</span>
								{/if}
							</div>
							<p class="text-xs text-agri-muted break-all">{s.email}</p>
							<div class="flex flex-wrap items-center gap-2 pt-1 text-xs">
								<span class="px-2 py-0.5 rounded-md bg-agri-bg border border-agri-border text-agri-ink font-semibold uppercase text-[10px] tracking-wider">
									{s.role}
								</span>
								<span class="text-agri-ink font-medium">{s.department}</span>
								{#if s.joinDate}
									<span class="text-agri-muted text-[11px] tabular-nums">· Joined {formatDate(s.joinDate)}</span>
								{/if}
							</div>
							<p class="text-[11px] text-agri-muted">
								Supervisor: <span class="font-medium text-agri-ink">{s.supervisorName || s.supervisorEmail || '—'}</span>
							</p>
						</div>

						<dl class="divide-y divide-agri-border/75 border-t border-agri-border text-xs">
							<div class="py-1.5 flex items-center justify-between gap-2">
								<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Annual</dt>
								<dd class="flex items-center gap-1.5 font-bold text-agri-ink tabular-nums">
									<span>{formatDays(s.balances?.annual?.available)} d</span>
									{#if annualDeficit > 0}
										<span class="px-1.5 py-0.5 rounded bg-status-rejected-bg text-status-rejected-text text-[10px] font-bold">
											Deficit -{formatDays(annualDeficit)}d
										</span>
									{/if}
								</dd>
							</div>
							<div class="py-1.5 flex items-center justify-between gap-2">
								<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Sick Leave</dt>
								<dd class="font-semibold tabular-nums {sickAvail <= 0 ? 'text-status-rejected-text' : sickAvail <= 2 ? 'text-status-pending-text' : 'text-agri-ink'}">
									{formatDays(sickAvail)}/{formatDays(sickAlloc)} d
								</dd>
							</div>
							<div class="py-1.5 flex items-center justify-between gap-2">
								<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">BFW</dt>
								<dd class="font-semibold text-agri-ink tabular-nums">{formatDays(s.balances?.broughtForward?.available)} d</dd>
							</div>
							{#if compensationEnabled}
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">TOIL</dt>
									<dd class="font-semibold text-brand-blue tabular-nums">{formatDays(s.balances?.compensation?.balance)} d</dd>
								</div>
							{/if}
						</dl>

						<div class="flex flex-wrap items-center gap-2 text-xs">
							{#if compensationEnabled && !s.isSuperAdmin}
								<button
									type="button"
									onclick={() => {
										awardTarget = s;
										awardDays = 1;
										awardMode = 'award';
										awardReason = '';
									}}
									class="flex-1 justify-center inline-flex items-center min-h-[44px] px-3 py-1.5 rounded-xl bg-brand-blue-soft hover:bg-brand-blue/15 border border-brand-blue/25 text-brand-blue font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
								>
									TOIL
								</button>
							{/if}
							<button
								type="button"
								onclick={() => openEdit(s)}
								class="flex-1 justify-center inline-flex items-center min-h-[44px] px-3 py-1.5 rounded-xl bg-agri-bg hover:bg-brand-blue-soft hover:text-brand-blue border border-agri-border text-agri-ink font-semibold cursor-pointer transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
							>
								Edit
							</button>
							<button
								type="button"
								onclick={() => openResetPw(s)}
								aria-label="Reset password for {s.name}"
								class="flex-1 justify-center inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl bg-brand-blue-soft hover:bg-brand-blue/15 text-brand-blue border border-brand-blue/25 font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
							>
								<i class="fa-solid fa-key text-[10px]" aria-hidden="true"></i>
								<span>Reset PW</span>
							</button>
							{#if s.active && !isSelf && !s.isSuperAdmin}
								<button
									type="button"
									disabled={togglingEmail === s.email}
									onclick={() => requestDeactivate(s.email, s.name)}
									class="flex-1 justify-center inline-flex items-center min-h-[44px] px-3 py-1.5 rounded-xl bg-status-rejected-bg hover:opacity-90 disabled:opacity-50 border border-status-rejected-text/25 text-status-rejected-text font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
								>
									{togglingEmail === s.email ? 'Saving...' : 'Deactivate'}
								</button>
							{:else if !s.active && !s.isSuperAdmin}
								<button
									type="button"
									disabled={togglingEmail === s.email}
									onclick={() => reactivate(s.email, s.name)}
									class="flex-1 justify-center inline-flex items-center min-h-[44px] px-3 py-1.5 rounded-xl bg-status-approved-bg hover:opacity-90 disabled:opacity-50 border border-brand-green/25 text-status-approved-text font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
								>
									{togglingEmail === s.email ? 'Saving...' : 'Reactivate'}
								</button>
							{/if}
							{#if isAdmin && !isSelf && !s.isSuperAdmin}
								<button
									type="button"
									disabled={deletingEmail === s.email}
									onclick={() => requestDelete(s.email, s.name)}
									aria-label="Delete {s.name}"
									class="flex-1 justify-center inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl bg-status-rejected-text hover:opacity-90 disabled:opacity-50 text-white font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
								>
									<i class="fa-solid fa-trash-can text-[10px]" aria-hidden="true"></i>
									<span>{deletingEmail === s.email ? 'Deleting...' : 'Delete'}</span>
								</button>
							{/if}
						</div>
					</article>
				{/each}
			</div>

			<!-- Laptop & Desktop Table -->
			<div class="hidden lg:block overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="bg-agri-bg/90 border-b border-agri-border text-[11px] font-semibold uppercase tracking-wider text-agri-muted">
							<th scope="col" class="px-4 xl:px-5 py-3.5">Staff Member</th>
							<th scope="col" class="px-3 xl:px-4 py-3.5">Role &amp; Dept</th>
							<th scope="col" class="hidden xl:table-cell px-4 py-3.5">Supervisor</th>
							<th scope="col" class="px-3 py-3.5 text-right tabular-nums">Annual</th>
							<th scope="col" class="px-3 py-3.5 text-right tabular-nums">Sick</th>
							<th scope="col" class="px-3 py-3.5 text-right tabular-nums">BFW</th>
							{#if compensationEnabled}
								<th scope="col" class="px-3 py-3.5 text-right tabular-nums">TOIL</th>
							{/if}
							<th scope="col" class="px-4 xl:px-5 py-3.5 text-right">Actions</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-agri-border/75">
						{#each filtered as s (s.email)}
							{@const annualDeficit = Number(s.balances?.annual?.deficit || 0)}
							{@const sickAvail = Number(s.balances?.sick?.available ?? defaultSickAllocation)}
							{@const sickAlloc = Number(s.balances?.sick?.allocation ?? defaultSickAllocation)}
							{@const isMenuOpen = openActionMenu?.staff.email === s.email}
							<tr class="hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out {!s.active ? 'opacity-65' : ''}">
								<td class="px-4 xl:px-5 py-3 max-w-[260px]">
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="font-bold text-agri-ink truncate">{s.name}</span>
										{#if s.isSuperAdmin}
											<span class="px-1.5 py-0.5 rounded-md bg-brand-blue-soft text-brand-blue text-[10px] font-semibold uppercase tracking-wider">
												System
											</span>
										{/if}
										{#if !s.active}
											<span class="px-1.5 py-0.5 rounded-md bg-agri-bg border border-agri-border text-agri-muted text-[10px] font-semibold uppercase tracking-wider">
												Inactive
											</span>
										{/if}
										{#if !s.eligibleForLeave && !s.isSuperAdmin}
											<span class="px-1.5 py-0.5 rounded-md bg-status-pending-bg text-status-pending-text text-[10px] font-semibold uppercase tracking-wider">
												Ineligible
											</span>
										{/if}
									</div>
									<div class="text-agri-muted mt-0.5 truncate" title={s.email}>
										{s.email}
									</div>
									{#if s.joinDate}
										<div class="text-[11px] text-agri-muted/80 tabular-nums mt-0.5">
											Joined {formatDate(s.joinDate)}
										</div>
									{/if}
								</td>
								<td class="px-3 xl:px-4 py-3 whitespace-nowrap">
									<div class="flex items-center gap-1.5">
										<span class="px-2 py-0.5 rounded-md bg-agri-bg border border-agri-border text-agri-ink font-semibold uppercase text-[10px] tracking-wider">
											{s.role}
										</span>
										<span class="text-agri-ink">{s.department}</span>
									</div>
									{#if s.supervisorName || s.supervisorEmail}
										<div class="xl:hidden text-[11px] text-agri-muted mt-1 max-w-[180px] truncate" title={`Supervisor: ${s.supervisorName || s.supervisorEmail}`}>
											Sup: {s.supervisorName || s.supervisorEmail}
										</div>
									{/if}
								</td>
								<td class="hidden xl:table-cell px-4 py-3 text-agri-muted max-w-[180px]">
									<div class="truncate" title={s.supervisorName || s.supervisorEmail || ''}>
										{s.supervisorName || s.supervisorEmail || '—'}
									</div>
								</td>
								<td class="px-3 py-3 text-right tabular-nums whitespace-nowrap">
									<div class="font-bold text-agri-ink">{formatDays(s.balances?.annual?.available)}</div>
									{#if annualDeficit > 0}
										<span class="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-status-rejected-bg text-status-rejected-text text-[10px] font-bold">
											-{formatDays(annualDeficit)}d deficit
										</span>
									{/if}
								</td>
								<td class="px-3 py-3 text-right tabular-nums whitespace-nowrap font-semibold {sickAvail <= 0 ? 'text-status-rejected-text' : sickAvail <= 2 ? 'text-status-pending-text' : 'text-agri-ink'}">
									{formatDays(sickAvail)}/{formatDays(sickAlloc)}
								</td>
								<td class="px-3 py-3 text-right text-agri-muted tabular-nums whitespace-nowrap">
									{formatDays(s.balances?.broughtForward?.available)}
								</td>
								{#if compensationEnabled}
									<td class="px-3 py-3 text-right font-semibold text-brand-blue tabular-nums whitespace-nowrap">
										{formatDays(s.balances?.compensation?.balance)}
									</td>
								{/if}
								<td class="px-4 xl:px-5 py-3 text-right whitespace-nowrap">
									<button
										type="button"
										onclick={(e) => toggleActionMenu(s, e)}
										aria-haspopup="menu"
										aria-expanded={isMenuOpen}
										aria-label="Actions for {s.name}"
										class="min-h-[38px] px-3 py-1.5 rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {isMenuOpen
											? 'bg-brand-blue-soft border-brand-blue/40 text-brand-blue'
											: 'bg-agri-surface border-agri-border text-agri-ink hover:bg-brand-blue-soft hover:text-brand-blue hover:border-brand-blue/30'}"
									>
										<span>Actions</span>
										<i class="fa-solid fa-chevron-down text-[10px] transition-transform duration-150 {isMenuOpen ? 'rotate-180' : ''}" aria-hidden="true"></i>
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
</div>

<!-- Add / Edit Staff Modal -->
{#if showStaffModal}
	<div
		use:focusTrap
		role="dialog"
		aria-modal="true"
		aria-labelledby="staff-modal-title"
		tabindex="-1"
		onclick={(e) => { if (e.target === e.currentTarget) showStaffModal = false; }}
		onkeydown={(e) => { if (e.key === 'Escape') showStaffModal = false; }}
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in"
	>
		<div class="relative overflow-hidden bg-agri-surface border border-agri-border shadow-xl text-agri-ink rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[92dvh] sm:max-h-[90vh] pb-[env(safe-area-inset-bottom)] overflow-y-auto animate-modal-pop">
			<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px] z-20" aria-hidden="true"></div>
			<div class="sticky top-0 z-10 bg-agri-surface/95 backdrop-blur-md px-4 sm:px-6 py-3.5 sm:py-4 border-b border-agri-border flex items-center justify-between">
				<h2 id="staff-modal-title" class="text-base font-bold text-agri-ink text-balance">
					{editingEmail ? `Edit ${formName}` : 'Add Staff Member'}
				</h2>
				<button
					type="button"
					onclick={() => (showStaffModal = false)}
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-agri-muted hover:text-agri-ink hover:bg-agri-bg cursor-pointer transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					aria-label="Close staff modal"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</div>

			<form onsubmit={saveStaff} class="p-4 sm:p-6 space-y-5 text-sm">
				<!-- Section 1: Profile, Role & Eligibility -->
				<div class="space-y-4">
					<p class="text-[11px] font-bold uppercase tracking-wider text-agri-muted">Profile &amp; Employment</p>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<div>
							<label for="st-email" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Email</label>
							<input
								id="st-email"
								type="email"
								bind:value={formEmail}
								disabled={Boolean(editingEmail)}
								required
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink disabled:bg-agri-bg disabled:text-agri-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
						<div>
							<label for="st-name" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Full Name</label>
							<input
								id="st-name"
								type="text"
								bind:value={formName}
								required
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
					</div>

					<div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
						<div>
							<label for="st-role" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Role</label>
							<select
								id="st-role"
								bind:value={formRole}
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-agri-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							>
								<option value="staff">Staff</option>
								<option value="supervisor">Supervisor</option>
								<option value="hr">HR</option>
								<option value="admin">Admin</option>
							</select>
						</div>
						<div>
							<label for="st-dept" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Department</label>
							<select
								id="st-dept"
								bind:value={formDepartment}
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-agri-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							>
								{#each modalDepartmentOptions as d}
									<option value={d}>{d}</option>
								{/each}
							</select>
						</div>
						<div>
							<label for="st-sup" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Supervisor</label>
							<select
								id="st-sup"
								bind:value={formSupervisorEmail}
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-agri-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							>
								<option value="">None (auto-escalate to HR)</option>
								{#each staffList.filter((x) => x.email !== formEmail) as s (s.email)}
									<option value={s.email}>{s.name}</option>
								{/each}
							</select>
						</div>
					</div>

					<div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
						<div>
							<label for="st-join" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Join Date</label>
							<input
								id="st-join"
								type="date"
								bind:value={formJoinDate}
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
						<div>
							<label for="st-accrual" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Accrual / Month</label>
							<input
								id="st-accrual"
								type="number"
								step="0.05"
								min="0"
								max="10"
								bind:value={formAccrualRate}
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
						<div>
							<label for="st-hours" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Hours / Day</label>
							<input
								id="st-hours"
								type="number"
								step="0.5"
								min="1"
								max="24"
								bind:value={formWorkingHours}
								class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
					</div>

					<label class="flex items-center gap-3 min-h-[44px] px-3.5 py-2 rounded-xl bg-agri-bg border border-agri-border {editingIsSuperAdmin ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}">
						<input
							type="checkbox"
							bind:checked={formEligibleForLeave}
							disabled={editingIsSuperAdmin}
							class="w-4 h-4 rounded border-agri-border text-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {editingIsSuperAdmin ? 'cursor-not-allowed' : 'cursor-pointer'}"
						/>
						<div>
							<span class="text-xs font-semibold text-agri-ink block">Eligible for Leave &amp; Monthly Accrual</span>
							<span class="text-[11px] text-agri-muted">
								{#if editingIsSuperAdmin}
									System Super Admin is for system management only and is never eligible for leave or accrual.
								{:else}
									Uncheck to turn off monthly accrual, leave applications, and TOIL claims (e.g. interns, contractors, or probationary staff).
								{/if}
							</span>
						</div>
					</label>
				</div>

				<!-- Section 2: Audit-Logged Leave Balance Calibration (Edit Mode) -->
				{#if editingEmail}
					<div class="pt-4 border-t border-agri-border space-y-4">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div>
								<p class="text-[11px] font-bold uppercase tracking-wider text-agri-muted">Leave Balance Calibration</p>
								<p class="text-[11px] text-agri-muted">Adjust balances for mid-year onboarding or corrections. All changes are audit-logged.</p>
							</div>
							<span class="px-2.5 py-1 rounded-lg text-xs font-bold tabular-nums border {previewNetAnnual < 0 ? 'bg-status-rejected-bg text-status-rejected-text border-status-rejected-text/25' : 'bg-status-approved-bg text-status-approved-text border-brand-green/25'}">
								Net Annual: {formatDays(previewNetAnnual)}d
							</span>
						</div>

						<div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
							<div>
								<label for="st-accrued-ytd" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1">Accrued YTD</label>
								<input
									id="st-accrued-ytd"
									type="number"
									step="0.25"
									min="0"
									max="365"
									bind:value={formAccruedYtd}
									class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark"
								/>
							</div>
							<div>
								<label for="st-used-ytd" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1">Used YTD</label>
								<input
									id="st-used-ytd"
									type="number"
									step="0.25"
									min="0"
									max="365"
									bind:value={formUsedYtd}
									class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark"
								/>
							</div>
							<div>
								<label for="st-sick-used" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1">
									Sick Used <span class="font-normal normal-case">({formatDays(previewSickRemaining)}/{formatDays(formSickAllocation)} left)</span>
								</label>
								<input
									id="st-sick-used"
									type="number"
									step="0.5"
									min="0"
									max="365"
									bind:value={formSickUsed}
									class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark"
								/>
							</div>
							<div>
								<label for="st-deficit" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1">Carried Deficit (≤ 0)</label>
								<input
									id="st-deficit"
									type="number"
									step="0.25"
									min="-60"
									max="0"
									bind:value={formDeficitAmount}
									class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark"
								/>
							</div>
						</div>

						<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
							<div>
								<label for="st-bfw" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1">Brought Forward (BFW)</label>
								<input
									id="st-bfw"
									type="number"
									step="0.25"
									min="0"
									max="365"
									bind:value={formBfwDays}
									class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark"
								/>
							</div>
							<div>
								<label for="st-bfw-expiry" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1">BFW Expiry Date</label>
								<input
									id="st-bfw-expiry"
									type="date"
									bind:value={formBfwExpiryDate}
									class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark"
								/>
							</div>
							{#if compensationEnabled}
								<div>
									<label for="st-comp" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1">TOIL Balance</label>
									<input
										id="st-comp"
										type="number"
										step="0.25"
										min="0"
										max="365"
										bind:value={formCompBalance}
										class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark"
									/>
								</div>
							{/if}
						</div>

						{#if balancesModified}
							<div class="p-3.5 rounded-xl bg-status-pending-bg/70 border border-status-pending-text/25 space-y-1.5">
								<label for="st-bal-reason" class="block text-xs font-bold text-status-pending-text">
									Calibration Reason (required for audit log)
								</label>
								<input
									id="st-bal-reason"
									type="text"
									bind:value={formBalanceReason}
									required
									minlength="5"
									placeholder="e.g. Mid-year onboarding balance transfer or HR reconciliation"
									class="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-agri-border bg-agri-surface text-base sm:text-sm text-agri-ink placeholder:text-agri-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35"
								/>
							</div>
						{/if}
					</div>
				{:else}
					<div>
						<label for="st-pw" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Initial Password (optional)</label>
						<input
							id="st-pw"
							type="password"
							bind:value={formPassword}
							placeholder="Defaults to system temp password"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-agri-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
				{/if}

				<div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-3 border-t border-agri-border">
					<button
						type="button"
						onclick={() => (showStaffModal = false)}
						class="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-lg border border-agri-border bg-agri-surface text-agri-ink hover:bg-brand-blue-soft hover:text-brand-blue text-xs font-semibold cursor-pointer transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={savingStaff}
						class="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-lg bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						{savingStaff ? 'Saving...' : balancesModified ? 'Save Profile & Balances' : 'Save Staff'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Award / Adjust TOIL Modal -->
{#if compensationEnabled && awardTarget}
	<div
		use:focusTrap
		role="dialog"
		aria-modal="true"
		aria-labelledby="toil-modal-title"
		tabindex="-1"
		onclick={(e) => { if (e.target === e.currentTarget) awardTarget = null; }}
		onkeydown={(e) => { if (e.key === 'Escape') awardTarget = null; }}
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in"
	>
		<div class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] sm:max-h-[90vh] pb-[env(safe-area-inset-bottom)] overflow-y-auto animate-modal-pop">
			<div class="sticky top-0 z-10 bg-white/95 backdrop-blur-md px-4 sm:px-6 py-3.5 sm:py-4 border-b border-agri-border flex items-center justify-between">
				<h3 id="toil-modal-title" class="text-base font-bold text-agri-ink text-balance">
					Award / Adjust TOIL — {awardTarget.name}
				</h3>
				<button
					type="button"
					onclick={() => (awardTarget = null)}
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-agri-muted hover:text-agri-ink hover:bg-slate-100 cursor-pointer transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
					aria-label="Close TOIL modal"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</div>
			<form onsubmit={submitAward} class="p-4 sm:p-6 space-y-4 text-sm">
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div>
						<label for="aw-mode" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Action</label>
						<select
							id="aw-mode"
							bind:value={awardMode}
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						>
							<option value="award">Award (+ Days)</option>
							<option value="adjust">Adjust Balance</option>
						</select>
					</div>
					<div>
						<label for="aw-days" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Days</label>
						<input
							id="aw-days"
							type="number"
							step="0.25"
							bind:value={awardDays}
							required
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
				</div>
				<div>
					<label for="aw-reason" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Reason</label>
					<textarea
						id="aw-reason"
						rows="2"
						bind:value={awardReason}
						required
						placeholder="Reason for award or adjustment..."
						class="w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
					></textarea>
				</div>
				<div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-3 border-t border-agri-border">
					<button
						type="button"
						onclick={() => (awardTarget = null)}
						class="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 text-slate-700 text-xs font-semibold cursor-pointer transition-[background-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={awarding}
						class="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						{awarding ? 'Updating...' : 'Apply'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Reset Temporary Password Modal -->
{#if resetPwTarget}
	<div
		use:focusTrap
		role="dialog"
		aria-modal="true"
		aria-labelledby="reset-pw-modal-title"
		tabindex="-1"
		onclick={(e) => { if (e.target === e.currentTarget) closeResetPw(); }}
		onkeydown={(e) => { if (e.key === 'Escape') closeResetPw(); }}
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in"
	>
		<div class="relative glass-modal rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] sm:max-h-[90vh] pb-[env(safe-area-inset-bottom)] overflow-y-auto animate-modal-pop">
			<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px] z-20" aria-hidden="true"></div>
			<div class="sticky top-0 z-10 bg-white/95 backdrop-blur-md px-4 sm:px-6 py-3.5 sm:py-4 border-b border-agri-border flex items-center justify-between gap-2">
				<div class="flex items-center gap-2.5 min-w-0">
					<span class="text-brand-blue shrink-0" aria-hidden="true">
						<i class="fa-solid fa-key text-base"></i>
					</span>
					<h3 id="reset-pw-modal-title" class="text-base font-bold text-agri-ink text-balance truncate">
						Reset Temporary Password
					</h3>
				</div>
				<button
					type="button"
					onclick={closeResetPw}
					disabled={resettingPw}
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-agri-muted hover:text-agri-ink hover:bg-slate-100 disabled:opacity-50 cursor-pointer transition-[background-color,color,opacity] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
					aria-label="Close reset password modal"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</div>

			{#if issuedTempPassword}
				<div class="p-4 sm:p-6 space-y-4 text-sm">
					<div class="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-emerald-900 text-xs flex items-start gap-2.5">
						<i class="fa-solid fa-circle-check text-emerald-700 mt-0.5 shrink-0" aria-hidden="true"></i>
						<div class="space-y-0.5">
							<p class="font-bold">Temporary password issued for {resetPwTarget.name}</p>
							<p class="text-emerald-800 break-all">{resetPwTarget.email}</p>
						</div>
					</div>

					<div class="space-y-1.5">
						<span class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted">
							One-Time Temporary Password
						</span>
						<div class="flex items-center gap-2 p-3 rounded-xl bg-sky-50/90 border border-sky-200/90">
							<code class="flex-1 font-mono text-base font-bold tracking-wide text-agri-ink select-all break-all">
								{issuedTempPassword}
							</code>
							<button
								type="button"
								onclick={copyIssuedPassword}
								class="min-h-[44px] px-3.5 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
							>
								<i class="fa-solid {copiedTempPw ? 'fa-check' : 'fa-copy'}" aria-hidden="true"></i>
								<span>{copiedTempPw ? 'Copied' : 'Copy Password'}</span>
							</button>
						</div>
					</div>

					<div class="p-3 rounded-xl bg-amber-50/80 border border-amber-200/80 text-amber-900 text-xs leading-relaxed">
						<i class="fa-solid fa-shield-halved mr-1.5 text-amber-700" aria-hidden="true"></i>
						Share this password securely with the staff member. It is only displayed once, all active sessions have been revoked, and they will be forced to change it on their next login.
					</div>

					<div class="flex justify-end pt-3 border-t border-agri-border">
						<button
							type="button"
							onclick={closeResetPw}
							class="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green text-white text-xs font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							Done
						</button>
					</div>
				</div>
			{:else}
				<form onsubmit={submitResetPassword} class="p-4 sm:p-6 space-y-4 text-sm">
					<div class="p-3.5 rounded-xl bg-agri-bg/90 border border-agri-border text-xs space-y-1">
						<p class="font-bold text-agri-ink">{resetPwTarget.name}</p>
						<p class="text-agri-muted break-all">{resetPwTarget.email}</p>
						<p class="text-agri-muted pt-1">
							Issuing a temporary password revokes all active sessions and requires the user to set a new password upon next sign-in.
						</p>
					</div>

					<div>
						<label for="reset-custom-pw" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
							Custom Temporary Password (optional)
						</label>
						<input
							id="reset-custom-pw"
							type="password"
							bind:value={resetCustomPassword}
							minlength="8"
							autocomplete="new-password"
							placeholder="Leave blank to auto-generate a secure password"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-brand-blue transition-[border-color,box-shadow] duration-150 ease-out"
						/>
						<p class="text-[11px] text-agri-muted mt-1.5">
							Minimum 8 characters if specified, or leave empty to generate a strong one-time password automatically.
						</p>
					</div>

					<div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-3 border-t border-agri-border">
						<button
							type="button"
							onclick={closeResetPw}
							disabled={resettingPw}
							class="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 disabled:opacity-50 text-slate-700 text-xs font-semibold cursor-pointer transition-[background-color,opacity] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
						>
							Cancel
						</button>
						<button
							type="submit"
							disabled={resettingPw}
							class="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							<i class="fa-solid {resettingPw ? 'fa-circle-notch fa-spin' : 'fa-key'}" aria-hidden="true"></i>
							<span>{resettingPw ? 'Resetting...' : 'Reset Password'}</span>
						</button>
					</div>
				</form>
			{/if}
		</div>
	</div>
{/if}

<!-- Floating Row Actions Dropdown (Viewport-Aware) -->
{#if openActionMenu}
	{@const s = openActionMenu.staff}
	{@const isSelf = s.email.toLowerCase() === currentUserEmail}
	<div
		role="menu"
		aria-label="Actions for {s.name}"
		tabindex="-1"
		onclick={(e) => e.stopPropagation()}
		onkeydown={(e) => {
			if (e.key === 'Escape') closeActionMenu();
		}}
		style="top: {openActionMenu.top}px; right: {openActionMenu.right}px; transform: {openActionMenu.openUp ? 'translateY(-100%)' : 'none'};"
		class="fixed z-50 w-52 rounded-xl bg-agri-surface border border-agri-border shadow-xl py-1.5 text-xs text-agri-ink animate-fade-in"
	>
		<div class="px-3 py-1.5 border-b border-agri-border/75 mb-1">
			<p class="font-bold text-agri-ink truncate">{s.name}</p>
			<p class="text-[11px] text-agri-muted truncate">{s.email}</p>
		</div>

		<button
			type="button"
			role="menuitem"
			onclick={() => {
				closeActionMenu();
				openEdit(s);
			}}
			class="w-full px-3 py-2 text-left hover:bg-agri-bg flex items-center gap-2.5 font-medium text-agri-ink cursor-pointer transition-colors"
		>
			<i class="fa-solid fa-pen-to-square w-3.5 text-center text-agri-muted" aria-hidden="true"></i>
			<span>Edit Profile &amp; Balances</span>
		</button>

		{#if compensationEnabled && !s.isSuperAdmin}
			<button
				type="button"
				role="menuitem"
				onclick={() => {
					closeActionMenu();
					awardTarget = s;
					awardDays = 1;
					awardMode = 'award';
					awardReason = '';
				}}
				class="w-full px-3 py-2 text-left hover:bg-brand-blue-soft hover:text-brand-blue flex items-center gap-2.5 font-medium text-agri-ink cursor-pointer transition-colors"
			>
				<i class="fa-solid fa-clock-rotate-left w-3.5 text-center text-brand-blue" aria-hidden="true"></i>
				<span>Award / Adjust TOIL</span>
			</button>
		{/if}

		<button
			type="button"
			role="menuitem"
			onclick={() => {
				closeActionMenu();
				openResetPw(s);
			}}
			class="w-full px-3 py-2 text-left hover:bg-brand-blue-soft hover:text-brand-blue flex items-center gap-2.5 font-medium text-agri-ink cursor-pointer transition-colors"
		>
			<i class="fa-solid fa-key w-3.5 text-center text-brand-blue" aria-hidden="true"></i>
			<span>Reset Password</span>
		</button>

		{#if !isSelf && !s.isSuperAdmin}
			<div class="my-1 border-t border-agri-border/75" role="separator"></div>
			{#if s.active}
				<button
					type="button"
					role="menuitem"
					disabled={togglingEmail === s.email}
					onclick={() => {
						closeActionMenu();
						requestDeactivate(s.email, s.name);
					}}
					class="w-full px-3 py-2 text-left hover:bg-status-rejected-bg text-status-rejected-text disabled:opacity-50 flex items-center gap-2.5 font-medium cursor-pointer transition-colors"
				>
					<i class="fa-solid fa-user-slash w-3.5 text-center" aria-hidden="true"></i>
					<span>{togglingEmail === s.email ? 'Saving...' : 'Deactivate Account'}</span>
				</button>
			{:else}
				<button
					type="button"
					role="menuitem"
					disabled={togglingEmail === s.email}
					onclick={() => {
						closeActionMenu();
						reactivate(s.email, s.name);
					}}
					class="w-full px-3 py-2 text-left hover:bg-status-approved-bg text-status-approved-text disabled:opacity-50 flex items-center gap-2.5 font-medium cursor-pointer transition-colors"
				>
					<i class="fa-solid fa-user-check w-3.5 text-center" aria-hidden="true"></i>
					<span>{togglingEmail === s.email ? 'Saving...' : 'Reactivate Account'}</span>
				</button>
			{/if}

			{#if isAdmin}
				<button
					type="button"
					role="menuitem"
					disabled={deletingEmail === s.email}
					onclick={() => {
						closeActionMenu();
						requestDelete(s.email, s.name);
					}}
					class="w-full px-3 py-2 text-left hover:bg-status-rejected-bg text-status-rejected-text disabled:opacity-50 flex items-center gap-2.5 font-semibold cursor-pointer transition-colors"
				>
					<i class="fa-solid fa-trash-can w-3.5 text-center" aria-hidden="true"></i>
					<span>{deletingEmail === s.email ? 'Deleting...' : 'Delete Permanently'}</span>
				</button>
			{/if}
		{/if}
	</div>
{/if}

<ConfirmDialog
	open={Boolean(deactivateTarget)}
	title="Deactivate Staff Member"
	message={deactivateTarget
		? `Deactivate ${deactivateTarget.name} (${deactivateTarget.email})? They will no longer be able to sign in or submit leave requests.`
		: ''}
	confirmLabel="Deactivate"
	tone="danger"
	busy={Boolean(togglingEmail)}
	onConfirm={confirmDeactivate}
	onCancel={() => {
		if (!togglingEmail) deactivateTarget = null;
	}}
/>

<ConfirmDialog
	open={Boolean(deleteTarget)}
	title="Permanently Delete Staff Account"
	message={deleteTarget
		? `Permanently delete ${deleteTarget.name} (${deleteTarget.email})? This cannot be undone. Their account and active sessions will be removed, while past leave applications and TOIL records will remain preserved for audit and reports.`
		: ''}
	confirmLabel="Delete Permanently"
	tone="danger"
	busy={Boolean(deletingEmail)}
	onConfirm={confirmDelete}
	onCancel={() => {
		if (!deletingEmail) deleteTarget = null;
	}}
/>
