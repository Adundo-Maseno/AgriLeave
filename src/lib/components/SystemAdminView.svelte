<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type BlackoutPeriod, type GazettedHoliday } from '$lib/api';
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

	async function loadAdmin() {
		loading = true;
		try {
			const [h, b, c, a] = await Promise.all([
				api.getHolidays(),
				api.getBlackouts(),
				api.getSystemConfig().catch(() => ({})),
				api.getAuditLogs(100).catch(() => [])
			]);
			holidays = h;
			blackouts = b;
			config = c;
			auditLogs = a;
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
	<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
		<h1 class="text-xl font-bold text-slate-900">System Administration</h1>
		<p class="text-sm text-slate-500">Monthly accruals, Year-End Rollover, Kenya Gazetted Holidays, Blackout Periods, and Audit Logs.</p>
	</div>

	<div class="flex flex-wrap gap-2">
		{#each [
			{ id: 'operations', label: 'Accrual & Rollover' },
			{ id: 'holidays', label: 'Gazetted Holidays' },
			{ id: 'blackouts', label: 'Blackout Periods' },
			{ id: 'config', label: 'System Config' },
			{ id: 'audit', label: 'Audit Logs' }
		] as tab}
			<button
				type="button"
				onclick={() => (activeTab = tab.id as typeof activeTab)}
				class="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer {activeTab === tab.id
					? 'bg-emerald-600 text-white'
					: 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}"
			>
				{tab.label}
			</button>
		{/each}
	</div>

	{#if loading}
		<div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
			Loading administration controls...
		</div>
	{:else if activeTab === 'operations'}
		<div class="grid grid-cols-1 md:grid-cols-2 gap-6">
			<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
				<div class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
					<i class="fa-solid fa-coins"></i>
				</div>
				<h2 class="text-base font-bold text-slate-900">Monthly Leave Accrual</h2>
				<p class="text-xs text-slate-500 leading-relaxed">
					Credits monthly annual leave entitlement (e.g. 1.75 days) to all eligible active staff and automatically recovers any outstanding leave deficit.
				</p>
				<button
					type="button"
					disabled={runningAccrual}
					onclick={runAccrual}
					class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
				>
					{runningAccrual ? 'Processing Accrual...' : 'Trigger Monthly Accrual'}
				</button>
			</div>

			<div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
				<div class="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
					<i class="fa-solid fa-calendar-check"></i>
				</div>
				<h2 class="text-base font-bold text-slate-900">Year-End Rollover Engine</h2>
				<p class="text-xs text-slate-500 leading-relaxed">
					Rolls over up to 5 unused annual days into Brought Forward (expiring on Easter Sunday), preserves TOIL, and resets annual pools for the target year.
				</p>
				<div class="flex items-center gap-3">
					<input
						type="number"
						bind:value={rolloverYear}
						class="w-28 px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
					/>
					<button
						type="button"
						disabled={runningRollover}
						onclick={runRollover}
						class="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
					>
						{runningRollover ? 'Running Rollover...' : 'Run Year-End Rollover'}
					</button>
				</div>
			</div>

			<div class="md:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
				<div class="flex items-start gap-3">
					<div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
						<i class="fa-solid fa-file-import"></i>
					</div>
					<div>
						<h2 class="text-base font-bold text-slate-900">Import Legacy JSON Data</h2>
						<p class="text-xs text-slate-500 mt-0.5">
							Upload <code class="font-mono text-slate-700">staff_data.json</code> and/or <code class="font-mono text-slate-700">leave_applications.json</code> to seed or update MySQL records idempotently.
						</p>
					</div>
				</div>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div class="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
						<label for="import-staff-json" class="block text-xs font-semibold text-slate-700 mb-1.5">
							Staff Data (<code class="font-mono">staff_data.json</code>)
						</label>
						<input
							id="import-staff-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'staff')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200 file:text-slate-800 file:font-semibold hover:file:bg-slate-300 cursor-pointer"
						/>
						{#if staffFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-1.5">
								<i class="fa-solid fa-circle-check mr-1"></i>{staffFileName} ready
							</p>
						{/if}
					</div>
					<div class="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
						<label for="import-apps-json" class="block text-xs font-semibold text-slate-700 mb-1.5">
							Leave Applications (<code class="font-mono">leave_applications.json</code>)
						</label>
						<input
							id="import-apps-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'apps')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200 file:text-slate-800 file:font-semibold hover:file:bg-slate-300 cursor-pointer"
						/>
						{#if appsFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-1.5">
								<i class="fa-solid fa-circle-check mr-1"></i>{appsFileName} ready
							</p>
						{/if}
					</div>
				</div>
				<button
					type="button"
					disabled={importingJson || (!staffJsonPayload && !appsJsonPayload)}
					onclick={runJsonImport}
					class="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2"
				>
					<i class="fa-solid {importingJson ? 'fa-circle-notch fa-spin' : 'fa-database'}"></i>
					<span>{importingJson ? 'Importing to MySQL...' : 'Import JSON to MySQL'}</span>
				</button>
			</div>
		</div>
	{:else if activeTab === 'holidays'}
		<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
			<form onsubmit={addHoliday} class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4 h-fit">
				<h2 class="text-sm font-bold text-slate-900">Add Gazetted Holiday</h2>
				<div>
					<label for="hol-name" class="block text-xs font-semibold text-slate-600 mb-1">Holiday Name</label>
					<input id="hol-name" type="text" bind:value={holName} required placeholder="e.g. Jamhuri Day" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
				</div>
				<div>
					<label for="hol-date" class="block text-xs font-semibold text-slate-600 mb-1">Date</label>
					<input id="hol-date" type="date" bind:value={holDate} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
				</div>
				<div>
					<label for="hol-desc" class="block text-xs font-semibold text-slate-600 mb-1">Description</label>
					<input id="hol-desc" type="text" bind:value={holDesc} placeholder="Optional note" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
				</div>
				<label class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
					<input type="checkbox" bind:checked={holRecurring} class="rounded border-slate-300 text-emerald-600" />
					<span>Recurring annually</span>
				</label>
				<button type="submit" disabled={savingHol} class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
					{savingHol ? 'Adding...' : 'Add Holiday'}
				</button>
			</form>

			<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
				<div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
					<h2 class="text-sm font-bold text-slate-900">Gazetted Holidays ({holidays.length})</h2>
					<button
						type="button"
						disabled={recalibrating}
						onclick={recalibrate}
						class="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold cursor-pointer"
					>
						<i class="fa-solid fa-arrows-rotate mr-1"></i>
						{recalibrating ? 'Recalibrating...' : 'Recalibrate Overlapping Leaves'}
					</button>
				</div>
				<div class="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
					{#each holidays as h (h.id)}
						<div class="px-6 py-3.5 flex items-center justify-between gap-3 text-xs">
							<div>
								<p class="font-bold text-slate-900">{h.name}</p>
								<p class="text-slate-500">{formatDate(h.date)} {h.description ? `• ${h.description}` : ''}</p>
							</div>
							{#if h.isCustom}
								<button
									type="button"
									onclick={() => removeHoliday(h.id)}
									class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
								>
									Delete
								</button>
							{:else}
								<span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 font-medium">Statutory</span>
							{/if}
						</div>
					{/each}
				</div>
			</div>

			<div class="md:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
				<div class="flex items-start gap-3">
					<div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
						<i class="fa-solid fa-file-import"></i>
					</div>
					<div>
						<h2 class="text-base font-bold text-slate-900">Import Legacy JSON Data</h2>
						<p class="text-xs text-slate-500 mt-0.5">
							Upload <code class="font-mono text-slate-700">staff_data.json</code> and/or <code class="font-mono text-slate-700">leave_applications.json</code> to seed or update MySQL records idempotently.
						</p>
					</div>
				</div>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div class="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
						<label for="import-staff-json" class="block text-xs font-semibold text-slate-700 mb-1.5">
							Staff Data (<code class="font-mono">staff_data.json</code>)
						</label>
						<input
							id="import-staff-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'staff')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200 file:text-slate-800 file:font-semibold hover:file:bg-slate-300 cursor-pointer"
						/>
						{#if staffFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-1.5">
								<i class="fa-solid fa-circle-check mr-1"></i>{staffFileName} ready
							</p>
						{/if}
					</div>
					<div class="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
						<label for="import-apps-json" class="block text-xs font-semibold text-slate-700 mb-1.5">
							Leave Applications (<code class="font-mono">leave_applications.json</code>)
						</label>
						<input
							id="import-apps-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'apps')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200 file:text-slate-800 file:font-semibold hover:file:bg-slate-300 cursor-pointer"
						/>
						{#if appsFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-1.5">
								<i class="fa-solid fa-circle-check mr-1"></i>{appsFileName} ready
							</p>
						{/if}
					</div>
				</div>
				<button
					type="button"
					disabled={importingJson || (!staffJsonPayload && !appsJsonPayload)}
					onclick={runJsonImport}
					class="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2"
				>
					<i class="fa-solid {importingJson ? 'fa-circle-notch fa-spin' : 'fa-database'}"></i>
					<span>{importingJson ? 'Importing to MySQL...' : 'Import JSON to MySQL'}</span>
				</button>
			</div>
		</div>
	{:else if activeTab === 'blackouts'}
		<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
			<form onsubmit={saveBlackout} class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-3.5 h-fit">
				<h2 class="text-sm font-bold text-slate-900">Add Blackout Period</h2>
				<div>
					<label for="bp-name" class="block text-xs font-semibold text-slate-600 mb-1">Period Name</label>
					<input id="bp-name" type="text" bind:value={bpName} required placeholder="e.g. Q4 Audit Freeze" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
				</div>
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="bp-dept" class="block text-xs font-semibold text-slate-600 mb-1">Department</label>
						<select id="bp-dept" bind:value={bpDept} class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white">
							<option value="All">All</option>
							{#each DEPARTMENTS as d}
								<option value={d}>{d}</option>
							{/each}
						</select>
					</div>
					<div>
						<label for="bp-sev" class="block text-xs font-semibold text-slate-600 mb-1">Severity</label>
						<select id="bp-sev" bind:value={bpSeverity} class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white">
							<option value="warning">Warning</option>
							<option value="strict">Strict Block</option>
						</select>
					</div>
				</div>
				<div class="grid grid-cols-2 gap-3">
					<div>
						<label for="bp-start" class="block text-xs font-semibold text-slate-600 mb-1">Start Date</label>
						<input id="bp-start" type="date" bind:value={bpStart} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
					</div>
					<div>
						<label for="bp-end" class="block text-xs font-semibold text-slate-600 mb-1">End Date</label>
						<input id="bp-end" type="date" bind:value={bpEnd} min={bpStart} required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
					</div>
				</div>
				<div>
					<label for="bp-min" class="block text-xs font-semibold text-slate-600 mb-1">Min Staffing</label>
					<input id="bp-min" type="number" min="0" bind:value={bpMinStaff} class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
				</div>
				<div>
					<label for="bp-reason" class="block text-xs font-semibold text-slate-600 mb-1">Reason</label>
					<input id="bp-reason" type="text" bind:value={bpReason} placeholder="Operational reason..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
				</div>
				<button type="submit" disabled={savingBp} class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
					{savingBp ? 'Saving...' : 'Save Blackout Period'}
				</button>
			</form>

			<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
				<div class="px-6 py-4 border-b border-slate-100">
					<h2 class="text-sm font-bold text-slate-900">Configured Blackout Periods ({blackouts.length})</h2>
				</div>
				<div class="divide-y divide-slate-100">
					{#each blackouts as b (b.id)}
						<div class="px-6 py-4 flex items-center justify-between gap-3 text-xs">
							<div>
								<div class="flex items-center gap-2">
									<span class="font-bold text-slate-900">{b.name}</span>
									<span class="px-2 py-0.5 rounded-full font-semibold {b.severity === 'strict' ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}">
										{b.severity}
									</span>
								</div>
								<p class="text-slate-500 mt-0.5">
									{b.department} • {formatDate(b.startDate)} → {formatDate(b.endDate)} • Min staff: {b.minimumStaffing}
								</p>
							</div>
							<button
								type="button"
								onclick={() => removeBlackout(b.id)}
								class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
							>
								Delete
							</button>
						</div>
					{/each}
				</div>
			</div>

			<div class="md:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
				<div class="flex items-start gap-3">
					<div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
						<i class="fa-solid fa-file-import"></i>
					</div>
					<div>
						<h2 class="text-base font-bold text-slate-900">Import Legacy JSON Data</h2>
						<p class="text-xs text-slate-500 mt-0.5">
							Upload <code class="font-mono text-slate-700">staff_data.json</code> and/or <code class="font-mono text-slate-700">leave_applications.json</code> to seed or update MySQL records idempotently.
						</p>
					</div>
				</div>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div class="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
						<label for="import-staff-json" class="block text-xs font-semibold text-slate-700 mb-1.5">
							Staff Data (<code class="font-mono">staff_data.json</code>)
						</label>
						<input
							id="import-staff-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'staff')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200 file:text-slate-800 file:font-semibold hover:file:bg-slate-300 cursor-pointer"
						/>
						{#if staffFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-1.5">
								<i class="fa-solid fa-circle-check mr-1"></i>{staffFileName} ready
							</p>
						{/if}
					</div>
					<div class="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
						<label for="import-apps-json" class="block text-xs font-semibold text-slate-700 mb-1.5">
							Leave Applications (<code class="font-mono">leave_applications.json</code>)
						</label>
						<input
							id="import-apps-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'apps')}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200 file:text-slate-800 file:font-semibold hover:file:bg-slate-300 cursor-pointer"
						/>
						{#if appsFileName}
							<p class="text-[11px] text-emerald-700 font-medium mt-1.5">
								<i class="fa-solid fa-circle-check mr-1"></i>{appsFileName} ready
							</p>
						{/if}
					</div>
				</div>
				<button
					type="button"
					disabled={importingJson || (!staffJsonPayload && !appsJsonPayload)}
					onclick={runJsonImport}
					class="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2"
				>
					<i class="fa-solid {importingJson ? 'fa-circle-notch fa-spin' : 'fa-database'}"></i>
					<span>{importingJson ? 'Importing to MySQL...' : 'Import JSON to MySQL'}</span>
				</button>
			</div>
		</div>
	{:else if activeTab === 'config'}
		<form onsubmit={saveConfig} class="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4 max-w-2xl">
			<h2 class="text-sm font-bold text-slate-900">System Configuration</h2>
			{#if Object.keys(config).length === 0}
				<p class="text-xs text-slate-500">No configurable keys returned.</p>
			{:else}
				<div class="space-y-3">
					{#each Object.keys(config) as key}
						<div>
							<label for={`cfg-${key}`} class="block text-xs font-semibold text-slate-600 mb-1">{key}</label>
							<input id={`cfg-${key}`} type="text" bind:value={config[key]} class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
						</div>
					{/each}
				</div>
				<button type="submit" disabled={savingConfig} class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
					{savingConfig ? 'Saving...' : 'Save Configuration'}
				</button>
			{/if}
		</form>
	{:else}
		<div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
			<div class="px-6 py-4 border-b border-slate-100">
				<h2 class="text-sm font-bold text-slate-900">Recent Audit Logs ({auditLogs.length})</h2>
			</div>
			<div class="divide-y divide-slate-100 max-h-[520px] overflow-y-auto text-xs">
				{#each auditLogs as log (log.id)}
					<div class="px-6 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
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
