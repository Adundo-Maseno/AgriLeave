<script lang="ts">
	import { api, ApiError, type BalanceCheckResult, type HandoverTask, type LeaveApplication } from '$lib/api';
	import { appState, setActiveView } from '$lib/nav.svelte';
	import { formatDate, formatDays, LEAVE_TYPES } from '$lib/format';
	import { notifySuccess, notifyError } from '$lib/toast.svelte';

	let leaveType = $state<string>('Annual Leave');
	let leaveMode = $state<'Daily' | 'Hourly'>('Daily');
	let startDate = $state('');
	let endDate = $state('');
	let hours = $state<number>(4);
	let reason = $state('');

	let handoverEmail = $state('');
	let handoverNotes = $state('');
	let handoverTasks = $state<HandoverTask[]>([]);
	let newTaskTitle = $state('');

	let checking = $state(false);
	let preview = $state<BalanceCheckResult | null>(null);
	let previewError = $state('');
	let teamClashes = $state<LeaveApplication[]>([]);
	let submitting = $state(false);
	let attachmentUrl = $state<string | null>(null);
	let attachmentName = $state<string | null>(null);
	let uploadingFile = $state(false);

	const todayIso = (() => {
		const now = new Date();
		const y = now.getFullYear();
		const m = String(now.getMonth() + 1).padStart(2, '0');
		const d = String(now.getDate()).padStart(2, '0');
		return `${y}-${m}-${d}`;
	})();

	const user = $derived(appState.bootstrap?.user);
	const isAdminOrHR = $derived(['hr', 'admin'].includes((user?.role || '').toLowerCase()));
	const effectiveEnd = $derived(leaveMode === 'Hourly' ? startDate : endDate);

	const matchingBlackouts = $derived.by(() => {
		if (!startDate || !effectiveEnd || startDate > effectiveEnd) return [];
		const userDept = (user?.department || '').toLowerCase();
		return (appState.bootstrap?.blackoutPeriods ?? []).filter((bp) => {
			const bpStart = (bp.startDate || '').slice(0, 10);
			const bpEnd = (bp.endDate || '').slice(0, 10);
			if (!bpStart || !bpEnd) return false;
			const overlaps = startDate <= bpEnd && effectiveEnd >= bpStart;
			if (!overlaps) return false;
			const bpDept = (bp.department || '').toLowerCase();
			return bp.department === 'All' || bpDept === 'all' || bpDept === userDept;
		});
	});

	const strictBlackouts = $derived(
		matchingBlackouts.filter((bp) => bp.severity === 'strict')
	);
	const isBlockedByBlackout = $derived(strictBlackouts.length > 0 && !isAdminOrHR);
	const warningBlackouts = $derived(
		isAdminOrHR
			? matchingBlackouts
			: matchingBlackouts.filter((bp) => bp.severity === 'warning')
	);

	const config = $derived(appState.bootstrap?.dashboard?.config ?? {});
	const allowHourlyLeave = $derived(config.feature_hourly_leave !== 'false');
	const allowBackdate = $derived(
		leaveType === 'Sick Leave' || leaveType === 'Compassionate Leave' || isAdminOrHR
	);
	const allowCompensationLeave = $derived(config.feature_compensation_leave !== 'false');
	const allowHandoverTasks = $derived(config.feature_handover_tasks !== 'false');
	const availableLeaveTypes = $derived(
		allowCompensationLeave
			? LEAVE_TYPES
			: LEAVE_TYPES.filter((t) => t !== 'Compensation Leave')
	);

	$effect(() => {
		const prefill = appState.applyPrefill;
		if (prefill) {
			leaveMode = 'Daily';
			if (prefill.leaveType && (availableLeaveTypes as readonly string[]).includes(prefill.leaveType)) {
				leaveType = prefill.leaveType;
			}
			startDate = prefill.startDate;
			endDate = prefill.endDate;
			reason = prefill.reason;
			appState.applyPrefill = null;
		}
	});

	$effect(() => {
		if (!allowHourlyLeave && leaveMode === 'Hourly') {
			leaveMode = 'Daily';
		}
		if (!allowCompensationLeave && leaveType === 'Compensation Leave') {
			leaveType = 'Annual Leave';
		}
	});

	const colleagues = $derived(
		(appState.bootstrap?.colleagues ?? []).filter(
			(c) => c.email !== appState.bootstrap?.user?.email
		)
	);

	const canSubmit = $derived.by(() => {
		if (submitting || checking || uploadingFile) return false;
		if (isBlockedByBlackout) return false;
		if (!startDate) return false;
		if (leaveMode === 'Daily' && !endDate) return false;
		if (leaveMode === 'Hourly' && (!hours || hours < 1 || hours > 8)) return false;
		if (reason.trim().length < 10) return false;
		if (preview && !preview.hasSufficientBalance) return false;
		return true;
	});

	let previewSeq = 0;

	async function runPreview(
		seq: number,
		params: {
			leaveType: string;
			leaveMode: 'Daily' | 'Hourly';
			startDate: string;
			endDate: string;
			hours: number | null;
		}
	) {
		checking = true;
		previewError = '';
		const dept = user?.department;
		const clashPromise = dept
			? api
					.checkTeamClashes(dept, params.startDate, params.endDate)
					.then((res) => {
						if (seq !== previewSeq) return;
						const selfEmail = (user?.email || '').toLowerCase();
						teamClashes = (res.clashes ?? []).filter(
							(c) => (c.email || '').toLowerCase() !== selfEmail
						);
					})
					.catch(() => {
						if (seq !== previewSeq) return;
						teamClashes = [];
					})
			: Promise.resolve().then(() => {
					if (seq === previewSeq) teamClashes = [];
				});

		try {
			const result = await api.checkBalance(params);
			if (seq !== previewSeq) return;
			preview = result;
		} catch (err) {
			if (seq !== previewSeq) return;
			preview = null;
			previewError = err instanceof ApiError ? err.message : 'Could not calculate leave preview.';
		} finally {
			await clashPromise;
			if (seq === previewSeq) {
				checking = false;
			}
		}
	}

	$effect(() => {
		const currentLeaveType = leaveType;
		const currentLeaveMode = leaveMode;
		const currentStartDate = startDate;
		const currentEndDate = endDate;
		const currentHours = hours;
		const currentEffectiveEnd = currentLeaveMode === 'Hourly' ? currentStartDate : currentEndDate;

		const seq = ++previewSeq;
		if (!currentStartDate || !currentEffectiveEnd) {
			preview = null;
			previewError = '';
			teamClashes = [];
			checking = false;
			return;
		}

		const timer = setTimeout(() => {
			runPreview(seq, {
				leaveType: currentLeaveType,
				leaveMode: currentLeaveMode,
				startDate: currentStartDate,
				endDate: currentEffectiveEnd,
				hours: currentLeaveMode === 'Hourly' ? currentHours : null
			});
		}, 250);

		return () => clearTimeout(timer);
	});

	function addTask() {
		const title = newTaskTitle.trim();
		if (!title) return;
		handoverTasks = [
			...handoverTasks,
			{ id: `task-${Date.now()}-${handoverTasks.length}`, title, completed: false }
		];
		newTaskTitle = '';
	}

	function removeTask(idx: number) {
		handoverTasks = handoverTasks.filter((_, i) => i !== idx);
	}

	async function handleFileSelect(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;

		const ext = file.name.split('.').pop()?.toLowerCase() || '';
		if (!['pdf', 'jpg', 'jpeg', 'png'].includes(ext)) {
			notifyError('Unsupported file type. Please upload PDF, JPG, JPEG, or PNG.');
			input.value = '';
			return;
		}
		if (file.size > 5 * 1024 * 1024) {
			notifyError('File exceeds 5 MB maximum limit.');
			input.value = '';
			return;
		}

		uploadingFile = true;
		try {
			const uploaded = await api.uploadDocument(file);
			attachmentUrl = uploaded.url;
			attachmentName = uploaded.name;
			notifySuccess(`Uploaded ${uploaded.name}`);
		} catch (err) {
			if (!(err instanceof ApiError)) {
				notifyError('Failed to upload document.');
			}
			input.value = '';
		} finally {
			uploadingFile = false;
		}
	}

	function clearAttachment() {
		attachmentUrl = null;
		attachmentName = null;
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		if (!canSubmit) return;
		submitting = true;
		try {
			const effectiveEnd = leaveMode === 'Hourly' ? startDate : endDate;
			const res = await api.submitApplication({
				leaveType,
				leaveMode,
				startDate,
				endDate: effectiveEnd,
				hours: leaveMode === 'Hourly' ? hours : null,
				reason: reason.trim(),
				handoverEmail: handoverEmail || null,
				handoverNotes: handoverNotes.trim() || null,
				handoverTasks: handoverTasks.length > 0 ? handoverTasks : undefined,
				attachmentUrl,
				attachmentName
			});
			notifySuccess(res.message || 'Leave application submitted successfully.');
			try {
				appState.bootstrap = await api.getBootstrap();
			} catch {
				// ignore refresh error
			}
			setActiveView('my-applications');
		} catch (err) {
			if (!(err instanceof ApiError)) {
				notifyError('Failed to submit leave application.');
			}
		} finally {
			submitting = false;
		}
	}
