<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type TeamAvailabilityPayload } from '$lib/api';

	let { scope = 'hr', refreshKey = 0 }: { scope?: 'supervisor' | 'hr'; refreshKey?: number } = $props();

	const now = new Date();
	const todayYear = now.getFullYear();
	const todayMonth = now.getMonth() + 1;
	const todayDay = now.getDate();

	let year = $state(todayYear);
	let month = $state(todayMonth);
	let department = $state('all');
	let staffSearch = $state('');
	let loading = $state(true);
	let loadError = $state('');
	let data = $state<TeamAvailabilityPayload | null>(null);
	let selectedCell = $state<{
		key: string;
		staffName: string;
		date: string;
		status: 'leave' | 'pending' | 'handover' | 'holiday' | 'overlap';
		detail: string;
	} | null>(null);

	function formatDayIso(dayNum: number): string {
		return `${year}-${String(month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
	}

	function inspectCell(
		key: string,
		staffName: string,
		date: string,
		status: 'leave' | 'pending' | 'handover' | 'holiday' | 'overlap',
		detail: string
	) {
		if (selectedCell?.key === key) {
			selectedCell = null;
			return;
		}
		selectedCell = { key, staffName, date, status, detail };
	}

	function selectedStatusLabel(status: 'leave' | 'pending' | 'handover' | 'holiday' | 'overlap'): string {
		if (status === 'leave') return 'Approved Leave';
		if (status === 'pending') return 'Pending Review';
		if (status === 'handover') return 'Handover Cover';
		if (status === 'holiday') return 'Public Holiday';
		return 'Dept Overlap';
	}

	function isSickLeaveCell(cell: { status: string; code?: string; detail?: string }): boolean {
		return cell.status === 'leave' && (cell.code === 'SK' || /sick/i.test(cell.detail || ''));
	}

	function selectedStatusBadgeClass(status: 'leave' | 'pending' | 'handover' | 'holiday' | 'overlap'): string {
		if (status === 'leave') return 'bg-brand-green-dark text-white';
		if (status === 'pending') return 'bg-amber-50 text-amber-950 border border-dashed border-amber-700';
		if (status === 'handover') return 'bg-brand-blue/12 text-brand-blue-dark border border-brand-blue/25';
		if (status === 'holiday') return 'bg-amber-100 text-amber-900 border border-amber-200';
		return 'bg-rose-600 text-white';
	}

	const monthNames = [
		'January',
		'February',
		'March',
		'April',
		'May',
		'June',
		'July',
		'August',
		'September',
		'October',
		'November',
		'December'
	];

	const weekdayLabels = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

	const monthLabel = $derived(`${monthNames[month - 1] || ''} ${year}`);

	const dayHeaders = $derived.by(() => {
		const total = data?.daysInMonth ?? new Date(year, month, 0).getDate();
		const list: { day: number; weekday: string; isWeekend: boolean; isToday: boolean }[] = [];
		for (let d = 1; d <= total; d++) {
			const dow = new Date(year, month - 1, d).getDay();
			list.push({
				day: d,
				weekday: weekdayLabels[dow],
				isWeekend: dow === 0 || dow === 6,
				isToday: year === todayYear && month === todayMonth && d === todayDay
			});
		}
		return list;
	});

	const overlapByDay = $derived.by(() => {
		const map = new Map<number, { department: string; count: number }[]>();
		for (const o of data?.deptOverlaps ?? []) {
			map.set(o.day, o.conflicts);
		}
		return map;
	});

	const filteredMatrix = $derived.by(() => {
		const rows = data?.matrix ?? [];
		const q = staffSearch.trim().toLowerCase();
		if (!q) return rows;
		return rows.filter(
			(row) =>
				row.name.toLowerCase().includes(q) ||
				row.department.toLowerCase().includes(q)
		);
	});

	function csvCell(value: unknown): string {
		const raw = String(value ?? '');
		const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
		return `"${safe.replace(/"/g, '""')}"`;
	}

	function exportWallchartCsv() {
		if (!data || filteredMatrix.length === 0) return;
		const daysCount = data.daysInMonth;
		const headers = ['Staff Name', 'Department'];
		for (let d = 1; d <= daysCount; d++) {
			headers.push(String(d));
		}

		const lines: string[] = [headers.map(csvCell).join(',')];
		for (const row of filteredMatrix) {
			const dayMap = new Map(row.days.map((c) => [c.day, c]));
			const cols: unknown[] = [row.name, row.department];
			for (let d = 1; d <= daysCount; d++) {
				const cell = dayMap.get(d);
				if (!cell) {
					cols.push('');
				} else if (cell.status === 'leave') {
					cols.push(cell.code || 'Leave');
				} else if (cell.status === 'pending') {
					cols.push(cell.code ? `${cell.code} (Pending)` : 'Pending');
				} else if (cell.status === 'handover') {
					cols.push('Handover');
				} else if (cell.status === 'holiday') {
					cols.push(cell.detail ? `Holiday: ${cell.detail}` : 'Holiday');
				} else if (cell.status === 'weekend') {
					cols.push('Weekend');
				} else {
					cols.push('Working');
				}
			}
			lines.push(cols.map(csvCell).join(','));
		}

		const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `agrileave-wallchart-${year}-${month}.csv`;
		document.body.appendChild(a);
		a.click();
		a.remove();
		URL.revokeObjectURL(url);
	}

	let reqSeq = 0;

	async function loadWallchart() {
		const seq = ++reqSeq;
		loading = true;
		loadError = '';
		try {
			const res = await api.getTeamAvailability({
				year,
				month,
				department,
				scope
			});
			if (seq !== reqSeq) return;
			data = res;
		} catch (err) {
			if (seq !== reqSeq) return;
			loadError = err instanceof ApiError ? err.message : 'Unable to load team availability wallchart.';
		} finally {
			if (seq === reqSeq) loading = false;
		}
	}

	function shiftMonth(delta: number) {
		selectedCell = null;
		let nextMonth = month + delta;
		let nextYear = year;
		if (nextMonth < 1) {
			nextMonth = 12;
			nextYear -= 1;
		} else if (nextMonth > 12) {
			nextMonth = 1;
			nextYear += 1;
		}
		month = nextMonth;
		year = nextYear;
		loadWallchart();
	}

	function jumpToToday() {
		selectedCell = null;
		year = todayYear;
		month = todayMonth;
		loadWallchart();
	}

	function handleDeptChange() {
		selectedCell = null;
		loadWallchart();
	}

	const dailyCoverage = $derived.by(() => {
		if (!data || filteredMatrix.length === 0) return null;
		const isCurrentMonth = year === todayYear && month === todayMonth;
		const focusDay = isCurrentMonth ? now.getDate() : 1;
		let available = 0;
		let onLeave = 0;
		let pendingCount = 0;
		for (const row of filteredMatrix) {
			const cell = row.days.find((d) => d.day === focusDay);
			if (!cell || cell.status === 'working' || cell.status === 'handover') available += 1;
			else if (cell.status === 'leave') onLeave += 1;
			else if (cell.status === 'pending') pendingCount += 1;
		}
		const holidayDays = new Set<number>();
		for (const cell of filteredMatrix[0]?.days ?? []) {
			if (cell.status === 'holiday') holidayDays.add(cell.day);
		}
		return {
			label: isCurrentMonth ? 'Today' : `${monthLabel.split(' ')[0]} 1`,
			available,
			onLeave,
			pendingCount,
			holidays: holidayDays.size
		};
	});

	let mounted = false;
	let lastRefreshKey = 0;

	onMount(() => {
		lastRefreshKey = refreshKey;
		mounted = true;
		loadWallchart();
	});

	$effect(() => {
		const current = refreshKey;
		if (mounted && current > 0 && current !== lastRefreshKey) {
			lastRefreshKey = current;
			loadWallchart();
		}
	});
