<script lang="ts">
	import { api, ApiError, type BalanceCheckResult, type HandoverTask } from '$lib/api';
	import { appState, setActiveView } from '$lib/nav.svelte';
	import { formatDays, LEAVE_TYPES } from '$lib/format';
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
	let submitting = $state(false);
	let attachmentUrl = $state<string | null>(null);
	let attachmentName = $state<string | null>(null);
	let uploadingFile = $state(false);

	const colleagues = $derived(
		(appState.bootstrap?.colleagues ?? []).filter(
			(c) => c.email !== appState.bootstrap?.user?.email
		)
	);

	const canSubmit = $derived.by(() => {
		if (submitting || checking || uploadingFile) return false;
		if (!startDate) return false;
		if (leaveMode === 'Daily' && !endDate) return false;
		if (leaveMode === 'Hourly' && (!hours || hours <= 0 || hours > 8)) return false;
		if (reason.trim().length < 10) return false;
		if (preview && !preview.hasSufficientBalance) return false;
		return true;
	});

	let checkTimer: ReturnType<typeof setTimeout> | null = null;

	function schedulePreview() {
		if (checkTimer) clearTimeout(checkTimer);
		const effectiveEnd = leaveMode === 'Hourly' ? startDate : endDate;
		if (!startDate || !effectiveEnd) {
			preview = null;
			previewError = '';
			return;
		}
		checkTimer = setTimeout(runPreview, 250);
	}

	async function runPreview() {
		const effectiveEnd = leaveMode === 'Hourly' ? startDate : endDate;
		if (!startDate || !effectiveEnd) return;
		checking = true;
		previewError = '';
		try {
			preview = await api.checkBalance({
				leaveType,
				leaveMode,
				startDate,
				endDate: effectiveEnd,
				hours: leaveMode === 'Hourly' ? hours : null
			});
		} catch (err) {
			preview = null;
			previewError = err instanceof ApiError ? err.message : 'Could not calculate leave preview.';
		} finally {
			checking = false;
		}
	}

	$effect(() => {
		void leaveType;
		void leaveMode;
		void startDate;
		void endDate;
		void hours;
		schedulePreview();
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
			notifyError(err instanceof ApiError ? err.message : 'Failed to upload document.');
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
			notifyError(err instanceof ApiError ? err.message : 'Failed to submit leave application.');
		} finally {
			submitting = false;
		}
	}
</script>