</script>

<section class="max-w-5xl mx-auto space-y-6 animate-fade-in" aria-label="Apply for Leave">
	<header class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div>
			<h1 class="font-display text-2xl sm:text-3xl font-bold text-agri-ink tracking-tight">Apply for Leave</h1>
			<p class="text-sm text-agri-muted mt-1">
				Weekends and Kenya Gazetted Holidays are automatically excluded from your business day count.
			</p>
		</div>
		<button
			type="button"
			onclick={() => setActiveView('dashboard')}
			class="min-h-[44px] px-4 py-2 rounded-xl border border-agri-border bg-white hover:bg-agri-bg/80 active:scale-[0.98] text-slate-700 text-xs font-semibold transition-[background-color,transform] duration-150 ease-out inline-flex items-center gap-1.5 self-start sm:self-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
		>
			<i class="fa-solid fa-arrow-left text-[11px]" aria-hidden="true"></i>
			<span>Back to Dashboard</span>
		</button>
	</header>

	<form onsubmit={handleSubmit} class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
		<div class="lg:col-span-2 glass-panel rounded-2xl p-4 sm:p-6 space-y-6">
			{#if user?.eligibleForLeave === false}
				<div
					role="status"
					class="p-4 rounded-xl bg-amber-50/90 border border-amber-200/80 text-amber-950 text-xs flex items-start gap-2.5"
				>
					<i class="fa-solid fa-circle-info text-amber-700 mt-0.5 shrink-0" aria-hidden="true"></i>
					<div class="space-y-0.5">
						<p class="font-semibold">Leave Eligibility Disabled</p>
						<p class="text-amber-900">
							Leave eligibility is currently disabled for your account. Please contact HR if you believe this is an error or require an exception.
						</p>
					</div>
				</div>
			{/if}

			{#if isBlockedByBlackout}
				<div
					role="alert"
					class="p-4 rounded-xl bg-rose-50/95 border border-rose-200/90 text-rose-950 text-xs flex items-start gap-2.5"
				>
					<i class="fa-solid fa-ban text-rose-700 mt-0.5 shrink-0" aria-hidden="true"></i>
					<div class="space-y-1.5">
						<p class="font-semibold text-rose-900">Strict Blackout Period — Submission Blocked</p>
						<p class="text-rose-800">
							Your selected dates overlap a strict blackout period for your department. Choose different dates or contact HR for assistance.
						</p>
						<ul class="space-y-1 pt-0.5">
							{#each strictBlackouts as bp (bp.id)}
								<li class="font-medium text-rose-900 tabular-nums">
									&bull; <strong>{bp.name}</strong> ({formatDate(bp.startDate)} – {formatDate(bp.endDate)})
									{#if bp.reason}
										<span class="font-normal text-rose-800"> — {bp.reason}</span>
									{/if}
								</li>
							{/each}
						</ul>
					</div>
				</div>
			{/if}

			{#if warningBlackouts.length > 0}
				<div
					role="status"
					class="p-4 rounded-xl bg-amber-50/90 border border-amber-200/80 text-amber-950 text-xs flex items-start gap-2.5"
				>
					<i class="fa-solid fa-triangle-exclamation text-amber-700 mt-0.5 shrink-0" aria-hidden="true"></i>
					<div class="space-y-1.5">
						<p class="font-semibold text-amber-950">
							{isAdminOrHR && strictBlackouts.length > 0
								? 'Blackout Period Overlap (HR/Admin Override Enabled)'
								: 'Blackout Period Advisory'}
						</p>
						<ul class="space-y-1">
							{#each warningBlackouts as bp (bp.id)}
								<li class="font-medium text-amber-900 tabular-nums">
									&bull; <strong>{bp.name}</strong> ({formatDate(bp.startDate)} – {formatDate(bp.endDate)})
									{#if bp.severity === 'strict'}
										<span class="ml-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold uppercase">Strict</span>
									{/if}
									{#if bp.reason}
										<span class="font-normal text-amber-800"> — {bp.reason}</span>
									{/if}
								</li>
							{/each}
						</ul>
					</div>
				</div>
			{/if}

			<section aria-label="Leave Mode and Dates" class="space-y-5">
				{#if allowHourlyLeave}
					<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
						<div>
							<span class="text-xs font-semibold uppercase tracking-wider text-agri-muted">Leave Mode</span>
							<p class="text-xs text-agri-muted mt-0.5">Choose full business days or partial-day hours</p>
						</div>
						<div
							class="grid grid-cols-2 w-full sm:w-auto sm:inline-flex rounded-xl bg-slate-100 p-1 border border-agri-border"
							role="group"
							aria-label="Leave mode selection"
						>
							<button
								type="button"
								aria-pressed={leaveMode === 'Daily'}
								onclick={() => (leaveMode = 'Daily')}
								class="min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue {leaveMode === 'Daily'
									? 'bg-white text-emerald-700 shadow-2xs'
									: 'text-agri-muted hover:text-agri-ink'}"
							>
								Daily
							</button>
							<button
								type="button"
								aria-pressed={leaveMode === 'Hourly'}
								onclick={() => (leaveMode = 'Hourly')}
								class="min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue {leaveMode === 'Hourly'
									? 'bg-white text-emerald-700 shadow-2xs'
									: 'text-agri-muted hover:text-agri-ink'}"
							>
								Hourly
							</button>
						</div>
					</div>
				{/if}

				<div>
					<label for="leave-type" class="block text-xs font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
						Leave Type
					</label>
					<select
						id="leave-type"
						bind:value={leaveType}
						class="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
					>
						{#each availableLeaveTypes as type}
							<option value={type}>{type}</option>
						{/each}
					</select>
				</div>

				{#if leaveMode === 'Daily'}
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<div>
							<label for="start-date" class="block text-xs font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
								Start Date
							</label>
							<input
								id="start-date"
								type="date"
								bind:value={startDate}
								min={!allowBackdate ? todayIso : undefined}
								required
								class="min-h-[44px] w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
							/>
						</div>
						<div>
							<label for="end-date" class="block text-xs font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
								End Date
							</label>
							<input
								id="end-date"
								type="date"
								bind:value={endDate}
								min={startDate || (!allowBackdate ? todayIso : undefined)}
								required
								class="min-h-[44px] w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
							/>
						</div>
					</div>
				{:else}
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<div>
							<label for="hourly-date" class="block text-xs font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
								Date
							</label>
							<input
								id="hourly-date"
								type="date"
								bind:value={startDate}
								min={!allowBackdate ? todayIso : undefined}
								required
								class="min-h-[44px] w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
							/>
						</div>
						<div>
							<label for="hourly-hours" class="block text-xs font-semibold uppercase tracking-wider text-agri-muted mb-1.5">
								Hours (1 – 8)
							</label>
							<input
								id="hourly-hours"
								type="number"
								min="1"
								max="8"
								step="0.5"
								bind:value={hours}
								required
								class="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
							/>
						</div>
					</div>
				{/if}

				<div>
					<div class="flex items-center justify-between mb-1.5">
						<label for="leave-reason" class="text-xs font-semibold uppercase tracking-wider text-agri-muted">
							Reason for Leave
						</label>
						<span class="text-[11px] tabular-nums font-medium {reason.trim().length >= 10 ? 'text-emerald-700' : 'text-agri-muted'}">
							{reason.trim().length}/10 min chars
						</span>
					</div>
					<textarea
						id="leave-reason"
						rows="3"
						bind:value={reason}
						required
						minlength="10"
						placeholder="Briefly describe your leave request (at least 10 characters)..."
						class="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
					></textarea>
				</div>
			</section>

			<section aria-label="Supporting Document" class="pt-5 border-t border-slate-100 space-y-3">
				<div>
					<label for="supporting-doc" class="block text-sm font-bold text-agri-ink">
						Supporting Document / Medical Certificate (Optional)
					</label>
					<p class="text-xs text-agri-muted mt-0.5">
						Accepted formats: PDF, JPG, JPEG, PNG (max 5 MB).
					</p>
				</div>

				{#if attachmentName}
					<div class="flex items-center justify-between px-4 py-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 text-xs">
						<div class="flex items-center gap-2.5 min-w-0">
							<span class="w-7 h-7 rounded-full bg-transparent ring-1 ring-emerald-600/25 text-emerald-700 flex items-center justify-center shrink-0">
								<i class="fa-solid fa-paperclip text-xs" aria-hidden="true"></i>
							</span>
							<span class="font-semibold text-emerald-900 truncate">{attachmentName}</span>
						</div>
						<button
							type="button"
							onclick={clearAttachment}
							class="min-h-[44px] px-3 -mr-1.5 rounded-lg text-rose-700 hover:text-rose-800 hover:bg-rose-50 font-semibold ml-3 shrink-0 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
						>
							Remove
						</button>
					</div>
				{:else}
					<label
						for="supporting-doc"
						class="flex flex-col sm:flex-row sm:items-center gap-3 p-4 rounded-xl border border-dashed border-slate-300 bg-agri-bg/50 hover:border-emerald-500/60 hover:bg-emerald-50/20 transition-[background-color,border-color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer"
					>
						<span class="w-9 h-9 rounded-full bg-transparent ring-1 ring-emerald-600/20 text-emerald-700 flex items-center justify-center shrink-0">
							<i class="fa-solid fa-cloud-arrow-up text-sm" aria-hidden="true"></i>
						</span>
						<input
							id="supporting-doc"
							type="file"
							accept=".pdf,.jpg,.jpeg,.png"
							disabled={uploadingFile}
							onchange={handleFileSelect}
							class="block w-full min-w-0 overflow-hidden text-xs text-slate-700 file:mr-3 file:min-h-[44px] file:py-2 file:px-3.5 file:rounded-lg file:border file:border-agri-border file:text-xs file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue rounded-lg"
						/>
						{#if uploadingFile}
							<span role="status" aria-live="polite" class="text-xs text-brand-green-dark font-medium shrink-0 inline-flex items-center gap-2">
								<span class="h-2 w-16 rounded-full bg-brand-green-dark/25 animate-pulse" aria-hidden="true"></span>
								<span>Uploading...</span>
							</span>
						{/if}
					</label>
				{/if}
			</section>

			<section aria-label="Handover and Coverage" class="pt-5 border-t border-slate-100 space-y-4">
				<div>
					<h2 class="text-sm font-bold text-agri-ink">Handover &amp; Coverage (Optional)</h2>
					<p class="text-xs text-agri-muted mt-0.5">Nominate a colleague to cover your responsibilities while away.</p>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div>
						<label for="handover-colleague" class="block text-xs font-semibold text-agri-muted mb-1.5">
							Handover Colleague
						</label>
						<select
							id="handover-colleague"
							bind:value={handoverEmail}
							class="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
						>
							<option value="">None selected</option>
							{#each colleagues as col (col.email)}
								<option value={col.email}>{col.name} ({col.department})</option>
							{/each}
						</select>
					</div>
					<div>
						<label for="handover-notes" class="block text-xs font-semibold text-agri-muted mb-1.5">
							Handover Notes
						</label>
						<input
							id="handover-notes"
							type="text"
							bind:value={handoverNotes}
							placeholder="Key contacts or urgent notes..."
							class="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
						/>
					</div>
				</div>

				{#if allowHandoverTasks}
					<div>
						<label for="handover-task-input" class="block text-xs font-semibold text-agri-muted mb-1.5">Handover Task Checklist</label>
						<div class="flex gap-2">
							<input
								id="handover-task-input"
								type="text"
								bind:value={newTaskTitle}
								placeholder="Add a task to hand over..."
								onkeydown={(e) => {
									if (e.key === 'Enter') {
										e.preventDefault();
										addTask();
									}
								}}
								class="min-h-[44px] min-w-0 flex-1 px-3.5 py-2 rounded-xl border border-agri-border text-base sm:text-sm text-agri-ink bg-white caret-brand-green-dark placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]"
							/>
							<button
								type="button"
								onclick={addTask}
								class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 border border-agri-border text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
							>
								Add
							</button>
						</div>
						{#if handoverTasks.length > 0}
							<ul class="mt-3 space-y-1.5">
								{#each handoverTasks as task, idx (task.id)}
									<li class="flex items-center justify-between px-3.5 py-2 rounded-xl bg-agri-bg/90 border border-agri-border text-xs">
										<span class="text-slate-800">{task.title}</span>
										<button
											type="button"
											onclick={() => removeTask(idx)}
											class="min-w-[44px] min-h-[44px] -mr-1.5 rounded-lg text-rose-600 hover:text-rose-800 hover:bg-rose-50 flex items-center justify-center transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
											aria-label="Remove task: {task.title}"
										>
											<i class="fa-solid fa-trash-can" aria-hidden="true"></i>
										</button>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/if}
			</section>

			{#if checking || previewError || preview}
				<div class="lg:hidden" aria-live="polite">
					{#if checking}
						<div role="status" class="p-3.5 rounded-xl bg-agri-bg/90 border border-agri-border space-y-2 animate-pulse">
							<span class="sr-only">Calculating business days and deduction preview...</span>
							<div class="flex items-center justify-between gap-3" aria-hidden="true">
								<div class="h-3.5 w-28 rounded bg-slate-200/80"></div>
								<div class="h-3.5 w-24 rounded bg-slate-200/80"></div>
							</div>
							<div class="h-3 w-48 rounded bg-slate-200/60" aria-hidden="true"></div>
						</div>
					{:else if previewError}
						<div role="alert" class="p-3.5 rounded-xl bg-rose-50/90 border border-rose-200/80 text-rose-800 text-xs flex items-start gap-2">
							<i class="fa-solid fa-circle-exclamation text-rose-700 mt-0.5 shrink-0" aria-hidden="true"></i>
							<span>{previewError}</span>
						</div>
					{:else if preview}
						<div class="p-3.5 rounded-xl border space-y-2 text-xs {!preview.hasSufficientBalance
							? 'bg-rose-50/90 border-rose-200/80 text-rose-950'
							: preview.willBorrow > 0
								? 'bg-amber-50/90 border-amber-200/80 text-amber-950'
								: 'bg-emerald-50/70 border-emerald-200/80 text-emerald-950'}">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<span class="font-semibold flex items-center gap-1.5">
									<i class="fa-solid fa-calculator text-emerald-700 text-[11px]" aria-hidden="true"></i>
									<span>Deduction Preview</span>
								</span>
								<span class="font-bold tabular-nums">
									{formatDays(preview.businessDays)} business {preview.businessDays === 1 ? 'day' : 'days'}
									<span class="font-normal text-agri-muted">({formatDays(preview.calendarDays)} cal)</span>
								</span>
							</div>
							{#if !preview.hasSufficientBalance}
								<p role="alert" class="text-rose-800 font-medium flex items-start gap-1.5">
									<i class="fa-solid fa-circle-exclamation text-rose-700 mt-0.5 shrink-0" aria-hidden="true"></i>
									<span>{preview.warning || 'Insufficient leave balance for the selected dates.'}</span>
								</p>
							{:else if preview.willBorrow > 0}
								<p role="status" class="text-amber-900 font-medium tabular-nums flex items-start gap-1.5">
									<i class="fa-solid fa-triangle-exclamation text-amber-700 mt-0.5 shrink-0" aria-hidden="true"></i>
									<span>{preview.warning || `Borrowing ${formatDays(preview.willBorrow)} day(s) ahead of accrual.`}</span>
								</p>
							{/if}
							{#if teamClashes.length > 0}
								<p class="text-brand-blue-dark font-medium tabular-nums flex items-start gap-1.5 pt-1 border-t border-black/10">
									<i class="fa-solid fa-users text-brand-blue mt-0.5 shrink-0" aria-hidden="true"></i>
									<span>
										{teamClashes.length} {user?.department || 'department'}
										{teamClashes.length === 1 ? 'colleague overlaps' : 'colleagues overlap'} these dates
									</span>
								</p>
							{/if}
						</div>
					{/if}
				</div>
			{/if}

			<div class="pt-5 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3">
				<button
					type="button"
					onclick={() => setActiveView('dashboard')}
					class="min-h-[44px] w-full sm:w-auto px-4 py-2.5 rounded-xl border border-agri-border text-slate-700 text-sm font-semibold hover:bg-agri-bg/80 active:scale-[0.98] transition-[background-color,transform] duration-150 ease-out inline-flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={!canSubmit}
					class="min-h-[44px] w-full sm:w-auto px-5 py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green active:scale-[0.98] disabled:opacity-50 text-white text-sm font-semibold shadow-xs transition-[background-color,transform,opacity,box-shadow] duration-150 ease-out inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
				>
					{#if submitting}
						<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>
						<span>Submitting...</span>
					{:else}
						<i class="fa-solid fa-paper-plane text-xs" aria-hidden="true"></i>
						<span>Submit Application</span>
					{/if}
				</button>
			</div>
		</div>

		<aside aria-label="Live Deduction Preview" class="lg:sticky lg:top-6 space-y-4">
			<div class="glass-card rounded-2xl p-5 space-y-4">
				<header class="flex items-center justify-between border-b border-agri-border pb-3">
					<h2 class="text-sm font-bold text-agri-ink flex items-center gap-2.5">
						<span class="w-7 h-7 rounded-full bg-transparent ring-1 ring-emerald-600/20 text-emerald-700 flex items-center justify-center shrink-0">
							<i class="fa-solid fa-calculator text-xs" aria-hidden="true"></i>
						</span>
						<span>Live Deduction Preview</span>
					</h2>
					{#if preview}
						<span class="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">{leaveMode}</span>
					{/if}
				</header>

				{#if checking}
					<div role="status" aria-live="polite" class="space-y-4 py-1 animate-pulse">
						<span class="sr-only">Calculating business days...</span>
						<div class="grid grid-cols-2 divide-x divide-agri-border/75 border-b border-agri-border pb-3" aria-hidden="true">
							<div class="pr-3 space-y-1.5">
								<div class="h-3 w-20 rounded bg-slate-200/70"></div>
								<div class="h-6 w-12 rounded bg-slate-200/90"></div>
							</div>
							<div class="pl-3 space-y-1.5">
								<div class="h-3 w-20 rounded bg-slate-200/70"></div>
								<div class="h-6 w-12 rounded bg-slate-200/90"></div>
							</div>
						</div>
						<div class="divide-y divide-agri-border/75" aria-hidden="true">
							{#each [0, 1, 2, 3] as row (row)}
								<div class="py-2 flex items-center justify-between">
									<div class="h-3 w-28 rounded bg-slate-200/70"></div>
									<div class="h-3 w-10 rounded bg-slate-200/80"></div>
								</div>
							{/each}
						</div>
					</div>
				{:else if previewError}
					<div class="p-3 rounded-xl bg-rose-50/80 border border-rose-200/80 text-rose-800 text-xs" role="alert">
						{previewError}
					</div>
				{:else if preview}
					<div class="grid grid-cols-2 divide-x divide-agri-border/75 border-b border-agri-border pb-3">
						<div class="pr-3">
							<span class="text-[11px] text-agri-muted block">Business Days</span>
							<strong class="text-xl font-extrabold text-agri-ink tabular-nums">
								{formatDays(preview.businessDays)}
							</strong>
						</div>
						<div class="pl-3">
							<span class="text-[11px] text-agri-muted block">Calendar Days</span>
							<strong class="text-xl font-extrabold text-agri-ink tabular-nums">
								{formatDays(preview.calendarDays)}
							</strong>
						</div>
					</div>

					{#if preview.holidaysExcluded && preview.holidaysExcluded.length > 0}
						<div class="py-2.5 border-b border-agri-border text-xs text-emerald-950 space-y-2">
							<p class="font-semibold flex items-center gap-1.5">
								<i class="fa-solid fa-flag text-emerald-700 text-[11px]" aria-hidden="true"></i>
								<span>Gazetted Holidays Excluded</span>
							</p>
							<div class="flex flex-wrap gap-1.5">
								{#each preview.holidaysExcluded as h}
									<span class="px-2 py-0.5 rounded-md bg-white/80 border border-emerald-200/80 text-[11px] font-medium text-emerald-900">
										{h}
									</span>
								{/each}
							</div>
						</div>
					{/if}

					<div class="space-y-1.5">
						<p class="text-[11px] font-semibold uppercase tracking-wider text-agri-muted">
							4-Tier Deduction Waterfall
						</p>
						<div class="divide-y divide-agri-border/75 text-xs">
							{#if allowCompensationLeave}
								<div class="py-2 flex justify-between items-center">
									<span class="text-agri-muted">1. Compensation (TOIL)</span>
									<strong class="tabular-nums {preview.deductions.compensation > 0 ? 'text-agri-ink' : 'text-slate-500 font-medium'}">
										{preview.deductions.compensation > 0 ? `${formatDays(preview.deductions.compensation)} d` : '—'}
									</strong>
								</div>
							{/if}
							<div class="py-2 flex justify-between items-center">
								<span class="text-agri-muted">2. Brought Forward</span>
								<strong class="tabular-nums {preview.deductions.broughtForward > 0 ? 'text-agri-ink' : 'text-slate-500 font-medium'}">
									{preview.deductions.broughtForward > 0 ? `${formatDays(preview.deductions.broughtForward)} d` : '—'}
								</strong>
							</div>
							<div class="py-2 flex justify-between items-center">
								<span class="text-agri-muted">3. Annual Pool</span>
								<strong class="tabular-nums {preview.deductions.annual > 0 ? 'text-agri-ink' : 'text-slate-500 font-medium'}">
									{preview.deductions.annual > 0 ? `${formatDays(preview.deductions.annual)} d` : '—'}
								</strong>
							</div>
							{#if preview.deductions.sick > 0}
								<div class="py-2 flex justify-between items-center">
									<span class="text-agri-muted">Sick Entitlement</span>
									<strong class="tabular-nums text-agri-ink">{formatDays(preview.deductions.sick)} d</strong>
								</div>
							{/if}
							<div class="py-2 flex justify-between items-center {preview.willBorrow > 0 ? 'text-rose-700 font-semibold' : 'text-slate-700'}">
								<span>4. Advance / Deficit</span>
								<strong class="tabular-nums {preview.willBorrow > 0 ? '' : 'text-slate-500 font-medium'}">
									{preview.willBorrow > 0 ? `${formatDays(preview.willBorrow)} d` : '—'}
								</strong>
							</div>
						</div>
					</div>

					{#if preview.willBorrow > 0}
						<div class="pt-3 border-t border-agri-border text-amber-950 text-xs tabular-nums flex items-start gap-1.5" role="status">
							<i class="fa-solid fa-triangle-exclamation mt-0.5 text-amber-700 shrink-0" aria-hidden="true"></i>
							<span>{preview.warning || `Borrowing ${formatDays(preview.willBorrow)} day(s) ahead of accrual.`}</span>
						</div>
					{/if}

					{#if teamClashes.length > 0}
						<div class="pt-3 border-t border-agri-border text-xs text-[#083b5c] space-y-1.5" role="status">
							<p class="font-semibold flex items-center gap-1.5 text-brand-blue-dark">
								<i class="fa-solid fa-users text-brand-blue text-[11px]" aria-hidden="true"></i>
								<span>
									Team Overlap ({teamClashes.length} {teamClashes.length === 1 ? 'colleague' : 'colleagues'})
								</span>
							</p>
							<ul class="divide-y divide-agri-border/75">
								{#each teamClashes as clash (clash.id)}
									<li class="py-1.5 flex flex-col gap-0.5">
										<span class="font-semibold text-agri-ink truncate">{clash.name}</span>
										<span class="text-[11px] text-agri-muted tabular-nums">
											{clash.leaveType} &bull; {formatDate(clash.startDate)}{clash.startDate !== clash.endDate ? ` – ${formatDate(clash.endDate)}` : ''}
										</span>
									</li>
								{/each}
							</ul>
						</div>
					{/if}
				{:else}
					<p class="text-xs text-agri-muted py-5 text-center">
						Select your leave dates to preview business days and deduction breakdown.
					</p>
				{/if}
			</div>
		</aside>
	</form>
</section>