</script>

<section
	aria-label="Team Availability Wallchart"
	class="glass-panel rounded-2xl overflow-hidden animate-fade-in"
>
	<!-- Header & Controls -->
	<header class="relative overflow-hidden brand-header-dark px-4 sm:px-5 py-4 text-white flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div class="flex items-start gap-3">
			<span class="mt-0.5 text-emerald-400 bg-transparent shrink-0" aria-hidden="true">
				<i class="fa-solid fa-calendar-days text-base"></i>
			</span>
			<div>
				<h2 class="text-base font-bold tracking-tight text-balance">
					{scope === 'hr' ? 'Organization Availability Wallchart' : 'Team Availability Wallchart'}
				</h2>
				<p class="text-xs text-emerald-100 mt-0.5">
					Monthly staff-by-day coverage matrix with public holidays, handover cover, and 2+ department overlap alerts.
				</p>
			</div>
		</div>

		<div class="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full lg:w-auto">
			<div class="relative w-full sm:w-44">
				<i class="fa-solid fa-magnifying-glass text-emerald-100/85 text-[11px] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true"></i>
				<label for="wallchart-search-{scope}" class="sr-only">Filter staff by name or department</label>
				<input
					id="wallchart-search-{scope}"
					type="search"
					bind:value={staffSearch}
					placeholder="Filter staff..."
					class="w-full min-h-[44px] pl-8 pr-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white placeholder:text-emerald-100/85 text-base sm:text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 transition-[background-color,border-color] duration-150 ease-[var(--ease-out-expo)]"
				/>
			</div>

			<label for="wallchart-dept-{scope}" class="sr-only">Filter by department</label>
			<select
				id="wallchart-dept-{scope}"
				bind:value={department}
				onchange={handleDeptChange}
				class="w-full sm:w-auto min-h-[44px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white text-base sm:text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
			>
				<option value="all" class="text-agri-ink">All Departments</option>
				{#each data?.departments ?? [] as dept (dept)}
					<option value={dept} class="text-agri-ink">{dept}</option>
				{/each}
			</select>

			<div class="flex items-center gap-2 w-full sm:w-auto">
				<div class="flex-1 sm:flex-initial justify-between inline-flex items-center rounded-xl bg-white/10 border border-white/20 overflow-hidden">
					<button
						type="button"
						onclick={() => shiftMonth(-1)}
						class="min-w-[44px] min-h-[44px] px-3 hover:bg-white/15 text-white flex items-center justify-center transition-ui cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
						aria-label="Previous month"
					>
						<i class="fa-solid fa-chevron-left text-xs" aria-hidden="true"></i>
					</button>
					<span class="px-3 text-xs font-bold tabular-nums min-w-[120px] text-center">
						{monthLabel}
					</span>
					<button
						type="button"
						onclick={() => shiftMonth(1)}
						class="min-w-[44px] min-h-[44px] px-3 hover:bg-white/15 text-white flex items-center justify-center transition-ui cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
						aria-label="Next month"
					>
						<i class="fa-solid fa-chevron-right text-xs" aria-hidden="true"></i>
					</button>
				</div>

				<button
					type="button"
					onclick={jumpToToday}
					class="min-h-[44px] px-3.5 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green text-white text-xs font-semibold transition-ui active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 shrink-0"
				>
					Today
				</button>

				<button
					type="button"
					onclick={exportWallchartCsv}
					disabled={!data || filteredMatrix.length === 0}
					aria-label="Export wallchart as CSV"
					title="Export CSV"
					class="min-h-[44px] px-3 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark disabled:opacity-45 border border-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 shrink-0"
				>
					<i class="fa-solid fa-file-csv text-xs" aria-hidden="true"></i>
					<span class="hidden sm:inline">Export CSV</span>
				</button>

				<button
					type="button"
					onclick={loadWallchart}
					disabled={loading}
					aria-label="Refresh wallchart"
					title="Refresh wallchart"
					class="min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-50 border border-white/20 text-white flex items-center justify-center transition-ui active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 shrink-0"
				>
					<i class="fa-solid fa-rotate {loading ? 'fa-spin' : ''} text-xs" aria-hidden="true"></i>
				</button>
			</div>
		</div>
	</header>

	{#if dailyCoverage}
		<div
			class="px-4 sm:px-5 py-2.5 bg-agri-sidebar/85 border-b border-agri-border flex flex-wrap items-center justify-between gap-2 text-xs"
			aria-label="Team coverage summary"
		>
			<div class="flex flex-wrap items-center gap-2 sm:gap-3">
				<span class="font-semibold text-agri-muted uppercase tracking-wider text-[11px]">{dailyCoverage.label} Coverage:</span>
				<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-green-soft border border-brand-green/25 text-status-approved-text font-semibold tabular-nums">
					<span class="w-2 h-2 rounded-full bg-brand-green-dark" aria-hidden="true"></span>
					<span>Available {dailyCoverage.available}</span>
				</span>
				<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200/80 text-brand-blue-dark font-semibold tabular-nums">
					<span class="w-2 h-2 rounded-full bg-brand-blue" aria-hidden="true"></span>
					<span>On Leave {dailyCoverage.onLeave}</span>
				</span>
				{#if dailyCoverage.pendingCount > 0}
					<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200/80 text-amber-900 font-semibold tabular-nums">
						<span class="w-2 h-2 rounded-full bg-amber-600" aria-hidden="true"></span>
						<span>Pending {dailyCoverage.pendingCount}</span>
					</span>
				{/if}
			</div>
			<span class="text-[11px] font-medium text-agri-muted tabular-nums">
				{dailyCoverage.holidays} gazetted {dailyCoverage.holidays === 1 ? 'holiday' : 'holidays'} in {monthLabel.split(' ')[0]}
			</span>
		</div>
	{/if}

	{#if loadError}
		<div role="alert" class="p-6 text-center space-y-3">
			<p class="text-xs font-medium text-rose-700">{loadError}</p>
			<button
				type="button"
				onclick={loadWallchart}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-brand-green-dark hover:bg-brand-green text-white text-xs font-semibold cursor-pointer"
			>
				Retry
			</button>
		</div>
	{:else if loading && !data}
		<div role="status" aria-live="polite" class="p-4 sm:p-5 space-y-3 animate-pulse">
			<span class="sr-only">Loading monthly wallchart…</span>
			<div class="flex items-center gap-2 pb-2 border-b border-agri-border">
				<div class="h-4 w-32 sm:w-44 rounded bg-slate-200/80 shrink-0"></div>
				<div class="flex-1 grid grid-cols-7 sm:grid-cols-14 gap-1.5">
					{#each Array(14) as _, i (i)}
						<div class="h-6 rounded bg-slate-200/70 {i >= 7 ? 'hidden sm:block' : ''}"></div>
					{/each}
				</div>
			</div>
			{#each Array(6) as _, r (r)}
				<div class="flex items-center gap-2 py-1">
					<div class="w-32 sm:w-44 shrink-0 space-y-1.5">
						<div class="h-3.5 w-24 sm:w-32 rounded bg-slate-200/80"></div>
						<div class="h-2.5 w-16 sm:w-20 rounded bg-slate-100"></div>
					</div>
					<div class="flex-1 grid grid-cols-7 sm:grid-cols-14 gap-1.5">
						{#each Array(14) as _, c (c)}
							<div class="h-9 rounded bg-slate-100/90 {c >= 7 ? 'hidden sm:block' : ''}"></div>
						{/each}
					</div>
				</div>
			{/each}
		</div>
	{:else if !data || data.matrix.length === 0}
		<div class="p-10 text-center text-xs text-agri-muted">
			No active team members found for this scope/department.
		</div>
	{:else if filteredMatrix.length === 0}
		<div class="p-10 text-center text-xs text-agri-muted space-y-2.5">
			<p class="font-semibold text-slate-800">No staff members match "{staffSearch.trim()}"</p>
			<button
				type="button"
				onclick={() => (staffSearch = '')}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-agri-border text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
			>
				Clear Filter
			</button>
		</div>
	{:else}
		<div class="overflow-x-auto max-h-[65dvh] sm:max-h-[520px] overflow-y-auto overscroll-x-contain relative">
			<table class="w-full border-collapse text-[11px]">
				<thead class="sticky top-0 z-20 bg-agri-bg shadow-[0_1px_0_rgba(15,23,42,0.08)]">
					<tr>
						<th
							scope="col"
							class="sticky left-0 z-30 bg-agri-bg text-left px-2.5 sm:px-4 py-2.5 font-bold text-slate-700 uppercase tracking-wider text-[10px] min-w-[116px] max-w-[128px] sm:min-w-[180px] sm:max-w-[200px] border-r border-agri-border"
						>
							Staff Member
						</th>
						{#each dayHeaders as dh (dh.day)}
							<th
								scope="col"
								class="px-1 py-2 text-center font-semibold min-w-[44px] sm:min-w-[34px] border-r border-slate-100 tabular-nums {dh.isToday
									? 'bg-emerald-50 text-emerald-900 shadow-[inset_1px_0_0_var(--color-brand-green-dark)] border-b-2 border-b-brand-green-dark'
									: dh.isWeekend
										? 'bg-agri-sidebar/90 text-agri-muted'
										: 'text-slate-700'}"
							>
								<span class="block text-[9px] uppercase leading-none opacity-80">{dh.weekday}</span>
								<span class="block mt-1 {dh.isToday ? 'underline font-extrabold' : ''}">{dh.day}</span>
							</th>
						{/each}
					</tr>
				</thead>

				<tbody class="divide-y divide-agri-border/60">
					{#each filteredMatrix as row (row.email)}
						<tr class="hover:bg-agri-bg/80 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]">
							<th
								scope="row"
								class="sticky left-0 z-10 bg-white px-2.5 sm:px-4 py-2 text-left border-r border-agri-border min-w-[116px] max-w-[128px] sm:min-w-[180px] sm:max-w-[200px]"
							>
								<p class="font-semibold text-agri-ink truncate text-xs">{row.name}</p>
								<p class="text-[10px] text-agri-muted truncate font-normal">{row.department}</p>
							</th>

							{#each row.days as cell, idx (cell.day)}
								{@const cellKey = `${row.email}:${cell.day}`}
								{@const isInspectable =
									cell.status === 'leave' ||
									cell.status === 'pending' ||
									cell.status === 'handover' ||
									cell.status === 'holiday'}
								{@const isSelected = selectedCell?.key === cellKey}
								{@const isSick = isSickLeaveCell(cell)}
								{@const isToday = Boolean(dayHeaders[idx]?.isToday)}
								<td
									title="{row.name} • {cell.date} • {cell.status.toUpperCase()}{cell.detail ? `: ${cell.detail}` : ''}"
									class="px-0.5 py-0.5 text-center min-w-[44px] sm:min-w-[34px] border-r border-slate-100/80 tabular-nums select-none {isToday ? 'shadow-[inset_1px_0_0_var(--color-brand-green-dark)]' : ''} {isSelected ? 'outline-2 -outline-offset-2 outline-slate-900' : ''} {cell.status === 'weekend'
										? 'bg-agri-sidebar/90 text-agri-muted'
										: cell.status === 'holiday'
											? 'bg-amber-100/80 text-amber-900'
											: isSick
												? 'wallchart-sick-hatch text-rose-900 border border-rose-300 font-bold'
												: cell.status === 'leave'
													? 'bg-brand-green-dark text-white font-bold'
													: cell.status === 'pending'
														? 'bg-amber-50 border border-dashed border-amber-700 text-amber-950 font-bold'
														: cell.status === 'handover'
															? 'bg-brand-blue/12 text-brand-blue-dark font-semibold'
															: 'bg-white'}"
								>
									{#if isInspectable}
										<button
											type="button"
											onclick={() =>
												inspectCell(
													cellKey,
													row.name,
													cell.date,
													cell.status as 'leave' | 'pending' | 'handover' | 'holiday',
													cell.detail || cell.code || cell.status
												)}
											aria-pressed={isSelected}
											class="w-full min-h-[44px] flex items-center justify-center cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900 rounded-xs"
										>
											{#if cell.status === 'holiday'}
												<i class="fa-solid fa-flag text-[10px]" aria-hidden="true"></i>
												<span class="sr-only">Public Holiday: {cell.detail}</span>
											{:else if cell.status === 'leave'}
												<span aria-hidden="true">{cell.code || 'AL'}</span>
												<span class="sr-only">Approved {cell.detail}</span>
											{:else if cell.status === 'pending'}
												<span aria-hidden="true">?</span>
												<span class="sr-only">Pending {cell.detail}</span>
											{:else}
												<i class="fa-solid fa-handshake text-[10px]" aria-hidden="true"></i>
												<span class="sr-only">{cell.detail}</span>
											{/if}
										</button>
									{:else if cell.status === 'weekend'}
										<span class="inline-flex items-center justify-center min-h-[44px]" aria-hidden="true">•</span>
										<span class="sr-only">Weekend ({cell.date})</span>
									{:else}
										<span class="inline-block min-h-[44px]" aria-hidden="true"></span>
										<span class="sr-only">Available</span>
									{/if}
								</td>
							{/each}
						</tr>
					{/each}

					{#if data.deptOverlaps.length > 0}
						<tr class="bg-rose-50/80 border-t-2 border-rose-200">
							<th
								scope="row"
								class="sticky left-0 z-10 bg-rose-50 px-2.5 sm:px-4 py-2 text-left border-r border-rose-200 text-rose-800 font-bold text-[10px] uppercase tracking-wider min-w-[116px] max-w-[128px] sm:min-w-[180px] sm:max-w-[200px]"
							>
								<i class="fa-solid fa-triangle-exclamation mr-1" aria-hidden="true"></i>
								Dept Overlaps
							</th>
							{#each dayHeaders as dh (dh.day)}
								{@const conflicts = overlapByDay.get(dh.day)}
								{@const overlapKey = `overlap:${dh.day}`}
								{@const isOverlapSelected = selectedCell?.key === overlapKey}
								<td
									title={conflicts
										? `Scheduling Conflict: ${conflicts.map((c) => `${c.department} (${c.count} away)`).join(', ')}`
										: ''}
									class="px-0.5 py-0.5 text-center min-w-[44px] sm:min-w-[34px] border-r border-rose-100 {dh.isToday ? 'shadow-[inset_1px_0_0_var(--color-brand-green-dark)]' : ''} {isOverlapSelected ? 'outline-2 -outline-offset-2 outline-rose-800' : ''}"
								>
									{#if conflicts}
										<button
											type="button"
											onclick={() =>
												inspectCell(
													overlapKey,
													'Department Overlap',
													formatDayIso(dh.day),
													'overlap',
													conflicts.map((c) => `${c.department} (${c.count} away)`).join(', ')
												)}
											aria-pressed={isOverlapSelected}
											class="w-full min-w-[44px] sm:min-w-0 min-h-[44px] inline-flex items-center justify-center rounded-md cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-rose-800"
										>
											<span class="inline-flex items-center justify-center w-5 h-5 rounded-full bg-rose-600 text-white font-bold text-[10px]" aria-hidden="true">
												!
											</span>
											<span class="sr-only">
												Conflict: {conflicts.map((c) => `${c.department} (${c.count} away)`).join(', ')}
											</span>
										</button>
									{/if}
								</td>
							{/each}
						</tr>
					{/if}
				</tbody>
			</table>
		</div>

		{#if selectedCell}
			<div
				role="status"
				aria-live="polite"
				class="px-4 sm:px-5 py-2.5 bg-agri-bg border-t border-agri-border flex items-center justify-between gap-3 text-xs"
			>
				<div class="min-w-0 space-y-0.5">
					<div class="flex flex-wrap items-center gap-2">
						<span class="font-bold text-agri-ink">{selectedCell.staffName}</span>
						<span class="text-agri-muted tabular-nums">{selectedCell.date}</span>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold {selectedStatusBadgeClass(selectedCell.status)}">
							{selectedStatusLabel(selectedCell.status)}
						</span>
					</div>
					{#if selectedCell.detail}
						<p class="text-slate-700 text-pretty">{selectedCell.detail}</p>
					{/if}
				</div>
				<button
					type="button"
					onclick={() => (selectedCell = null)}
					aria-label="Dismiss cell details"
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-agri-muted hover:text-agri-ink hover:bg-slate-200/70 shrink-0 cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</div>
		{/if}

		<!-- Legend & Footer -->
		<footer class="px-4 sm:px-5 py-3 bg-white/60 backdrop-blur-sm border-t border-agri-border flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-700">
			<div class="flex flex-wrap items-center gap-3">
				<span class="inline-flex items-center gap-1.5">
					<span class="w-4 h-4 rounded bg-brand-green-dark text-white text-[9px] font-bold inline-flex items-center justify-center">AN</span>
					Approved Leave
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="w-4 h-4 rounded wallchart-sick-hatch border border-rose-300 text-rose-900 text-[9px] font-bold inline-flex items-center justify-center">SK</span>
					Sick Leave
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="w-4 h-4 rounded bg-amber-50 border border-dashed border-amber-700 text-amber-950 text-[9px] font-bold inline-flex items-center justify-center">?</span>
					Pending Review
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="w-4 h-4 rounded bg-brand-blue/12 text-brand-blue-dark text-[9px] inline-flex items-center justify-center">
						<i class="fa-solid fa-handshake" aria-hidden="true"></i>
					</span>
					Handover Cover
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="w-4 h-4 rounded bg-amber-100 text-amber-900 text-[9px] inline-flex items-center justify-center">
						<i class="fa-solid fa-flag" aria-hidden="true"></i>
					</span>
					Public Holiday
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="w-4 h-4 rounded bg-agri-sidebar/90 border border-agri-border text-agri-muted text-[9px] inline-flex items-center justify-center">•</span>
					Weekend
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="w-4 h-4 rounded-full bg-rose-600 text-white text-[9px] font-bold inline-flex items-center justify-center">!</span>
					2+ Dept Overlap
				</span>
			</div>
			<span class="font-medium text-agri-muted tabular-nums">
				{#if staffSearch.trim()}
					Showing {filteredMatrix.length} of {data.totalStaff} team {data.totalStaff === 1 ? 'member' : 'members'} &bull; Monthly coverage matrix
				{:else}
					Showing {data.totalStaff} team {data.totalStaff === 1 ? 'member' : 'members'} &bull; Monthly coverage matrix
				{/if}
			</span>
		</footer>
	{/if}
</section>