<div class="max-w-5xl mx-auto space-y-6 animate-fade-in">
	<div class="bg-white shade-card-slate rounded-2xl border border-slate-200/80 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
		<div>
			<div class="text-xs font-semibold uppercase tracking-wider text-emerald-700">Leave Request</div>
			<h1 class="text-xl font-bold text-slate-900 mt-0.5 [text-wrap:balance]">Apply for Leave</h1>
			<p class="text-sm text-slate-500 mt-0.5 [text-wrap:pretty]">
				Weekends and Kenya Gazetted Holidays are automatically excluded from your business day count.
			</p>
		</div>
		<button
			type="button"
			onclick={() => setActiveView('dashboard')}
			class="px-3.5 py-2 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-600 text-xs font-semibold transition-[background-color,transform] duration-150 ease-out self-start sm:self-center cursor-pointer"
		>
			<i class="fa-solid fa-arrow-left mr-1.5 text-[11px]"></i>Back to Dashboard
		</button>
	</div>

	<form onsubmit={handleSubmit} class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
		<div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-5">
			<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
				<div>
					<span class="text-xs font-semibold uppercase tracking-wider text-slate-500">Leave Mode</span>
					<p class="text-xs text-slate-400 [text-wrap:pretty]">Choose full business days or partial-day hours</p>
				</div>
				<div class="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/60 self-start sm:self-auto">
					<button
						type="button"
						onclick={() => (leaveMode = 'Daily')}
						class="px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 ease-out cursor-pointer {leaveMode === 'Daily'
							? 'bg-white text-emerald-700 shadow-2xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Daily
					</button>
					<button
						type="button"
						onclick={() => (leaveMode = 'Hourly')}
						class="px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 ease-out cursor-pointer {leaveMode === 'Hourly'
							? 'bg-white text-emerald-700 shadow-2xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Hourly
					</button>
				</div>
			</div>

			<div>
				<label for="leave-type" class="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
					Leave Type
				</label>
				<select
					id="leave-type"
					bind:value={leaveType}
					class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
				>
					{#each LEAVE_TYPES as type}
						<option value={type}>{type}</option>
					{/each}
				</select>
			</div>

			{#if leaveMode === 'Daily'}
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div>
						<label for="start-date" class="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
							Start Date
						</label>
						<input
							id="start-date"
							type="date"
							bind:value={startDate}
							required
							class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
						/>
					</div>
					<div>
						<label for="end-date" class="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
							End Date
						</label>
						<input
							id="end-date"
							type="date"
							bind:value={endDate}
							min={startDate}
							required
							class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
						/>
					</div>
				</div>
			{:else}
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div>
						<label for="hourly-date" class="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
							Date
						</label>
						<input
							id="hourly-date"
							type="date"
							bind:value={startDate}
							required
							class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
						/>
					</div>
					<div>
						<label for="hourly-hours" class="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
							Hours (1 – 8)
						</label>
						<input
							id="hourly-hours"
							type="number"
							min="0.5"
							max="8"
							step="0.5"
							bind:value={hours}
							required
							class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
						/>
					</div>
				</div>
			{/if}

			<div>
				<div class="flex items-center justify-between mb-1.5">
					<label for="leave-reason" class="text-xs font-semibold uppercase tracking-wider text-slate-600">
						Reason for Leave
					</label>
					<span class="text-[11px] tabular-nums font-medium {reason.trim().length >= 10 ? 'text-emerald-700' : 'text-slate-400'}">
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
					class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
				></textarea>
			</div>

			<div class="pt-4 border-t border-slate-100 space-y-2.5">
				<div>
					<label for="supporting-doc" class="block text-sm font-bold text-slate-900">
						Supporting Document / Medical Certificate (Optional)
					</label>
					<p class="text-xs text-slate-500 [text-wrap:pretty]">
						Accepted formats: PDF, JPG, JPEG, PNG (max 5 MB).
					</p>
				</div>

				{#if attachmentName}
					<div class="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-xs">
						<div class="flex items-center gap-2 min-w-0">
							<i class="fa-solid fa-paperclip text-emerald-700 shrink-0"></i>
							<span class="font-semibold text-emerald-900 truncate">{attachmentName}</span>
						</div>
						<button
							type="button"
							onclick={clearAttachment}
							class="text-rose-600 hover:text-rose-700 font-semibold ml-3 shrink-0 transition-colors duration-150 cursor-pointer"
						>
							Remove
						</button>
					</div>
				{:else}
					<div class="flex items-center gap-3 p-3 rounded-xl border border-dashed border-slate-300/90 bg-slate-50/50">
						<input
							id="supporting-doc"
							type="file"
							accept=".pdf,.jpg,.jpeg,.png"
							disabled={uploadingFile}
							onchange={handleFileSelect}
							class="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-slate-200/80 file:text-xs file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-100 cursor-pointer"
						/>
						{#if uploadingFile}
							<span class="text-xs text-emerald-700 font-medium shrink-0 flex items-center gap-1.5">
								<i class="fa-solid fa-circle-notch fa-spin"></i> Uploading...
							</span>
						{/if}
					</div>
				{/if}
			</div>

			<div class="pt-4 border-t border-slate-100 space-y-4">
				<div>
					<h3 class="text-sm font-bold text-slate-900 [text-wrap:balance]">Handover &amp; Coverage (Optional)</h3>
					<p class="text-xs text-slate-500 [text-wrap:pretty]">Nominate a colleague to cover your responsibilities while away.</p>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div>
						<label for="handover-colleague" class="block text-xs font-semibold text-slate-600 mb-1">
							Handover Colleague
						</label>
						<select
							id="handover-colleague"
							bind:value={handoverEmail}
							class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
						>
							<option value="">None selected</option>
							{#each colleagues as col (col.email)}
								<option value={col.email}>{col.name} ({col.department})</option>
							{/each}
						</select>
					</div>
					<div>
						<label for="handover-notes" class="block text-xs font-semibold text-slate-600 mb-1">
							Handover Notes
						</label>
						<input
							id="handover-notes"
							type="text"
							bind:value={handoverNotes}
							placeholder="Key contacts or urgent notes..."
							class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
						/>
					</div>
				</div>

				<div>
					<span class="block text-xs font-semibold text-slate-600 mb-1.5">Handover Task Checklist</span>
					<div class="flex gap-2">
						<input
							type="text"
							bind:value={newTaskTitle}
							placeholder="Add a task to hand over..."
							onkeydown={(e) => {
								if (e.key === 'Enter') {
									e.preventDefault();
									addTask();
								}
							}}
							class="flex-1 px-3.5 py-2 rounded-xl border border-slate-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150"
						/>
						<button
							type="button"
							onclick={addTask}
							class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 border border-slate-200/80 text-xs font-semibold transition-[background-color,transform] duration-150 cursor-pointer"
						>
							Add
						</button>
					</div>
					{#if handoverTasks.length > 0}
						<ul class="mt-2.5 space-y-1.5">
							{#each handoverTasks as task, idx (task.id)}
								<li class="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50/80 border border-slate-200/80 text-xs">
									<span class="text-slate-700">{task.title}</span>
									<button
										type="button"
										onclick={() => removeTask(idx)}
										class="text-rose-500 hover:text-rose-700 p-1 transition-colors duration-150 cursor-pointer"
										aria-label="Remove task"
									>
										<i class="fa-solid fa-trash-can"></i>
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			</div>

			<div class="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
				<button
					type="button"
					onclick={() => setActiveView('dashboard')}
					class="px-4 py-2.5 rounded-xl border border-slate-200/80 text-slate-700 text-sm font-semibold hover:bg-slate-50 active:scale-[0.98] transition-[background-color,transform] duration-150 ease-out cursor-pointer"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={!canSubmit}
					class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white text-sm font-semibold shadow-xs transition-[background-color,transform,opacity,box-shadow] duration-150 ease-out flex items-center gap-2 cursor-pointer"
				>
					{#if submitting}
						<i class="fa-solid fa-circle-notch fa-spin"></i>
						<span>Submitting...</span>
					{:else}
						<i class="fa-solid fa-paper-plane text-xs"></i>
						<span>Submit Application</span>
					{/if}
				</button>
			</div>
		</div>

		<div class="lg:sticky lg:top-6 space-y-4">
			<div class="bg-white shade-card-emerald rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
				<div class="flex items-center justify-between border-b border-slate-100 pb-3">
					<h2 class="text-sm font-bold text-slate-900 flex items-center gap-2 [text-wrap:balance]">
						<span class="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-200/70 text-emerald-700 flex items-center justify-center">
							<i class="fa-solid fa-calculator text-xs"></i>
						</span>
						<span>Live Deduction Preview</span>
					</h2>
					{#if preview}
						<span class="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">{leaveMode}</span>
					{/if}
				</div>

				{#if checking}
					<div class="py-6 text-center text-xs text-slate-500">
						<i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-emerald-600"></i>Calculating business days...
					</div>
				{:else if previewError}
					<div class="p-3 rounded-xl bg-rose-50/80 border border-rose-200/80 text-rose-700 text-xs">
						{previewError}
					</div>
				{:else if preview}
					<div class="grid grid-cols-2 gap-2.5">
						<div class="p-3 rounded-xl bg-slate-50/80 border border-slate-200/80">
							<span class="text-[11px] text-slate-500 block">Business Days</span>
							<strong class="text-xl font-extrabold text-slate-900 tabular-nums">
								{formatDays(preview.businessDays)}
							</strong>
						</div>
						<div class="p-3 rounded-xl bg-slate-50/80 border border-slate-200/80">
							<span class="text-[11px] text-slate-500 block">Calendar Days</span>
							<strong class="text-xl font-extrabold text-slate-900 tabular-nums">
								{formatDays(preview.calendarDays)}
							</strong>
						</div>
					</div>

					{#if preview.holidaysExcluded && preview.holidaysExcluded.length > 0}
						<div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 text-xs text-emerald-900 space-y-2">
							<p class="font-semibold flex items-center gap-1.5">
								<i class="fa-solid fa-flag text-emerald-600 text-[11px]"></i>
								<span>Gazetted Holidays Excluded</span>
							</p>
							<div class="flex flex-wrap gap-1.5">
								{#each preview.holidaysExcluded as h}
									<span class="px-2 py-0.5 rounded-md bg-white border border-emerald-200/80 text-[11px] font-medium text-emerald-800">
										{h}
									</span>
								{/each}
							</div>
						</div>
					{/if}

					<div class="space-y-2.5 pt-2 border-t border-slate-100">
						<p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
							4-Tier Deduction Waterfall
						</p>
						<div class="space-y-2 text-xs">
							<div class="flex justify-between items-center">
								<span class="text-slate-600">1. Compensation (TOIL)</span>
								<strong class="tabular-nums text-slate-900">{formatDays(preview.deductions.compensation)} d</strong>
							</div>
							<div class="flex justify-between items-center">
								<span class="text-slate-600">2. Brought Forward</span>
								<strong class="tabular-nums text-slate-900">{formatDays(preview.deductions.broughtForward)} d</strong>
							</div>
							<div class="flex justify-between items-center">
								<span class="text-slate-600">3. Annual Pool</span>
								<strong class="tabular-nums text-slate-900">{formatDays(preview.deductions.annual)} d</strong>
							</div>
							{#if preview.deductions.sick > 0}
								<div class="flex justify-between items-center">
									<span class="text-slate-600">Sick Entitlement</span>
									<strong class="tabular-nums text-slate-900">{formatDays(preview.deductions.sick)} d</strong>
								</div>
							{/if}
							<div class="flex justify-between items-center pt-1.5 border-t border-slate-100 {preview.willBorrow > 0 ? 'text-rose-700 font-semibold' : 'text-slate-600'}">
								<span>4. Advance / Deficit</span>
								<strong class="tabular-nums">{formatDays(preview.willBorrow)} d</strong>
							</div>
						</div>
					</div>

					{#if preview.willBorrow > 0}
						<div class="p-3 rounded-xl bg-amber-50/90 border border-amber-200/80 text-amber-950 text-xs tabular-nums [text-wrap:pretty]">
							<i class="fa-solid fa-triangle-exclamation mr-1.5 text-amber-700"></i>
							{preview.warning || `Borrowing ${formatDays(preview.willBorrow)} day(s) ahead of accrual.`}
						</div>
					{/if}
				{:else}
					<p class="text-xs text-slate-400 py-5 text-center [text-wrap:pretty]">
						Select your leave dates to preview business days and deduction breakdown.
					</p>
				{/if}
			</div>
		</div>
	</form>
</div>
