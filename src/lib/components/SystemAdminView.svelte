<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type BlackoutPeriod, type GazettedHoliday, type SystemHealth } from '$lib/api';
	import { appState } from '$lib/nav.svelte';
	import { DEPARTMENTS, formatDate } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import { focusTrap } from '$lib/actions/focusTrap';

	type AdminTab = 'operations' | 'holidays' | 'blackouts' | 'config' | 'audit';

	let activeTab = $state<AdminTab>('operations');
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let deletingHolidayId = $state<string | null>(null);
	let deletingBlackoutId = $state<string | null>(null);

	let runningAccrual = $state(false);
	let runningHeartbeat = $state(false);
	let heartbeatResult = $state<{
		date: string;
		awayTodayCount: number;
		expiredBfwUpdated: number;
		message: string;
	} | null>(null);
	let rolloverYear = $state(new Date().getFullYear() + 1);
	let runningRollover = $state(false);
	let staffJsonPayload = $state<unknown>(null);
	let appsJsonPayload = $state<unknown>(null);
	let staffFileName = $state('');
	let appsFileName = $state('');
	let importingJson = $state(false);

	// Danger Zone: Clear All System Data (Super Admin only)
	let showClearDataModal = $state(false);
	let clearPhrase = $state('');
	let clearPassword = $state('');
	let showClearPassword = $state(false);
	let clearingData = $state(false);
	let clearError = $state('');
	let lastClearSummary = $state<{
		preservedSuperAdmin: string;
		deleted: {
			staff: number;
			sessions: number;
			leaveApplications: number;
			compensationClaims: number;
			compensationAwards: number;
			blackoutPeriods: number;
			annualResetLogs: number;
			auditLogs: number;
		};
	} | null>(null);

	function openClearDataModal() {
		clearPhrase = '';
		clearPassword = '';
		showClearPassword = false;
		clearError = '';
		showClearDataModal = true;
	}

	async function executeClearSystemData(e: SubmitEvent) {
		e.preventDefault();
		clearError = '';
		if (clearPhrase.trim() !== 'CLEAR ALL DATA') {
			clearError = 'Please type CLEAR ALL DATA exactly to confirm.';
			return;
		}
		if (!clearPassword) {
			clearError = 'Please enter your current Super Admin password.';
			return;
		}
		clearingData = true;
		try {
			const res = await api.clearSystemData(clearPhrase.trim(), clearPassword);
			lastClearSummary = {
				preservedSuperAdmin: res.preservedSuperAdmin,
				deleted: res.deleted
			};
			showClearDataModal = false;
			clearPhrase = '';
			clearPassword = '';
			notifySuccess(
				`System data cleared. Preserved Super Admin (${res.preservedSuperAdmin}), system configuration, and custom holidays.`
			);
			await Promise.all([refreshBootstrap(), loadAdmin()]);
		} catch (err) {
			clearError = err instanceof ApiError ? err.message : 'Failed to clear system data.';
		} finally {
			clearingData = false;
		}
	}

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
	let newConfigKey = $state('');
	let newConfigValue = $state('');
	let auditLogs = $state<{ id: number; action: string; performedBy: string | null; details: unknown; createdAt: string }[]>([]);
	let auditSearch = $state('');
	let auditActionFilter = $state('ALL');
	let refreshingAudit = $state(false);

	const auditActionOptions = $derived(
		Array.from(new Set(auditLogs.map((l) => l.action).filter(Boolean))).sort((a, b) =>
			a.localeCompare(b)
		)
	);

	const filteredAuditLogs = $derived.by(() => {
		const q = auditSearch.trim().toLowerCase();
		return auditLogs.filter((log) => {
			if (auditActionFilter !== 'ALL' && log.action !== auditActionFilter) return false;
			if (!q) return true;
			const actionMatch = log.action.toLowerCase().includes(q);
			const actorMatch = (log.performedBy || 'System').toLowerCase().includes(q);
			const detailsText = formatAuditDetails(log.details)?.toLowerCase() ?? '';
			return actionMatch || actorMatch || detailsText.includes(q);
		});
	});

	async function refreshAuditLogs() {
		if (refreshingAudit) return;
		refreshingAudit = true;
		try {
			auditLogs = await api.getAuditLogs(150);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to refresh audit logs.');
		} finally {
			refreshingAudit = false;
		}
	}

	const FEATURE_TOGGLES = [
		{ key: 'feature_ai_assistant', label: 'AI Leave Assistant' },
		{ key: 'feature_calendar_sync', label: 'Google Calendar Sync' },
		{ key: 'feature_vacation_responder', label: 'Vacation Responder' },
		{ key: 'feature_multi_tier_approval', label: 'Multi-Tier Approval (Supervisor + HR)' },
		{ key: 'feature_blackout_periods', label: 'Blackout Periods' },
		{ key: 'feature_minimum_staffing', label: 'Minimum Staffing Checks' },
		{ key: 'feature_hourly_leave', label: 'Hourly Leave Mode' },
		{ key: 'feature_handover_tasks', label: 'Handover Task Checklists' },
		{ key: 'feature_compensation_leave', label: 'Compensation (TOIL) Claims' }
	] as const;

	const ALERT_TOGGLES = [
		{ key: 'alert_applicant_status', label: 'Applicant Status Updates' },
		{ key: 'alert_supervisor_submission', label: 'Supervisor Submission Alerts' },
		{ key: 'alert_hr_escalation', label: 'HR Escalation Alerts' },
		{ key: 'alert_handover_assignment', label: 'Handover Assignment Alerts' },
		{ key: 'alert_easter_forfeiture', label: 'Easter Forfeiture Warnings' }
	] as const;

	const GOVERNANCE_TOGGLE_KEYS = new Set<string>([
		...FEATURE_TOGGLES.map((t) => t.key),
		...ALERT_TOGGLES.map((t) => t.key)
	]);

	const generalConfigKeys = $derived(
		Object.keys(config).filter((k) => !GOVERNANCE_TOGGLE_KEYS.has(k))
	);
	const blackoutsEnabled = $derived(
		(config.feature_blackout_periods ?? appState.bootstrap?.dashboard?.config?.feature_blackout_periods) !== 'false'
	);
	const visibleTabs = $derived<{ id: AdminTab; label: string }[]>(
		[
			{ id: 'operations', label: 'Operations' },
			{ id: 'holidays', label: 'Holidays' },
			...(blackoutsEnabled ? [{ id: 'blackouts' as const, label: 'Blackouts' }] : []),
			{ id: 'config', label: 'Configuration' },
			{ id: 'audit', label: 'Audit Logs' }
		]
	);

	function handleAdminTabKeydown(e: KeyboardEvent) {
		const tabs = visibleTabs;
		const idx = tabs.findIndex((t) => t.id === activeTab);
		if (idx === -1) return;
		let nextIdx = -1;
		if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
		else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
		else if (e.key === 'Home') nextIdx = 0;
		else if (e.key === 'End') nextIdx = tabs.length - 1;
		if (nextIdx === -1) return;
		e.preventDefault();
		const nextId = tabs[nextIdx].id;
		activeTab = nextId;
		const btn = document.getElementById(`admin-tab-${nextId}`);
		btn?.focus();
	}
	let health = $state<SystemHealth | null>(null);
	let checkingHealth = $state(false);

	let pendingConfirm = $state<{
		title: string;
		message: string;
		confirmLabel: string;
		tone: 'brand' | 'danger' | 'blue';
		action: () => Promise<void>;
	} | null>(null);

	const confirmBusy = $derived(
		runningAccrual || runningRollover || Boolean(deletingHolidayId) || Boolean(deletingBlackoutId)
	);

	async function executeConfirm() {
		if (!pendingConfirm || confirmBusy) return;
		const fn = pendingConfirm.action;
		try {
			await fn();
		} finally {
			pendingConfirm = null;
		}
	}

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
		loadError = null;
		try {
			const [h, b, c, a, sysHealth] = await Promise.all([
				api.getHolidays(),
				api.getBlackouts(),
				api.getSystemConfig().catch(() => ({} as Record<string, string>)),
				api.getAuditLogs(100).catch(() => []),
				api.getSystemHealth().catch(() => null)
			]);
			holidays = h;
			blackouts = b;
			config = c;
			auditLogs = a;
			health = sysHealth;
			if (
				activeTab === 'blackouts' &&
				(c.feature_blackout_periods ?? appState.bootstrap?.dashboard?.config?.feature_blackout_periods) === 'false'
			) {
				activeTab = 'operations';
			}
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Failed to load administration data.';
		} finally {
			loading = false;
		}
	}

	onMount(loadAdmin);

	function requestAccrual() {
		if (runningAccrual) return;
		pendingConfirm = {
			title: 'Trigger Monthly Leave Accrual',
			message:
				'Run monthly leave accrual for all eligible active staff? This will credit monthly annual leave entitlement and automatically recover any outstanding leave deficit.',
			confirmLabel: 'Run Accrual',
			tone: 'brand',
			action: runAccrual
		};
	}

	async function runAccrual() {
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

	async function runHeartbeat() {
		runningHeartbeat = true;
		try {
			const res = await api.triggerDailyHeartbeat();
			heartbeatResult = res;
			notifySuccess(
				res.message ||
					`Daily heartbeat complete: ${res.awayTodayCount} away today, ${res.expiredBfwUpdated} expired BFW updated.`
			);
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Daily heartbeat failed.');
		} finally {
			runningHeartbeat = false;
		}
	}

	function requestRollover() {
		if (runningRollover) return;
		const targetYear = rolloverYear;
		pendingConfirm = {
			title: `Execute Year-End Rollover (${targetYear})`,
			message: `Execute Year-End Rollover into ${targetYear}? This will carry forward up to 21 annual days (expiring at Easter) and record deficit carryovers.`,
			confirmLabel: 'Run Rollover',
			tone: 'blue',
			action: () => runRollover(targetYear)
		};
	}

	async function runRollover(targetYear = rolloverYear) {
		runningRollover = true;
		try {
			const res = await api.triggerYearEndRollover(targetYear);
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

	function requestRemoveHoliday(holiday: GazettedHoliday) {
		if (deletingHolidayId) return;
		pendingConfirm = {
			title: 'Delete Gazetted Holiday',
			message: `Delete the custom gazetted holiday "${holiday.name}" (${formatDate(holiday.date)})?`,
			confirmLabel: 'Delete Holiday',
			tone: 'danger',
			action: () => removeHoliday(holiday.id)
		};
	}

	async function removeHoliday(holidayId: string) {
		if (deletingHolidayId) return;
		deletingHolidayId = holidayId;
		try {
			await api.deleteHoliday(holidayId);
			notifySuccess('Holiday removed.');
			holidays = await api.getHolidays();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to remove holiday.');
		} finally {
			deletingHolidayId = null;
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

	function requestRemoveBlackout(period: BlackoutPeriod) {
		if (deletingBlackoutId) return;
		pendingConfirm = {
			title: 'Delete Blackout Period',
			message: `Delete the blackout period "${period.name}" (${formatDate(period.startDate)} → ${formatDate(period.endDate)})?`,
			confirmLabel: 'Delete Blackout',
			tone: 'danger',
			action: () => removeBlackout(period.id)
		};
	}

	async function removeBlackout(periodId: string) {
		if (deletingBlackoutId) return;
		deletingBlackoutId = periodId;
		try {
			await api.deleteBlackout(periodId);
			notifySuccess('Blackout period deleted.');
			blackouts = await api.getBlackouts();
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to delete blackout period.');
		} finally {
			deletingBlackoutId = null;
		}
	}

	async function refreshBootstrap() {
		try {
			appState.bootstrap = await api.getBootstrap();
		} catch {
			// non-fatal background sync
		}
	}

	async function saveConfig(e: SubmitEvent) {
		e.preventDefault();
		savingConfig = true;
		try {
			await api.saveSystemConfig(config);
			await refreshBootstrap();
			if (activeTab === 'blackouts' && config.feature_blackout_periods === 'false') {
				activeTab = 'config';
			}
			notifySuccess('System configuration saved.');
		} catch (err) {
			notifyError(err instanceof ApiError ? err.message : 'Failed to save configuration.');
		} finally {
			savingConfig = false;
		}
	}

	function toggleConfigFlag(key: string, checked: boolean) {
		config = { ...config, [key]: checked ? 'true' : 'false' };
	}

	async function addConfigKey(e: SubmitEvent) {
		e.preventDefault();
		const key = newConfigKey.trim();
		if (!key) {
			notifyError('Config key name is required.');
			return;
		}
		const prevConfig = { ...config };
		const updated = { ...config, [key]: newConfigValue };
		config = updated;
		savingConfig = true;
		try {
			await api.saveSystemConfig(updated);
			await refreshBootstrap();
			notifySuccess(`Added configuration key "${key}".`);
			newConfigKey = '';
			newConfigValue = '';
		} catch (err) {
			config = prevConfig;
			notifyError(err instanceof ApiError ? err.message : 'Failed to add configuration key.');
		} finally {
			savingConfig = false;
		}
	}

	function formatAuditDetails(details: unknown): string | null {
		if (details === null || details === undefined || details === '') return null;
		if (typeof details === 'string') {
			const trimmed = details.trim();
			if (!trimmed) return null;
			try {
				const parsed = JSON.parse(trimmed);
				return JSON.stringify(parsed, null, 2);
			} catch {
				return trimmed;
			}
		}
		try {
			return JSON.stringify(details, null, 2);
		} catch {
			return String(details);
		}
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Page Header -->
	<section
		aria-labelledby="sys-admin-heading"
		class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex items-start gap-3"
	>
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
			<i class="fa-solid fa-sliders text-lg"></i>
		</span>
		<div>
			<h1 id="sys-admin-heading" class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-agri-ink text-balance">
				System Administration
			</h1>
			<p class="text-sm text-agri-muted text-pretty mt-0.5">
				Monthly accruals, Year-End Rollover, Kenya Gazetted Holidays, Blackout Periods, and Audit Logs.
			</p>
		</div>
	</section>

	<!-- Segmented Navigation Tabs -->
	<div
		role="tablist"
		aria-label="System Administration Sections"
		tabindex="-1"
		onkeydown={handleAdminTabKeydown}
		class="flex w-full sm:w-auto sm:inline-flex overflow-x-auto flex-nowrap no-scrollbar p-1 rounded-xl glass-pill gap-1"
	>
		{#each visibleTabs as tab (tab.id)}
			<button
				id="admin-tab-{tab.id}"
				type="button"
				role="tab"
				aria-selected={activeTab === tab.id}
				aria-controls="admin-panel-{tab.id}"
				tabindex={activeTab === tab.id ? 0 : -1}
				onclick={() => (activeTab = tab.id)}
				class="shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,color,box-shadow] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue {activeTab === tab.id
					? 'bg-brand-blue-soft text-brand-blue shadow-xs border border-brand-blue/25'
					: 'text-agri-muted hover:text-agri-ink hover:bg-agri-bg border border-transparent'}"
			>
				{tab.label}
			</button>
		{/each}
	</div>

	{#if loading}
		<div class="glass-panel rounded-2xl p-4 sm:p-6 divide-y divide-agri-border/75 animate-pulse" role="status" aria-live="polite">
			<span class="sr-only">Loading administration controls...</span>
			{#each Array(5) as _, i (i)}
				<div class="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div class="space-y-2 flex-1">
						<div class="h-4 w-48 rounded bg-slate-200/80"></div>
						<div class="h-3 w-72 max-w-full rounded bg-slate-100"></div>
					</div>
					<div class="h-10 w-36 rounded-xl bg-slate-200/70 shrink-0"></div>
				</div>
			{/each}
		</div>
	{:else if loadError}
		<div role="alert" class="glass-panel rounded-2xl border-rose-200/90 p-10 text-center text-sm text-agri-muted space-y-3">
			<div class="bg-transparent text-rose-700 flex items-center justify-center mx-auto" aria-hidden="true">
				<i class="fa-solid fa-circle-exclamation text-2xl"></i>
			</div>
			<p class="font-semibold text-rose-900">Unable to load administration controls</p>
			<p class="text-xs text-rose-800">{loadError}</p>
			<button
				type="button"
				onclick={loadAdmin}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
			>
				Retry
			</button>
		</div>
	{:else if activeTab === 'operations'}
		<div
			id="admin-panel-operations"
			role="tabpanel"
			aria-labelledby="admin-tab-operations"
			class="grid grid-cols-1 md:grid-cols-2 gap-6"
		>
			<!-- Monthly Leave Accrual -->
			<section
				aria-labelledby="accrual-heading"
				class="glass-card rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-5"
			>
				<div class="space-y-2.5">
					<div class="flex items-center gap-2.5">
						<span class="bg-transparent text-emerald-700 shrink-0" aria-hidden="true">
							<i class="fa-solid fa-coins text-base"></i>
						</span>
						<h2 id="accrual-heading" class="text-base font-bold text-agri-ink text-balance">
							Monthly Leave Accrual
						</h2>
					</div>
					<p class="text-xs text-agri-muted leading-relaxed text-pretty">
						Credits monthly annual leave entitlement (e.g. 1.75 days) to all eligible active staff and automatically recovers any outstanding leave deficit.
					</p>
				</div>
				<div>
					<button
						type="button"
						disabled={runningAccrual}
						onclick={requestAccrual}
						class="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						{runningAccrual ? 'Processing Accrual...' : 'Trigger Monthly Accrual'}
					</button>
				</div>
			</section>

			<!-- Year-End Rollover Engine -->
			<section
				aria-labelledby="rollover-heading"
				class="glass-card rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-5"
			>
				<div class="space-y-2.5">
					<div class="flex items-center gap-2.5">
						<span class="bg-transparent text-brand-blue shrink-0" aria-hidden="true">
							<i class="fa-solid fa-calendar-check text-base"></i>
						</span>
						<h2 id="rollover-heading" class="text-base font-bold text-agri-ink text-balance">
							Year-End Rollover Engine
						</h2>
					</div>
					<p class="text-xs text-agri-muted leading-relaxed text-pretty">
						Rolls over up to 21 unused annual days into Brought Forward (expiring on Easter Sunday), preserves TOIL, and resets annual pools for the target year.
					</p>
				</div>
				<div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
					<label for="rollover-year" class="sr-only">Target rollover year</label>
					<input
						id="rollover-year"
						type="number"
						bind:value={rolloverYear}
						class="w-full sm:w-28 min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm font-semibold text-agri-ink bg-white tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
					/>
					<button
						type="button"
						disabled={runningRollover}
						onclick={requestRollover}
						class="min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-dark disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						{runningRollover ? 'Running Rollover...' : 'Run Year-End Rollover'}
					</button>
				</div>
			</section>

			<!-- Daily Heartbeat -->
			<section
				aria-labelledby="heartbeat-heading"
				class="md:col-span-2 glass-panel rounded-2xl p-4 sm:p-6 space-y-4"
			>
				<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
					<div class="flex items-start gap-2.5">
						<span class="mt-0.5 bg-transparent text-emerald-700 shrink-0" aria-hidden="true">
							<i class="fa-solid fa-wave-square text-base"></i>
						</span>
						<div>
							<h2 id="heartbeat-heading" class="text-base font-bold text-agri-ink text-balance">
								Daily Heartbeat
							</h2>
							<p class="text-xs text-agri-muted mt-0.5 text-pretty">
								Computes today's absence digest and expires past-due Easter brought-forward leave balances.
							</p>
						</div>
					</div>
					<button
						type="button"
						disabled={runningHeartbeat}
						onclick={runHeartbeat}
						class="min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2 shrink-0 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						<i class="fa-solid {runningHeartbeat ? 'fa-circle-notch fa-spin' : 'fa-play'}" aria-hidden="true"></i>
						<span>{runningHeartbeat ? 'Running Heartbeat...' : 'Run Daily Heartbeat'}</span>
					</button>
				</div>

				{#if heartbeatResult}
					<dl class="divide-y divide-agri-border/75 border-t border-agri-border text-xs">
						<div class="py-2.5 flex items-center justify-between gap-3">
							<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Run Date</dt>
							<dd class="font-bold text-agri-ink tabular-nums">{heartbeatResult.date}</dd>
						</div>
						<div class="py-2.5 flex items-center justify-between gap-3">
							<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Away Today</dt>
							<dd class="text-sm font-extrabold text-brand-blue tabular-nums">{heartbeatResult.awayTodayCount}</dd>
						</div>
						<div class="py-2.5 flex items-center justify-between gap-3">
							<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Expired BFW Updated</dt>
							<dd class="text-sm font-extrabold text-amber-800 tabular-nums">{heartbeatResult.expiredBfwUpdated}</dd>
						</div>
					</dl>
					{#if heartbeatResult.message}
						<p class="text-xs text-agri-muted text-pretty">{heartbeatResult.message}</p>
					{/if}
				{/if}
			</section>

			<!-- System Diagnostics -->
			<section
				aria-labelledby="diagnostics-heading"
				class="md:col-span-2 glass-panel rounded-2xl p-4 sm:p-6 space-y-4"
			>
				<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
					<div class="flex items-start gap-2.5">
						<span class="mt-0.5 bg-transparent text-brand-blue shrink-0" aria-hidden="true">
							<i class="fa-solid fa-heart-pulse text-base"></i>
						</span>
						<div>
							<h2 id="diagnostics-heading" class="text-base font-bold text-agri-ink text-balance">
								System Diagnostics
							</h2>
							<p class="text-xs text-agri-muted mt-0.5 text-pretty">
								Live database connectivity, schema tables, active admins, and Google OAuth readiness.
							</p>
						</div>
					</div>
					<button
						type="button"
						disabled={checkingHealth}
						onclick={refreshHealth}
						class="min-h-[44px] px-4 py-2 rounded-xl bg-white hover:bg-agri-bg/80 border border-agri-border disabled:opacity-50 text-slate-800 text-xs font-semibold cursor-pointer inline-flex items-center gap-2 shrink-0 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
					>
						<i class="fa-solid {checkingHealth ? 'fa-circle-notch fa-spin' : 'fa-rotate'}" aria-hidden="true"></i>
						<span>{checkingHealth ? 'Checking...' : 'Run Diagnostics'}</span>
					</button>
				</div>

				{#if health}
					<dl class="divide-y divide-agri-border/75 border-t border-agri-border text-xs">
						<div class="py-2.5 flex items-center justify-between gap-3">
							<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Database</dt>
							<dd class="flex items-center gap-1.5 font-bold {health.dbConnected ? 'text-emerald-800' : 'text-rose-800'}">
								<i class="fa-solid {health.dbConnected ? 'fa-circle-check' : 'fa-circle-xmark'}" aria-hidden="true"></i>
								<span>{health.dbConnected ? 'Connected' : 'Disconnected'}</span>
							</dd>
						</div>
						<div class="py-2.5 flex items-center justify-between gap-3">
							<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Tables Status</dt>
							<dd class="text-right font-bold text-agri-ink tabular-nums">
								{health.tablesCount ?? 0} tables
								<span class="font-normal text-agri-muted ml-1.5 text-[11px]">
									(staff: {health.hasStaffTable ? 'OK' : 'Missing'} • sessions: {health.hasSessionsTable ? 'OK' : 'Missing'})
								</span>
							</dd>
						</div>
						<div class="py-2.5 flex items-center justify-between gap-3">
							<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Active Admins</dt>
							<dd class="text-sm font-extrabold text-agri-ink tabular-nums">{health.activeAdminsCount ?? 0}</dd>
						</div>
						<div class="py-2.5 flex items-center justify-between gap-3">
							<dt class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Google OAuth</dt>
							<dd class="font-bold {health.googleOAuthConfigured ? 'text-emerald-800' : 'text-amber-800'}">
								{health.googleOAuthConfigured ? 'Configured' : 'Not Configured'}
							</dd>
						</div>
					</dl>
					{#if health.error}
						<div role="alert" class="p-3.5 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-800 text-xs">
							{health.errorCode ? `[${health.errorCode}] ` : ''}{health.error}
						</div>
					{/if}
				{:else}
					<p class="text-xs text-agri-muted">Diagnostics unavailable. Click "Run Diagnostics" to check system health.</p>
				{/if}
			</section>

			<!-- Legacy JSON Import -->
			<section
				aria-labelledby="json-import-heading"
				class="md:col-span-2 glass-panel rounded-2xl p-4 sm:p-6 space-y-4"
			>
				<div class="flex items-start gap-2.5">
					<span class="mt-0.5 bg-transparent text-amber-700 shrink-0" aria-hidden="true">
						<i class="fa-solid fa-file-import text-base"></i>
					</span>
					<div>
						<h2 id="json-import-heading" class="text-base font-bold text-agri-ink text-balance">
							Import Legacy JSON Data
						</h2>
						<p class="text-xs text-agri-muted mt-0.5 text-pretty">
							Upload <code class="font-mono text-slate-800">staff_data.json</code> and/or <code class="font-mono text-slate-800">leave_applications.json</code> to seed or update MySQL records idempotently.
						</p>
					</div>
				</div>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div class="p-4 rounded-xl border border-agri-border bg-white">
						<label for="import-staff-json" class="block text-xs font-semibold text-slate-800 mb-2">
							Staff Data (<code class="font-mono">staff_data.json</code>)
						</label>
						<input
							id="import-staff-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'staff')}
							class="block w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200/90 file:text-agri-ink file:font-semibold hover:file:bg-slate-300/90 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						/>
						{#if staffFileName}
							<p class="text-[11px] text-emerald-800 font-medium mt-2">
								<i class="fa-solid fa-circle-check mr-1" aria-hidden="true"></i>{staffFileName} ready
							</p>
						{/if}
					</div>
					<div class="p-4 rounded-xl border border-agri-border bg-white">
						<label for="import-apps-json" class="block text-xs font-semibold text-slate-800 mb-2">
							Leave Applications (<code class="font-mono">leave_applications.json</code>)
						</label>
						<input
							id="import-apps-json"
							type="file"
							accept=".json,application/json"
							onchange={(e) => handleJsonFileSelect(e, 'apps')}
							class="block w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-200/90 file:text-agri-ink file:font-semibold hover:file:bg-slate-300/90 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						/>
						{#if appsFileName}
							<p class="text-[11px] text-emerald-800 font-medium mt-2">
								<i class="fa-solid fa-circle-check mr-1" aria-hidden="true"></i>{appsFileName} ready
							</p>
						{/if}
					</div>
				</div>
				<button
					type="button"
					disabled={importingJson || (!staffJsonPayload && !appsJsonPayload)}
					onclick={runJsonImport}
					class="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
				>
					<i class="fa-solid {importingJson ? 'fa-circle-notch fa-spin' : 'fa-database'}" aria-hidden="true"></i>
					<span>{importingJson ? 'Importing to MySQL...' : 'Import JSON to MySQL'}</span>
				</button>
			</section>

			<!-- Danger Zone: Clear All Data Except Super Admin -->
			<section
				aria-labelledby="danger-clear-data-heading"
				class="md:col-span-2 glass-panel rounded-2xl border-rose-200/90 p-4 sm:p-6 space-y-4"
			>
				<div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
					<div class="flex items-start gap-2.5">
						<span class="mt-0.5 bg-transparent text-rose-700 shrink-0" aria-hidden="true">
							<i class="fa-solid fa-triangle-exclamation text-base"></i>
						</span>
						<div class="space-y-1">
							<div class="flex flex-wrap items-center gap-2">
								<h2 id="danger-clear-data-heading" class="text-base font-bold text-rose-950 text-balance">
									Danger Zone — Clear All System Data
								</h2>
								<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-rose-100 text-rose-800 border border-rose-200/80">
									Super Admin Only
								</span>
							</div>
							<p class="text-xs text-rose-900/90 leading-relaxed text-pretty max-w-3xl">
								Permanently removes all staff accounts (except the Super Admin), active sessions for other users, leave applications, TOIL claims &amp; awards, blackout periods, rollover logs, and prior audit logs, and resets the Super Admin's leave counters to zero.
								<strong class="font-semibold">System configuration and custom gazetted holidays are preserved.</strong>
							</p>
						</div>
					</div>
					<button
						type="button"
						onclick={openClearDataModal}
						class="min-h-[44px] px-4 py-2.5 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-2 shrink-0 transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
					>
						<i class="fa-solid fa-trash-can" aria-hidden="true"></i>
						<span>Clear All Data…</span>
					</button>
				</div>

				{#if lastClearSummary}
					<div role="status" class="p-3.5 rounded-xl bg-white/85 border border-rose-200/80 text-xs text-slate-700 space-y-1">
						<p class="font-bold text-rose-900">
							<i class="fa-solid fa-circle-check text-emerald-700 mr-1.5" aria-hidden="true"></i>
							Last reset completed — preserved Super Admin: <span class="font-mono">{lastClearSummary.preservedSuperAdmin}</span>
						</p>
						<p class="tabular-nums text-[11px] text-agri-muted">
							Removed {lastClearSummary.deleted.staff} staff, {lastClearSummary.deleted.leaveApplications} applications, {lastClearSummary.deleted.compensationClaims} TOIL claims, {lastClearSummary.deleted.compensationAwards} TOIL awards, {lastClearSummary.deleted.blackoutPeriods} blackouts, {lastClearSummary.deleted.annualResetLogs} rollover logs, and {lastClearSummary.deleted.sessions} sessions.
						</p>
					</div>
				{/if}
			</section>
		</div>
	{:else if activeTab === 'holidays'}
		<div
			id="admin-panel-holidays"
			role="tabpanel"
			aria-labelledby="admin-tab-holidays"
			class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start"
		>
			<section aria-labelledby="add-holiday-heading" class="glass-panel rounded-2xl p-4 sm:p-6">
				<form onsubmit={addHoliday} class="space-y-4">
					<h2 id="add-holiday-heading" class="text-sm font-bold text-agri-ink text-balance">Add Gazetted Holiday</h2>
					<div>
						<label for="hol-name" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Holiday Name</label>
						<input
							id="hol-name"
							type="text"
							bind:value={holName}
							required
							placeholder="e.g. Jamhuri Day"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div>
						<label for="hol-date" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Date</label>
						<input
							id="hol-date"
							type="date"
							bind:value={holDate}
							required
							class="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div>
						<label for="hol-desc" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Description</label>
						<input
							id="hol-desc"
							type="text"
							bind:value={holDesc}
							placeholder="Optional note"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<label class="flex items-center gap-2.5 min-h-[44px] text-xs text-slate-800 cursor-pointer select-none py-1">
						<input type="checkbox" bind:checked={holRecurring} class="w-4 h-4 rounded border-slate-300 text-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue cursor-pointer" />
						<span>Recurring annually</span>
					</label>
					<button
						type="submit"
						disabled={savingHol}
						class="w-full min-h-[44px] py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						{savingHol ? 'Adding...' : 'Add Holiday'}
					</button>
				</form>
			</section>

			<section aria-labelledby="holidays-list-heading" class="lg:col-span-2 glass-panel rounded-2xl overflow-hidden">
				<div class="px-4 sm:px-6 py-4 border-b border-agri-border flex flex-wrap items-center justify-between gap-3">
					<div class="flex items-center gap-2">
						<h2 id="holidays-list-heading" class="text-sm font-bold text-agri-ink text-balance">Gazetted Holidays</h2>
						<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums">
							{holidays.length}
						</span>
					</div>
					<button
						type="button"
						disabled={recalibrating}
						onclick={recalibrate}
						class="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300/80 text-xs font-semibold cursor-pointer transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
					>
						<i class="fa-solid fa-arrows-rotate {recalibrating ? 'fa-spin' : ''} mr-1.5" aria-hidden="true"></i>
						{recalibrating ? 'Recalibrating...' : 'Recalibrate Overlapping Leaves'}
					</button>
				</div>
				<div class="divide-y divide-agri-border/75 max-h-[480px] overflow-y-auto">
					{#if holidays.length === 0}
						<div class="p-10 text-center text-xs text-agri-muted">
							<p class="font-semibold text-slate-800">No gazetted holidays configured</p>
							<p class="mt-0.5">Add a holiday using the form to exclude it from leave day counts.</p>
						</div>
					{:else}
						{#each holidays as h (h.id)}
							<article class="px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 text-xs hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
								<div class="min-w-0">
									<p class="font-bold text-agri-ink">{h.name}</p>
									<p class="text-agri-muted mt-0.5 tabular-nums">{formatDate(h.date)} {h.description ? `• ${h.description}` : ''}</p>
								</div>
								{#if h.isCustom}
									<button
										type="button"
										disabled={deletingHolidayId === h.id}
										onclick={() => requestRemoveHoliday(h)}
										class="min-h-[44px] px-3.5 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-50 border border-rose-200/80 text-rose-800 font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 shrink-0"
									>
										{deletingHolidayId === h.id ? 'Deleting...' : 'Delete'}
									</button>
								{:else}
									<span class="px-2.5 py-1 rounded-md bg-slate-100 border border-agri-border text-slate-700 font-medium shrink-0">Statutory</span>
								{/if}
							</article>
						{/each}
					{/if}
				</div>
			</section>
		</div>
	{:else if activeTab === 'blackouts' && blackoutsEnabled}
		<div
			id="admin-panel-blackouts"
			role="tabpanel"
			aria-labelledby="admin-tab-blackouts"
			class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start"
		>
			<section aria-labelledby="add-blackout-heading" class="glass-panel rounded-2xl p-4 sm:p-6">
				<form onsubmit={saveBlackout} class="space-y-3.5">
					<h2 id="add-blackout-heading" class="text-sm font-bold text-agri-ink text-balance">Add Blackout Period</h2>
					<div>
						<label for="bp-name" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Period Name</label>
						<input
							id="bp-name"
							type="text"
							bind:value={bpName}
							required
							placeholder="e.g. Q4 Audit Freeze"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<div>
							<label for="bp-dept" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Department</label>
							<select
								id="bp-dept"
								bind:value={bpDept}
								class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
							>
								<option value="All">All</option>
								{#each DEPARTMENTS as d}
									<option value={d}>{d}</option>
								{/each}
							</select>
						</div>
						<div>
							<label for="bp-sev" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Severity</label>
							<select
								id="bp-sev"
								bind:value={bpSeverity}
								class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
							>
								<option value="warning">Warning</option>
								<option value="strict">Strict Block</option>
							</select>
						</div>
					</div>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<div>
							<label for="bp-start" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Start Date</label>
							<input
								id="bp-start"
								type="date"
								bind:value={bpStart}
								required
								class="w-full min-w-0 max-w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
						<div>
							<label for="bp-end" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">End Date</label>
							<input
								id="bp-end"
								type="date"
								bind:value={bpEnd}
								min={bpStart}
								required
								class="w-full min-w-0 max-w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
							/>
						</div>
					</div>
					<div>
						<label for="bp-min" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Min Staffing</label>
						<input
							id="bp-min"
							type="number"
							min="0"
							bind:value={bpMinStaff}
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div>
						<label for="bp-reason" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Reason</label>
						<input
							id="bp-reason"
							type="text"
							bind:value={bpReason}
							placeholder="Operational reason..."
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<button
						type="submit"
						disabled={savingBp}
						class="w-full min-h-[44px] py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						{savingBp ? 'Saving...' : 'Save Blackout Period'}
					</button>
				</form>
			</section>

			<section aria-labelledby="blackouts-list-heading" class="lg:col-span-2 glass-panel rounded-2xl overflow-hidden">
				<div class="px-4 sm:px-6 py-4 border-b border-agri-border flex items-center justify-between gap-2">
					<h2 id="blackouts-list-heading" class="text-sm font-bold text-agri-ink text-balance">Configured Blackout Periods</h2>
					<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
						{blackouts.length}
					</span>
				</div>
				<div class="divide-y divide-agri-border/75">
					{#if blackouts.length === 0}
						<div class="p-10 text-center text-xs text-agri-muted">
							<p class="font-semibold text-slate-800">No blackout periods configured</p>
							<p class="mt-0.5">Add a blackout period to enforce minimum staffing or restrict leave during critical dates.</p>
						</div>
					{:else}
						{#each blackouts as b (b.id)}
							<article class="px-4 sm:px-6 py-4 flex items-center justify-between gap-3 text-xs hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
								<div class="min-w-0">
									<div class="flex items-center gap-2">
										<span class="font-bold text-agri-ink">{b.name}</span>
										<span class="px-2.5 py-0.5 rounded-full font-semibold {b.severity === 'strict' ? 'bg-rose-50 text-rose-800 border border-rose-200/80' : 'bg-amber-50 text-amber-800 border border-amber-200/80'}">
											{b.severity}
										</span>
									</div>
									<p class="text-agri-muted mt-1 tabular-nums">
										{b.department} • {formatDate(b.startDate)} → {formatDate(b.endDate)} • Min staff: {b.minimumStaffing}
									</p>
								</div>
								<button
									type="button"
									disabled={deletingBlackoutId === b.id}
									onclick={() => requestRemoveBlackout(b)}
									class="min-h-[44px] px-3.5 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-50 border border-rose-200/80 text-rose-800 font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 shrink-0"
								>
									{deletingBlackoutId === b.id ? 'Deleting...' : 'Delete'}
								</button>
							</article>
						{/each}
					{/if}
				</div>
			</section>
		</div>
	{:else if activeTab === 'config'}
		<div
			id="admin-panel-config"
			role="tabpanel"
			aria-labelledby="admin-tab-config"
			class="space-y-6 max-w-4xl"
		>
			<form onsubmit={saveConfig} class="space-y-6">
				<!-- Governance Feature & Email Alert Toggles -->
				<section aria-labelledby="governance-toggles-heading" class="glass-panel rounded-2xl p-4 sm:p-6 space-y-5">
					<div class="flex items-start gap-2.5">
						<span class="mt-0.5 bg-transparent text-emerald-700 shrink-0" aria-hidden="true">
							<i class="fa-solid fa-toggle-on text-base"></i>
						</span>
						<div>
							<h2 id="governance-toggles-heading" class="text-sm font-bold text-agri-ink text-balance">
								Governance Feature &amp; Email Alert Toggles
							</h2>
							<p class="text-xs text-agri-muted mt-0.5 text-pretty">
								Enable or disable platform capabilities and automated email notifications.
							</p>
						</div>
					</div>

					<div class="grid grid-cols-1 md:grid-cols-2 gap-6">
						<div class="space-y-2.5">
							<h3 class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Feature Flags</h3>
							<div class="space-y-2">
								{#each FEATURE_TOGGLES as toggle (toggle.key)}
									<label class="flex items-center justify-between gap-3 min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 cursor-pointer transition-[background-color] duration-150 ease-out">
										<span class="min-w-0">
											<span class="block text-xs font-semibold text-agri-ink">{toggle.label}</span>
											<span class="block text-[11px] font-mono text-agri-muted truncate">{toggle.key}</span>
										</span>
										<input
											type="checkbox"
											checked={config[toggle.key] === 'true'}
											onchange={(e) => toggleConfigFlag(toggle.key, e.currentTarget.checked)}
											class="w-4 h-4 rounded border-slate-300 text-emerald-700 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
										/>
									</label>
								{/each}
							</div>
						</div>

						<div class="space-y-2.5">
							<h3 class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">Email Alert Toggles</h3>
							<div class="space-y-2">
								{#each ALERT_TOGGLES as toggle (toggle.key)}
									<label class="flex items-center justify-between gap-3 min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 cursor-pointer transition-[background-color] duration-150 ease-out">
										<span class="min-w-0">
											<span class="block text-xs font-semibold text-agri-ink">{toggle.label}</span>
											<span class="block text-[11px] font-mono text-agri-muted truncate">{toggle.key}</span>
										</span>
										<input
											type="checkbox"
											checked={config[toggle.key] === 'true'}
											onchange={(e) => toggleConfigFlag(toggle.key, e.currentTarget.checked)}
											class="w-4 h-4 rounded border-slate-300 text-emerald-700 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
										/>
									</label>
								{/each}
							</div>
						</div>
					</div>

					<div class="pt-1">
						<button
							type="submit"
							disabled={savingConfig}
							class="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							{savingConfig ? 'Saving...' : 'Save Configuration'}
						</button>
					</div>
				</section>

				<!-- General System Configuration -->
				<section aria-labelledby="sys-config-heading" class="glass-panel rounded-2xl p-4 sm:p-6 space-y-4">
					<h2 id="sys-config-heading" class="text-sm font-bold text-agri-ink text-balance">System Configuration Keys</h2>
					{#if generalConfigKeys.length === 0}
						<p class="text-xs text-agri-muted">No additional configuration keys returned.</p>
					{:else}
						<div class="space-y-3.5">
							{#each generalConfigKeys as key (key)}
								<div>
									<label for={`cfg-${key}`} class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5 break-all">{key}</label>
									<input
										id={`cfg-${key}`}
										type="text"
										bind:value={config[key]}
										class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
									/>
								</div>
							{/each}
						</div>
						<button
							type="submit"
							disabled={savingConfig}
							class="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
						>
							{savingConfig ? 'Saving...' : 'Save Configuration'}
						</button>
					{/if}
				</section>
			</form>

			<!-- Add Config Key Inline Form -->
			<section aria-labelledby="add-config-key-heading" class="glass-panel rounded-2xl p-4 sm:p-6 space-y-4">
				<h2 id="add-config-key-heading" class="text-sm font-bold text-agri-ink text-balance">Add Config Key</h2>
				<form onsubmit={addConfigKey} class="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
					<div>
						<label for="new-cfg-key" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Key</label>
						<input
							id="new-cfg-key"
							type="text"
							bind:value={newConfigKey}
							required
							placeholder="e.g. default_monthly_accrual"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white font-mono focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div>
						<label for="new-cfg-val" class="block text-[11px] font-semibold uppercase tracking-wider text-agri-muted mb-1.5">Value</label>
						<input
							id="new-cfg-val"
							type="text"
							bind:value={newConfigValue}
							placeholder="e.g. 1.75"
							class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<button
						type="submit"
						disabled={savingConfig || !newConfigKey.trim()}
						class="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-dark disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					>
						Add Config Key
					</button>
				</form>
			</section>
		</div>
	{:else}
		<div
			id="admin-panel-audit"
			role="tabpanel"
			aria-labelledby="admin-tab-audit"
			class="glass-panel rounded-2xl overflow-hidden"
		>
			<div class="px-4 sm:px-6 py-4 border-b border-agri-border space-y-3">
				<div class="flex items-center justify-between gap-2">
					<h2 id="audit-logs-heading" class="text-sm font-bold text-agri-ink text-balance">Recent Audit Logs</h2>
					<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-agri-border text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
						{filteredAuditLogs.length} / {auditLogs.length}
					</span>
				</div>
				<div class="flex flex-col sm:flex-row sm:items-center gap-2.5">
					<div class="relative flex-1">
						<i class="fa-solid fa-magnifying-glass text-agri-muted text-xs absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true"></i>
						<label for="audit-search" class="sr-only">Filter audit logs by keyword</label>
						<input
							id="audit-search"
							type="search"
							bind:value={auditSearch}
							placeholder="Search action, user, or details..."
							class="w-full min-h-[44px] pl-8 pr-3 py-2 rounded-xl border border-agri-border text-base sm:text-xs text-agri-ink placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						/>
					</div>
					<div class="w-full sm:w-52">
						<label for="audit-action-filter" class="sr-only">Filter by action type</label>
						<select
							id="audit-action-filter"
							bind:value={auditActionFilter}
							class="w-full min-h-[44px] px-3 py-2 rounded-xl border border-agri-border text-base sm:text-xs font-semibold text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/35 focus:border-emerald-700 transition-[border-color,box-shadow] duration-150 ease-out"
						>
							<option value="ALL">All Actions</option>
							{#each auditActionOptions as action (action)}
								<option value={action}>{action}</option>
							{/each}
						</select>
					</div>
					<button
						type="button"
						onclick={refreshAuditLogs}
						disabled={refreshingAudit}
						class="w-full sm:w-auto min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-agri-bg/80 border border-agri-border disabled:opacity-50 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
					>
						<i class="fa-solid fa-rotate {refreshingAudit ? 'fa-spin' : ''}" aria-hidden="true"></i>
						<span>{refreshingAudit ? 'Refreshing...' : 'Refresh'}</span>
					</button>
				</div>
			</div>
			<div class="divide-y divide-agri-border/75 max-h-[520px] overflow-y-auto text-xs">
				{#if auditLogs.length === 0}
					<div class="p-10 text-center text-xs text-agri-muted">
						<p class="font-semibold text-slate-800">No audit logs recorded</p>
						<p class="mt-0.5">Administrative actions and configuration changes will appear here.</p>
					</div>
				{:else if filteredAuditLogs.length === 0}
					<div class="p-10 text-center text-xs text-agri-muted space-y-2.5">
						<p class="font-semibold text-slate-800">No audit logs match your filters</p>
						<button
							type="button"
							onclick={() => {
								auditSearch = '';
								auditActionFilter = 'ALL';
							}}
							class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-agri-border text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
						>
							Clear Filters
						</button>
					</div>
				{:else}
					{#each filteredAuditLogs as log (log.id)}
						{@const formattedDetails = formatAuditDetails(log.details)}
						<article class="px-4 sm:px-6 py-3.5 space-y-2 hover:bg-agri-bg/80 transition-[background-color] duration-150 ease-out">
							<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
								<div class="min-w-0">
									<span class="font-bold text-agri-ink">{log.action}</span>
									<span class="text-agri-muted ml-2">by {log.performedBy || 'System'}</span>
								</div>
								<span class="text-agri-muted tabular-nums shrink-0">{log.createdAt}</span>
							</div>
							{#if formattedDetails}
								<pre class="bg-agri-bg border border-agri-border rounded-lg px-3 py-2 text-[11px] font-mono text-slate-700 whitespace-pre-wrap break-words overflow-x-auto">{formattedDetails}</pre>
							{/if}
						</article>
					{/each}
				{/if}
			</div>
		</div>
	{/if}
</div>

<ConfirmDialog
	open={Boolean(pendingConfirm)}
	title={pendingConfirm?.title ?? ''}
	message={pendingConfirm?.message ?? ''}
	confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
	tone={pendingConfirm?.tone ?? 'brand'}
	busy={confirmBusy}
	onConfirm={executeConfirm}
	onCancel={() => {
		if (!confirmBusy) pendingConfirm = null;
	}}
/>

{#if showClearDataModal}
	<div
		use:focusTrap
		role="dialog"
		aria-modal="true"
		aria-labelledby="clear-data-modal-title"
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget && !clearingData) showClearDataModal = false;
		}}
		onkeydown={(e) => {
			if (e.key === 'Escape' && !clearingData) showClearDataModal = false;
		}}
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs p-0 sm:p-4 animate-fade-in"
	>
		<div class="glass-modal rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 animate-modal-pop">
			<div class="h-[2px] w-full bg-rose-700" aria-hidden="true"></div>
			<header class="sticky top-0 z-10 bg-rose-50/95 backdrop-blur-md px-4 sm:px-6 py-4 border-b border-rose-200/80 flex items-start justify-between gap-3">
				<div class="flex items-start gap-2.5 min-w-0">
					<span class="text-rose-700 shrink-0 mt-0.5" aria-hidden="true">
						<i class="fa-solid fa-triangle-exclamation text-base"></i>
					</span>
					<div class="min-w-0">
						<h3 id="clear-data-modal-title" class="text-base font-bold text-rose-950">
							Confirm Clear All System Data
						</h3>
						<p class="text-xs text-rose-800 mt-0.5">
							This action is permanent and cannot be undone.
						</p>
					</div>
				</div>
				<button
					type="button"
					disabled={clearingData}
					onclick={() => (showClearDataModal = false)}
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-rose-700 hover:text-rose-950 hover:bg-rose-100/80 cursor-pointer transition-[background-color,color] duration-150"
					aria-label="Close clear system data modal"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</header>

			<form onsubmit={executeClearSystemData} class="p-4 sm:p-6 space-y-4">
				<div class="p-3.5 rounded-xl bg-rose-50/80 border border-rose-200/80 text-xs text-rose-950 space-y-1.5">
					<p class="font-semibold">What will be permanently deleted:</p>
					<ul class="list-disc pl-5 space-y-0.5 text-rose-900">
						<li>All staff accounts and sessions except the Super Admin</li>
						<li>All leave applications, TOIL claims, and TOIL awards</li>
						<li>All blackout periods, year-end rollover logs, and prior audit logs</li>
					</ul>
					<p class="pt-1 text-emerald-900 font-medium">
						<i class="fa-solid fa-shield-check text-emerald-700 mr-1" aria-hidden="true"></i>
						Preserved: Super Admin account, System Configuration, and Custom Gazetted Holidays.
					</p>
				</div>

				{#if clearError}
					<div role="alert" class="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-medium">
						{clearError}
					</div>
				{/if}

				<div>
					<label for="clear-data-phrase" class="block text-xs font-semibold text-slate-700 mb-1.5">
						Type <code class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 font-mono font-bold">CLEAR ALL DATA</code> to confirm
					</label>
					<input
						id="clear-data-phrase"
						type="text"
						bind:value={clearPhrase}
						autocomplete="off"
						required
						placeholder="CLEAR ALL DATA"
						class="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-base sm:text-sm font-mono text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/35 focus:border-rose-600"
					/>
				</div>

				<div>
					<label for="clear-data-password" class="block text-xs font-semibold text-slate-700 mb-1.5">
						Current Super Admin Password
					</label>
					<div class="relative">
						<input
							id="clear-data-password"
							type={showClearPassword ? 'text' : 'password'}
							bind:value={clearPassword}
							autocomplete="current-password"
							required
							placeholder="Enter your Super Admin password"
							class="w-full min-h-[44px] pl-3.5 pr-12 py-2 rounded-xl border border-slate-300 text-base sm:text-sm text-agri-ink bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/35 focus:border-rose-600"
						/>
						<button
							type="button"
							onclick={() => (showClearPassword = !showClearPassword)}
							class="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-agri-muted hover:text-agri-ink cursor-pointer"
							aria-label={showClearPassword ? 'Hide password' : 'Show password'}
						>
							<i class="fa-solid {showClearPassword ? 'fa-eye-slash' : 'fa-eye'} text-sm" aria-hidden="true"></i>
						</button>
					</div>
				</div>

				<div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2 border-t border-agri-border">
					<button
						type="button"
						disabled={clearingData}
						onclick={() => (showClearDataModal = false)}
						class="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 text-slate-700 text-xs font-semibold cursor-pointer transition-[background-color,color] duration-150"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={clearingData || clearPhrase.trim() !== 'CLEAR ALL DATA' || !clearPassword}
						class="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-2 transition-[background-color,opacity,transform] duration-150 ease-out active:scale-[0.98]"
					>
						{#if clearingData}
							<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>
							<span>Clearing Data…</span>
						{:else}
							<i class="fa-solid fa-trash-can" aria-hidden="true"></i>
							<span>Permanently Clear Data</span>
						{/if}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
