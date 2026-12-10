<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type BlackoutPeriod, type GazettedHoliday, type SystemHealth } from '$lib/api';
	import { DEPARTMENTS, formatDate } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let activeTab = $state<'operations' | 'holidays' | 'blackouts' | 'config' | 'audit'>('operations');
	let loading = $state(true);

	let runningAccrual = $state(false);
	let rolloverYear = $state(new Date().getFullYear() + 1);
	let runningRollover = $state(false);
	let staffJsonPayload = $state<unknown>(null);
	let appsJsonPayload = $state<unknown>(null);
	let staffFileName = $state('');
	let appsFileName = $state('');
	let importingJson = $state(false);

	let holidays = $state<GazettedHoliday[]>([]);
	let holName = $state('');
	let holDate = $state('');
	let holDesc = $state('');
	let holRecurring = $state(false);
	let savingHol = $state(false);
	let recalibrating = $state(false);

	let blackouts = $state<BlackoutPeriod[]>([]);
	let bpName = $state('');
	let bpDept = $state('All');
	let bpStart = $state('');
	let bpEnd = $state('');
	let bpSeverity = $state<'warning' | 'strict'>('warning');
	let bpMinStaff = $state(2);
	let bpReason = $state('');
	let savingBp = $state(false);

	let config = $state<Record<string, string>>({});
	let savingConfig = $state(false);
	let auditLogs = $state<{ id: number; action: string; performedBy: string | null; details: unknown; createdAt: string }[]>([]);
	let health = $state<SystemHealth | null>(null);
	let checkingHealth = $state(false);

	async function refreshHealth() {
		checkingHealth = true;
		try {
			health = await api.getSystemHealth();
		} catch {
			// ignore
		} finally {
			checkingHealth = false;
		}
	}

	async function loadAdmin() {
		loading = true;
		try {
			const [h, b, c, a, sysHealth] = await Promise.all([
				api.getHolidays(),
				api.getBlackouts(),
				api.getSystemConfig().catch(() => ({})),
				api.getAuditLogs(100).catch(() => []),
				api.getSystemHealth().catch(() => null)
			]);
			holidays = h;
			blackouts = b;
			config = c;
			auditLogs = a;
			health = sysHealth;
		} catch {
			// handled by apiFetch
		} finally {
			loading = false;
		}
	}

	onMount(loadAdmin);

	async function runAccrual() {
		if (!confirm('Run monthly leave accrual for all eligible active staff?')) return;
		runningAccrual = true;
		try {
			const res = await api.triggerMonthlyAccrual();
			notifySuccess(res.message || `Accrual processed for ${res.processedCount ?? 0} staff.`);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Accrual failed.');
		} finally {
			runningAccrual = false;
		}
	}

	async function runRollover() {
		if (!confirm(`Execute Year-End Rollover into ${rolloverYear}? This will carry forward up to 5 annual days (expiring at Easter) and record deficit carryovers.`)) return;
		runningRollover = true;
		try {
			const res = await api.triggerYearEndRollover(rolloverYear);
			notifySuccess(res.message || `Year-end rollover completed for ${res.processedCount ?? 0} staff.`);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Rollover failed.');
		} finally {
			runningRollover = false;
		}
	}

	async function handleJsonFileSelect(e: Event, kind: 'staff' | 'apps') {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		try {
			const parsed = JSON.parse(await file.text());
			if (kind === 'staff') {
				staffJsonPayload = parsed;
				staffFileName = file.name;
			} else {
				appsJsonPayload = parsed;
				appsFileName = file.name;
			}
		} catch {
			notifyError(`Invalid JSON file: ${file.name}`);
			input.value = '';
		}
	}

	async function runJsonImport() {
		if (!staffJsonPayload && !appsJsonPayload) {
			notifyError('Select staff_data.json and/or leave_applications.json first.');
			return;
		}
		importingJson = true;
		try {
			const res = await api.importJsonData({
				staffJson: staffJsonPayload,
				applicationsJson: appsJsonPayload
			});
			notifySuccess(
				`Imported ${res.staffImported} staff and ${res.applicationsImported} leave application(s).`
			);
			staffJsonPayload = null;
			appsJsonPayload = null;
			staffFileName = '';
			appsFileName = '';
			await loadAdmin();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'JSON import failed.');
		} finally {
			importingJson = false;
		}
	}

	async function addHoliday(e: SubmitEvent) {
		e.preventDefault();
		savingHol = true;
		try {
			await api.addHoliday({
				name: holName.trim(),
				date: holDate,
				description: holDesc.trim() || undefined,
				isRecurring: holRecurring
			});
			notifySuccess('Gazetted holiday added.');
			holName = '';
			holDate = '';
			holDesc = '';
			holRecurring = false;
			holidays = await api.getHolidays();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to add holiday.');
		} finally {
			savingHol = false;
		}
	}

	async function removeHoliday(holidayId: string) {
		try {
			await api.deleteHoliday(holidayId);
			notifySuccess('Holiday removed.');
			holidays = await api.getHolidays();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to remove holiday.');
		}
	}

	async function recalibrate() {
		recalibrating = true;
		try {
			const res = await api.recalibrateHolidays();
			notifySuccess(res.message || `Recalibrated ${res.updatedCount ?? 0} overlapping leave applications.`);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Recalibration failed.');
		} finally {
			recalibrating = false;
		}
	}

	async function saveBlackout(e: SubmitEvent) {
		e.preventDefault();
		savingBp = true;
		try {
			await api.saveBlackout({
				name: bpName.trim(),
				department: bpDept,
				startDate: bpStart,
				endDate: bpEnd,
				severity: bpSeverity,
				minimumStaffing: bpMinStaff,
				reason: bpReason.trim() || undefined
			});
			notifySuccess('Blackout period saved.');
			bpName = '';
			bpStart = '';
			bpEnd = '';
			bpReason = '';
			blackouts = await api.getBlackouts();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to save blackout period.');
		} finally {
			savingBp = false;
		}
	}

	async function removeBlackout(periodId: string) {
		try {
			await api.deleteBlackout(periodId);
			notifySuccess('Blackout period deleted.');
			blackouts = await api.getBlackouts();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to delete blackout period.');
		}
	}

	async function saveConfig(e: SubmitEvent) {
		e.preventDefault();
		savingConfig = true;
		try {
			await api.saveSystemConfig(config);
			notifySuccess('System configuration saved.');
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to save configuration.');
		} finally {
			savingConfig = false;
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Page Header -->
	<div class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-6 shadow-xs">
		<h1 class="text-xl font-bold tracking-tight text-slate-900 text-balance">System Administration</h1>
		<p class="text-sm text-slate-500 text-pretty mt-0.5">
			Monthly accruals, Year-End Rollover, Kenya Gazetted Holidays, Blackout Periods, and Audit Logs.
		</p>
	</div>

	<!-- Segmented Navigation Tabs -->
	<div class="inline-flex flex-wrap p-1 rounded-xl bg-slate-100/90 border border-slate-200/80 gap-1">
		{#each [
			{ id: 'operations', label: 'Operations' },
			{ id: 'holidays', label: 'Holidays' },
			{ id: 'blackouts', label: 'Blackouts' },
			{ id: 'config', label: 'Configuration' },
			{ id: 'audit', label: 'Audit Logs' }
		] as tab}
			<button
				type="button"
				onclick={() => (activeTab = tab.id as typeof activeTab)}
				class="px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out {activeTab === tab.id
					? 'bg-white text-slate-900 shadow-xs border border-slate-200/70'
					: 'text-slate-600 hover:text-slate-900 border border-transparent'}"
			>
				{tab.label}
			</button>
		{/each}
	</div>

	{#if loading}
		<div class="bg-white rounded-2xl border border-slate-200/80 p-12 text-center text-sm text-slate-500 shadow-xs">
			<i class="fa-solid fa-circle-notch fa-spin mr-2 text-emerald-600"></i>Loading administration controls...
		</div>
	{:else if activeTab === 'operations'}
		<div class="grid grid-cols-1 md:grid-cols-2 gap-6">
			<!-- Monthly Leave Accrual -->
			<div class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4">
				<div class="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center">
					<i class="fa-solid fa-coins"></i>
				</div>
				<div>
					<h2 class="text-base font-bold text-slate-900 text-balance">Monthly Leave Accrual</h2>
					<p class="text-xs text-slate-500 leading-relaxed text-pretty mt-1">
						Credits monthly annual leave entitlement (e.g. 1.75 days) to all eligible active staff and automatically recovers any outstanding leave deficit.
					</p>
				</div>
				<button
					type="button"
					disabled={runningAccrual}
					onclick={runAccrual}
					class="min-h-[40px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					{runningAccrual ? 'Processing Accrual...' : 'Trigger Monthly Accrual'}
				</button>
			</div>

			<!-- Year-End Rollover Engine -->
			<div class="bg-white shade-card-blue rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4">
				<div class="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200/70 text-sky-700 flex items-center justify-center">
					<i class="fa-solid fa-calendar-check"></i>
				</div>
				<div>
					<h2 class="text-base font-bold text-slate-900 text-balance">Year-End Rollover Engine</h2>
					<p class="text-xs text-slate-500 leading-relaxed text-pretty mt-1">
						Rolls over up to 5 unused annual days into Brought Forward (expiring on Easter Sunday), preserves TOIL, and resets annual pools for the target year.
					</p>
				</div>
				<div class="flex items-center gap-3">
					<input
						type="number"
						bind:value={rolloverYear}
						class="w-28 px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm font-semibold bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
					<button
						type="button"
						disabled={runningRollover}
						onclick={runRollover}
						class="min-h-[40px] px-4 py-2.5 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
					>
						{runningRollover ? 'Running Rollover...' : 'Run Year-End Rollover'}
					</button>
				</div>
			</div>

			<!-- System Diagnostics -->
			<div class="md:col-span-2 bg-white shade-card-slate rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4">
				<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
					<div class="flex items-start gap-3">
						<div class="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200/70 text-sky-700 flex items-center justify-center shrink-0">
							<i class="fa-solid fa-heart-pulse"></i>
						</div>
						<div>
							<h2 class="text-base font-bold text-slate-900 text-balance">System Diagnostics</h2>
							<p class="text-xs text-slate-500 mt-0.5 text-pretty">
								Live database connectivity, schema tables, active admins, and Google OAuth readiness.
							</p>
						</div>
					</div>
					<button
						type="button"
						disabled={checkingHealth}
						onclick={refreshHealth}
						class="min-h-[38px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200/90 disabled:opacity-50 text-slate-700 text-xs font-semibold cursor-pointer inline-flex items-center gap-2 shrink-0 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
					>
						<i class="fa-solid {checkingHealth ? 'fa-circle-notch fa-spin' : 'fa-rotate'}"></i>
						<span>{checkingHealth ? 'Checking...' : 'Run Diagnostics'}</span>
					</button>
				</div>

				{#if health}
					<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
						<div class="p-3.5 rounded-xl border {health.dbConnected ? 'shade-card-emerald bg-emerald-50/50 border-emerald-200/80' : 'shade-card-rose bg-rose-50/50 border-rose-200/80'}">
							<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">Database</span>
							<div class="mt-1.5 flex items-center gap-1.5 font-bold {health.dbConnected ? 'text-emerald-700' : 'text-rose-700'}">
								<i class="fa-solid {health.dbConnected ? 'fa-circle-check' : 'fa-circle-xmark'}"></i>
								<span>{health.dbConnected ? 'Connected' : 'Disconnected'}</span>
							</div>
						</div>
						<div class="p-3.5 rounded-xl border {health.hasStaffTable && health.hasSessionsTable ? 'shade-card-emerald bg-emerald-50/50 border-emerald-200/80' : 'shade-card-amber bg-amber-50/50 border-amber-200/80'}">
							<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">Tables Status</span>
							<div class="mt-1.5 font-bold text-slate-900 tabular-nums">
								{health.tablesCount ?? 0} tables
								<span class="font-normal text-slate-600 block text-[11px] mt-0.5">
									staff: {health.hasStaffTable ? 'OK' : 'Missing'} • sessions: {health.hasSessionsTable ? 'OK' : 'Missing'}
								</span>
							</div>
						</div>
						<div class="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/70">
							<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">Active Admins</span>
							<div class="mt-1.5 text-base font-extrabold text-slate-900 tabular-nums">
								{health.activeAdminsCount ?? 0}
							</div>
						</div>
						<div class="p-3.5 rounded-xl border {health.googleOAuthConfigured ? 'shade-card-emerald bg-emerald-50/50 border-emerald-200/80' : 'shade-card-amber bg-amber-50/50 border-amber-200/80'}">
							<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">Google OAuth</span>
							<div class="mt-1.5 font-bold {health.googleOAuthConfigured ? 'text-emerald-700' : 'text-amber-700'}">
								{health.googleOAuthConfigured ? 'Configured' : 'Not Configured'}
							</div>
						</div>
					</div>
					{#if health.error}
						<div class="p-3.5 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-700 text-xs">
							{health.errorCode ? `[${health.errorCode}] ` : ''}{health.error}
						</div>
					{/if}
				{:else}
					<p class="text-xs text-slate-500">Diagnostics unavailable. Click "Run Diagnostics" to check system health.</p>
				{/if}
			</div>

			<!-- Legacy JSON Import -->
			<div class="md:col-span-2 bg-white shade-card-amber rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4">
				<div class="flex items-start gap-3">
					<div class="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200/70 text-amber-600 flex items-center justify-center shrink-0">
						<i class="fa-solid fa-file-import"></i>
					</div>
					<div>
						<h2 class="text-base font-bold text-slate-900 text-balance">Import Legacy JSON Data</h2>
						<p class="text-xs text-slate-500 mt-0.5 text-pretty">
							Upload <code class="font-mono text-slate-700">staff_data.json</code> and/or <code class="font-mono text-slate-700">leave_applications.json</code> to seed or update MySQL records idempotently.
						</p>
					</div>
				</div>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div class="p-4 rounded-xl border border-dashed border-slate-300/90 bg-slate-50/70">
						<label for="import-staff-json" class="block text-xs font-semibold text-slate-700 mb-2">
							Staff Data (<code class="font-mono">staff_data.json</code>)
						</label>
						<input
							id="import-staff-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'staff')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200/80 file:text-slate-800 file:font-semibold hover:file:bg-slate-300/80 cursor-pointer"
						/>
						{#if staffFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-2">
								<i class="fa-solid fa-circle-check mr-1"></i>{staffFileName} ready
							</p>
						{/if}
					</div>
					<div class="p-4 rounded-xl border border-dashed border-slate-300/90 bg-slate-50/70">
						<label for="import-apps-json" class="block text-xs font-semibold text-slate-700 mb-2">
							Leave Applications (<code class="font-mono">leave_applications.json</code>)
						</label>
						<input
							id="import-apps-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'apps')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200/80 file:text-slate-800 file:font-semibold hover:file:bg-slate-300/80 cursor-pointer"
						/>
						{#if appsFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-2">
								<i class="fa-solid fa-circle-check mr-1"></i>{appsFileName} ready
							</p>
						{/if}
					</div>
				</div>
				<button
					type="button"
					disabled={importingJson || (!staffJsonPayload && !appsJsonPayload)}
					onclick={runJsonImport}
					class="min-h-[40px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					<i class="fa-solid {importingJson ? 'fa-circle-notch fa-spin' : 'fa-database'}"></i>
					<span>{importingJson ? 'Importing to MySQL...' : 'Import JSON to MySQL'}</span>
				</button>
			</div>
		</div>
	{:else if activeTab === 'holidays'}
		<div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
			<form onsubmit={addHoliday} class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4">
				<h2 class="text-sm font-bold text-slate-900 text-balance">Add Gazetted Holiday</h2>
				<div>
					<label for="hol-name" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Holiday Name</label>
					<input
						id="hol-name"
						type="text"
						bind:value={holName}
						required
						placeholder="e.g. Jamhuri Day"
						class="w-full px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
				</div>
				<div>
					<label for="hol-date" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Date</label>
					<input
						id="hol-date"
						type="date"
						bind:value={holDate}
						required
						class="w-full px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
				</div>
				<div>
					<label for="hol-desc" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Description</label>
					<input
						id="hol-desc"
						type="text"
						bind:value={holDesc}
						placeholder="Optional note"
						class="w-full px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
				</div>
				<label class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none py-1">
					<input type="checkbox" bind:checked={holRecurring} class="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500/40 cursor-pointer" />
					<span>Recurring annually</span>
				</label>
				<button
					type="submit"
					disabled={savingHol}
					class="w-full min-h-[40px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					{savingHol ? 'Adding...' : 'Add Holiday'}
				</button>
			</form>

			<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
				<div class="shade-card-slate px-6 py-4 border-b border-slate-200/70 flex flex-wrap items-center justify-between gap-3">
					<div class="flex items-center gap-2">
						<h2 class="text-sm font-bold text-slate-900 text-balance">Gazetted Holidays</h2>
						<span class="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums">
							{holidays.length}
						</span>
					</div>
					<button
						type="button"
						disabled={recalibrating}
						onclick={recalibrate}
						class="min-h-[34px] px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 text-xs font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98]"
					>
						<i class="fa-solid fa-arrows-rotate {recalibrating ? 'fa-spin' : ''} mr-1.5"></i>
						{recalibrating ? 'Recalibrating...' : 'Recalibrate Overlapping Leaves'}
					</button>
				</div>
				<div class="divide-y divide-slate-200/60 max-h-[460px] overflow-y-auto">
					{#each holidays as h (h.id)}
						<div class="px-6 py-3.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
							<div>
								<p class="font-bold text-slate-900">{h.name}</p>
								<p class="text-slate-500 mt-0.5 tabular-nums">{formatDate(h.date)} {h.description ? `• ${h.description}` : ''}</p>
							</div>
							{#if h.isCustom}
								<button
									type="button"
									onclick={() => removeHoliday(h.id)}
									class="min-h-[30px] px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200/70 text-rose-700 font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97]"
								>
									Delete
								</button>
							{:else}
								<span class="px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-200/70 text-slate-600 font-medium">Statutory</span>
							{/if}
						</div>
					{/each}
				</div>
			</div>
		</div>
	{:else if activeTab === 'blackouts'}
		<div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
			<form onsubmit={saveBlackout} class="bg-white shade-card-amber rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-3.5">
				<h2 class="text-sm font-bold text-slate-900 text-balance">Add Blackout Period</h2>
				<div>
					<label for="bp-name" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Period Name</label>
					<input
						id="bp-name"
						type="text"
						bind:value={bpName}
						required
						placeholder="e.g. Q4 Audit Freeze"
						class="w-full px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
				</div>
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="bp-dept" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Department</label>
						<select
							id="bp-dept"
							bind:value={bpDept}
							class="w-full px-3 py-2 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
						>
							<option value="All">All</option>
							{#each DEPARTMENTS as d}
								<option value={d}>{d}</option>
							{/each}
						</select>
					</div>
					<div>
						<label for="bp-sev" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Severity</label>
						<select
							id="bp-sev"
							bind:value={bpSeverity}
							class="w-full px-3 py-2 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
						>
							<option value="warning">Warning</option>
							<option value="strict">Strict Block</option>
						</select>
					</div>
				</div>
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="bp-start" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Start Date</label>
						<input
							id="bp-start"
							type="date"
							bind:value={bpStart}
							required
							class="w-full px-3 py-2 rounded-xl border border-slate-200/90 text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div>
						<label for="bp-end" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">End Date</label>
						<input
							id="bp-end"
							type="date"
							bind:value={bpEnd}
							min={bpStart}
							required
							class="w-full px-3 py-2 rounded-xl border border-slate-200/90 text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
				</div>
				<div>
					<label for="bp-min" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Min Staffing</label>
					<input
						id="bp-min"
						type="number"
						min="0"
						bind:value={bpMinStaff}
						class="w-full px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
				</div>
				<div>
					<label for="bp-reason" class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Reason</label>
					<input
						id="bp-reason"
						type="text"
						bind:value={bpReason}
						placeholder="Operational reason..."
						class="w-full px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
				</div>
				<button
					type="submit"
					disabled={savingBp}
					class="w-full min-h-[40px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					{savingBp ? 'Saving...' : 'Save Blackout Period'}
				</button>
			</form>

			<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
				<div class="shade-card-slate px-6 py-4 border-b border-slate-200/70 flex items-center justify-between">
					<h2 class="text-sm font-bold text-slate-900 text-balance">Configured Blackout Periods</h2>
					<span class="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums">
						{blackouts.length}
					</span>
				</div>
				<div class="divide-y divide-slate-200/60">
					{#each blackouts as b (b.id)}
						<div class="px-6 py-4 flex items-center justify-between gap-3 text-xs hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
							<div>
								<div class="flex items-center gap-2">
									<span class="font-bold text-slate-900">{b.name}</span>
									<span class="px-2.5 py-0.5 rounded-full font-semibold {b.severity === 'strict' ? 'bg-rose-50 text-rose-700 border border-rose-200/80' : 'bg-amber-50 text-amber-700 border border-amber-200/80'}">
										{b.severity}
									</span>
								</div>
								<p class="text-slate-500 mt-1 tabular-nums">
									{b.department} • {formatDate(b.startDate)} → {formatDate(b.endDate)} • Min staff: {b.minimumStaffing}
								</p>
							</div>
							<button
								type="button"
								onclick={() => removeBlackout(b.id)}
								class="min-h-[30px] px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200/70 text-rose-700 font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.97]"
							>
								Delete
							</button>
						</div>
					{/each}
				</div>
			</div>
		</div>
	{:else if activeTab === 'config'}
		<form onsubmit={saveConfig} class="bg-white shade-card-slate rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4 max-w-2xl">
			<h2 class="text-sm font-bold text-slate-900 text-balance">System Configuration</h2>
			{#if Object.keys(config).length === 0}
				<p class="text-xs text-slate-500">No configurable keys returned.</p>
			{:else}
				<div class="space-y-3.5">
					{#each Object.keys(config) as key}
						<div>
							<label for={`cfg-${key}`} class="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">{key}</label>
							<input
								id={`cfg-${key}`}
								type="text"
								bind:value={config[key]}
								class="w-full px-3.5 py-2 rounded-xl border border-slate-200/90 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
					{/each}
				</div>
				<button
					type="submit"
					disabled={savingConfig}
					class="min-h-[40px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98]"
				>
					{savingConfig ? 'Saving...' : 'Save Configuration'}
				</button>
			{/if}
		</form>
	{:else}
		<div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
			<div class="shade-card-slate px-6 py-4 border-b border-slate-200/70 flex items-center justify-between">
				<h2 class="text-sm font-bold text-slate-900 text-balance">Recent Audit Logs</h2>
				<span class="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 tabular-nums">
					{auditLogs.length}
				</span>
			</div>
			<div class="divide-y divide-slate-200/60 max-h-[520px] overflow-y-auto text-xs">
				{#each auditLogs as log (log.id)}
					<div class="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 hover:bg-slate-50/50 transition-[background-color] duration-150 ease-out">
						<div>
							<span class="font-bold text-slate-900">{log.action}</span>
							<span class="text-slate-500 ml-2">by {log.performedBy || 'System'}</span>
						</div>
						<span class="text-slate-400 tabular-nums">{log.createdAt}</span>
					</div>
				{/each}
			</div>
		</div>
	{/if}
</div>
