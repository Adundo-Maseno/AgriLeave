<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, type LeaveApplication, type StaffMember } from '$lib/api';
	import { formatDate, formatDays, statusBadgeClass } from '$lib/format';
	import { notifySuccess } from '$lib/toast.svelte';

	type ReportViewType = 'overview' | 'utilization' | 'deficit' | 'trends' | 'applications';

	const currentYear = new Date().getFullYear();
	const yearOptions = [currentYear, currentYear - 1, currentYear - 2];

	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let refreshing = $state(false);
	let staffList = $state<StaffMember[]>([]);
	let applications = $state<LeaveApplication[]>([]);

	let reportType = $state<ReportViewType>('overview');
	let selectedYear = $state<number>(currentYear);
	let selectedDepartment = $state<string>('all');
	let searchQuery = $state<string>('');
	let deficitFilter = $state<'all' | 'deficit' | 'healthy'>('all');
	let appStatusFilter = $state<string>('all');

	function formatSparseDays(val: number | undefined | null): string {
		const num = Number(val ?? 0);
		return num === 0 ? '—' : formatDays(num);
	}

	function resetFilters() {
		selectedDepartment = 'all';
		searchQuery = '';
		deficitFilter = 'all';
		appStatusFilter = 'all';
	}

	const hasActiveFilters = $derived(
		selectedDepartment !== 'all' ||
			searchQuery.trim().length > 0 ||
			deficitFilter !== 'all' ||
			appStatusFilter !== 'all'
	);

	let loadSeq = 0;
	let lastLoadedYear: number | null = null;

	async function loadReports(isRefresh = false, year = selectedYear) {
		const seq = ++loadSeq;
		loadError = null;
		if (isRefresh) {
			refreshing = true;
		} else {
			loading = true;
		}
		try {
			const [staffRes, appsRes] = await Promise.all([
				api.getStaff(false),
				api.getApplications({ scope: 'all', year, limit: 1000 })
			]);
			if (seq !== loadSeq) return;
			staffList = staffRes ?? [];
			applications = appsRes ?? [];
			lastLoadedYear = year;
			if (isRefresh) {
				notifySuccess('Report data refreshed.');
			}
		} catch (err) {
			if (seq !== loadSeq) return;
			loadError = err instanceof ApiError ? err.message : 'Failed to load report data.';
		} finally {
			if (seq === loadSeq) {
				loading = false;
				refreshing = false;
			}
		}
	}

	async function loadYearApplications(year: number) {
		const seq = ++loadSeq;
		loadError = null;
		refreshing = true;
		try {
			const appsRes = await api.getApplications({ scope: 'all', year, limit: 1000 });
			if (seq !== loadSeq) return;
			applications = appsRes ?? [];
			lastLoadedYear = year;
		} catch (err) {
			if (seq !== loadSeq) return;
			loadError = err instanceof ApiError ? err.message : 'Failed to load applications for selected year.';
		} finally {
			if (seq === loadSeq) {
				refreshing = false;
			}
		}
	}

	onMount(() => {
		lastLoadedYear = selectedYear;
		loadReports(false, selectedYear);
	});

	$effect(() => {
		const year = selectedYear;
		if (lastLoadedYear === null || year === lastLoadedYear) return;
		lastLoadedYear = year;
		loadYearApplications(year);
	});

	const departments = $derived.by(() => {
		const set = new Set<string>();
		for (const s of staffList) {
			if (s.department?.trim()) set.add(s.department.trim());
		}
		return Array.from(set).sort((a, b) => a.localeCompare(b));
	});

	const filteredStaff = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return staffList.filter((s) => {
			if (selectedDepartment !== 'all' && s.department.toLowerCase() !== selectedDepartment.toLowerCase()) {
				return false;
			}
			const deficit = s.balances?.annual?.deficit ?? 0;
			if (deficitFilter === 'deficit' && deficit <= 0) return false;
			if (deficitFilter === 'healthy' && deficit > 0) return false;
			if (reportType === 'deficit' && deficit <= 0) return false;
			if (q) {
				const haystack = `${s.name} ${s.email} ${s.department} ${s.role}`.toLowerCase();
				if (!haystack.includes(q)) return false;
			}
			return true;
		});
	});

	function parseIsoYearMonth(dateStr?: string | null): { year: number; monthIndex: number } | null {
		if (!dateStr) return null;
		const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
		if (!match) return null;
		const year = Number(match[1]);
		const monthIndex = Number(match[2]) - 1;
		if (!Number.isFinite(year) || monthIndex < 0 || monthIndex > 11) return null;
		return { year, monthIndex };
	}

	function displayApplicationStatus(app: LeaveApplication): string {
		if (app.status === 'Pending' && app.approvalStage === 'pending_hr') {
			return 'Pending HR';
		}
		return app.status;
	}

	const yearApplications = $derived.by(() => {
		const deptEmails = new Set(
			staffList
				.filter(
					(s) =>
						selectedDepartment === 'all' ||
						s.department.toLowerCase() === selectedDepartment.toLowerCase()
				)
				.map((s) => s.email.toLowerCase())
		);

		return applications.filter((app) => {
			const dateStr = app.startDate || app.dateApplied || app.createdAt;
			const parsed = parseIsoYearMonth(dateStr);
			const appYear = parsed ? parsed.year : selectedYear;
			if (appYear !== selectedYear) return false;

			if (selectedDepartment !== 'all') {
				const matchesDept = app.department?.toLowerCase() === selectedDepartment.toLowerCase();
				const matchesEmail = deptEmails.has(app.email.toLowerCase());
				if (!matchesDept && !matchesEmail) return false;
			}
			return true;
		});
	});

	const filteredApplications = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return yearApplications.filter((app) => {
			if (appStatusFilter === 'Pending HR Approval') {
				if (!(app.status === 'Pending' && app.approvalStage === 'pending_hr')) return false;
			} else if (appStatusFilter !== 'all' && app.status !== appStatusFilter) {
				return false;
			}
			if (q) {
				const statusLabel = displayApplicationStatus(app);
				const haystack = `${app.id} ${app.name} ${app.email} ${app.department} ${app.leaveType} ${app.status} ${statusLabel}`.toLowerCase();
				if (!haystack.includes(q)) return false;
			}
			return true;
		});
	});

	const summaryKpis = $derived.by(() => {
		const approvedApps = yearApplications.filter((a) => a.status === 'Approved');
		const pendingApps = yearApplications.filter((a) => a.status === 'Pending');
		const approvedDays = approvedApps.reduce((sum, a) => sum + (Number(a.duration) || 0), 0);
		const staffInScope =
			selectedDepartment === 'all'
				? staffList
				: staffList.filter((s) => s.department.toLowerCase() === selectedDepartment.toLowerCase());
		const deficitStaff = staffInScope.filter((s) => (s.balances?.annual?.deficit ?? 0) > 0);
		const totalDeficitDays = deficitStaff.reduce(
			(sum, s) => sum + (s.balances?.annual?.deficit ?? 0),
			0
		);

		return {
			activeStaff: staffInScope.length,
			approvedCount: approvedApps.length,
			approvedDays,
			pendingCount: pendingApps.length,
			deficitCount: deficitStaff.length,
			totalDeficitDays
		};
	});

	const departmentBreakdown = $derived.by(() => {
		const map = new Map<
			string,
			{
				department: string;
				staffCount: number;
				approvedDays: number;
				pendingCount: number;
				totalAvailable: number;
				deficitDays: number;
			}
		>();

		const ensure = (dept: string) => {
			const key = dept || 'Unassigned';
			let entry = map.get(key);
			if (!entry) {
				entry = {
					department: key,
					staffCount: 0,
					approvedDays: 0,
					pendingCount: 0,
					totalAvailable: 0,
					deficitDays: 0
				};
				map.set(key, entry);
			}
			return entry;
		};

		for (const s of staffList) {
			if (selectedDepartment !== 'all' && s.department.toLowerCase() !== selectedDepartment.toLowerCase()) {
				continue;
			}
			const row = ensure(s.department);
			row.staffCount += 1;
			row.totalAvailable += s.balances?.totalAvailable ?? 0;
			row.deficitDays += s.balances?.annual?.deficit ?? 0;
		}

		for (const app of yearApplications) {
			const row = ensure(app.department);
			if (app.status === 'Approved') {
				row.approvedDays += Number(app.duration) || 0;
			} else if (app.status === 'Pending') {
				row.pendingCount += 1;
			}
		}

		return Array.from(map.values()).sort((a, b) => b.approvedDays - a.approvedDays);
	});

	const leaveTypeBreakdown = $derived.by(() => {
		const map = new Map<string, { leaveType: string; count: number; days: number }>();
		for (const app of yearApplications) {
			if (app.status !== 'Approved') continue;
			const key = app.leaveType || 'Other';
			const entry = map.get(key) || { leaveType: key, count: 0, days: 0 };
			entry.count += 1;
			entry.days += Number(app.duration) || 0;
			map.set(key, entry);
		}
		const items = Array.from(map.values()).sort((a, b) => b.days - a.days);
		const maxDays = Math.max(1, ...items.map((i) => i.days));
		return items.map((i) => ({ ...i, pct: Math.round((i.days / maxDays) * 100) }));
	});

	const monthlyTrends = $derived.by(() => {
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
		const rows = monthNames.map((label, index) => ({
			monthIndex: index,
			label,
			approvedCount: 0,
			approvedDays: 0,
			pendingCount: 0,
			declinedCount: 0
		}));

		for (const app of yearApplications) {
			const dateStr = app.startDate || app.dateApplied || app.createdAt;
			const parsed = parseIsoYearMonth(dateStr);
			if (!parsed) continue;
			const row = rows[parsed.monthIndex];
			if (!row) continue;
			if (app.status === 'Approved') {
				row.approvedCount += 1;
				row.approvedDays += Number(app.duration) || 0;
			} else if (app.status === 'Pending') {
				row.pendingCount += 1;
			} else if (app.status === 'Declined') {
				row.declinedCount += 1;
			}
		}

		const maxDays = Math.max(1, ...rows.map((r) => r.approvedDays));
		return rows.map((r) => ({ ...r, pct: Math.round((r.approvedDays / maxDays) * 100) }));
	});

	function exportFilteredCsv() {
		const escapeCsv = (val: unknown) => {
			let s = String(val ?? '');
			if (/^[=+\-@\t\r]/.test(s)) {
				s = `'${s}`;
			}
			return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
		};

		let headers: string[] = [];
		let rows: unknown[][] = [];
		let filename = `agrileave-report-${reportType}-${selectedYear}.csv`;

		if (reportType === 'applications') {
			headers = [
				'ID',
				'Staff',
				'Email',
				'Department',
				'Leave Type',
				'Start Date',
				'End Date',
				'Days',
				'Status',
				'Approval Stage',
				'Applied'
			];
			rows = filteredApplications.map((a) => [
				a.id,
				a.name,
				a.email,
				a.department,
				a.leaveType,
				a.startDate,
				a.endDate,
				a.duration,
				a.status,
				a.status === 'Pending' && a.approvalStage === 'pending_hr'
					? 'Pending HR'
					: (a.approvalStage || ''),
				a.dateApplied || a.createdAt
			]);
		} else if (reportType === 'trends') {
			headers = ['Month', 'Approved Requests', 'Approved Days', 'Pending Requests', 'Declined Requests'];
			rows = monthlyTrends.map((m) => [
				m.label,
				m.approvedCount,
				m.approvedDays,
				m.pendingCount,
				m.declinedCount
			]);
		} else {
			headers = [
				'Name',
				'Email',
				'Department',
				'Role',
				'Annual Accrued',
				'Annual Used',
				'Annual Available',
				'Deficit',
				'Brought Forward',
				'TOIL Balance',
				'Sick Available',
				'Total Available'
			];
			rows = filteredStaff.map((s) => [
				s.name,
				s.email,
				s.department,
				s.role,
				s.balances?.annual?.accrued ?? 0,
				s.balances?.annual?.used ?? 0,
				s.balances?.annual?.available ?? 0,
				s.balances?.annual?.deficit ?? 0,
				s.balances?.broughtForward?.available ?? 0,
				s.balances?.compensation?.balance ?? 0,
				s.balances?.sick?.available ?? 0,
				s.balances?.totalAvailable ?? 0
			]);
		}

		const csv = [headers.map(escapeCsv).join(','), ...rows.map((r) => r.map(escapeCsv).join(','))].join('\n');
		const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = filename;
		document.body.appendChild(link);
		link.click();
		link.remove();
		URL.revokeObjectURL(url);
		notifySuccess(`Exported ${rows.length} rows to ${filename}`);
	}
</script>

<div class="space-y-6 animate-fade-in">
	<!-- Reports Header -->
	<section
		aria-labelledby="reports-heading"
		class="relative overflow-hidden glass-panel rounded-2xl p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
	>
		<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>
		<div class="flex items-start gap-3">
			<span class="mt-0.5 text-emerald-700 bg-transparent shrink-0" aria-hidden="true">
				<i class="fa-solid fa-chart-line text-lg"></i>
			</span>
			<div>
				<h1 id="reports-heading" class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-agri-ink text-balance">
					Reports &amp; Analytics
				</h1>
				<p class="text-sm text-slate-600 text-pretty mt-0.5">
					Leave utilization, staff balance &amp; deficit audits, departmental summaries, and CSV exports.
				</p>
			</div>
		</div>

		<div class="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
			<button
				type="button"
				onclick={() => loadReports(true)}
				disabled={refreshing}
				class="min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-ui pressable cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
			>
				<i class="fa-solid fa-rotate-right {refreshing ? 'fa-spin' : ''}" aria-hidden="true"></i>
				<span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
			</button>

			<button
				type="button"
				onclick={exportFilteredCsv}
				class="min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-green-dark hover:bg-brand-green text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-ui pressable cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
			>
				<i class="fa-solid fa-file-arrow-down" aria-hidden="true"></i>
				<span>Export View CSV</span>
			</button>

			<a
				href={api.exportCsvUrl({
					year: selectedYear,
					department: selectedDepartment !== 'all' ? selectedDepartment : undefined
				})}
				download="agrileave-applications-{selectedYear}.csv"
				class="col-span-2 sm:col-span-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-ui pressable focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
			>
				<i class="fa-solid fa-file-csv" aria-hidden="true"></i>
				<span>All Applications CSV</span>
			</a>
		</div>
	</section>

	<!-- Filter Controls -->
	<section aria-label="Report Filters" class="glass-panel rounded-2xl p-4 sm:p-5">
		<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
			<div>
				<label for="report-view-select" class="block text-xs font-semibold text-slate-700 mb-1.5">
					Report View
				</label>
				<select
					id="report-view-select"
					bind:value={reportType}
					class="w-full min-h-[44px] px-3.5 py-2 border border-slate-200/90 rounded-xl text-base sm:text-xs font-medium bg-white text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
				>
					<option value="overview">Overview &amp; Balances</option>
					<option value="utilization">Leave Utilization Breakdown</option>
					<option value="deficit">Deficit &amp; Overdrawn Analysis</option>
					<option value="trends">Monthly Leave Trends</option>
					<option value="applications">All Applications (Audit Log)</option>
				</select>
			</div>

			<div>
				<label for="report-year-select" class="block text-xs font-semibold text-slate-700 mb-1.5">
					Leave Year
				</label>
				<select
					id="report-year-select"
					bind:value={selectedYear}
					class="w-full min-h-[44px] px-3.5 py-2 border border-slate-200/90 rounded-xl text-base sm:text-xs font-medium bg-white text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
				>
					{#each yearOptions as y (y)}
						<option value={y}>{y}</option>
					{/each}
				</select>
			</div>

			<div>
				<label for="report-dept-select" class="block text-xs font-semibold text-slate-700 mb-1.5">
					Department Scope
				</label>
				<select
					id="report-dept-select"
					bind:value={selectedDepartment}
					class="w-full min-h-[44px] px-3.5 py-2 border border-slate-200/90 rounded-xl text-base sm:text-xs font-medium bg-white text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
				>
					<option value="all">All Departments</option>
					{#each departments as dept (dept)}
						<option value={dept}>{dept}</option>
					{/each}
				</select>
			</div>

			<div>
				<label for="report-search-input" class="block text-xs font-semibold text-slate-700 mb-1.5">
					Search
				</label>
				<div class="relative">
					<i
						class="fa-solid fa-magnifying-glass text-slate-600 text-xs absolute left-3 sm:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
						aria-hidden="true"
					></i>
					<input
						id="report-search-input"
						type="search"
						bind:value={searchQuery}
						placeholder="Name, email, department, type…"
						class="w-full min-h-[44px] pl-8 sm:pl-9 pr-3.5 py-2 border border-slate-200/90 rounded-xl text-base sm:text-xs font-medium bg-white text-slate-800 placeholder:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
					/>
				</div>
			</div>
		</div>
	</section>

	<!-- Summary KPIs -->
	<section aria-label="Report Summary Metrics" class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
		<article class="glass-card rounded-2xl p-4 sm:p-5 card-lift stagger-1">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Active Staff</span>
				<span class="bg-transparent text-brand-blue text-sm shrink-0" aria-hidden="true">
					<i class="fa-solid fa-users"></i>
				</span>
			</div>
			<p class="text-2xl sm:text-3xl font-extrabold text-agri-ink mt-2.5 tabular-nums tracking-tight">{summaryKpis.activeStaff}</p>
		</article>

		<article class="glass-card rounded-2xl p-4 sm:p-5 card-lift stagger-2">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600 tabular-nums">
					Approved Days ({selectedYear})
				</span>
				<span class="bg-transparent text-emerald-700 text-sm shrink-0" aria-hidden="true">
					<i class="fa-solid fa-calendar-check"></i>
				</span>
			</div>
			<p class="text-2xl sm:text-3xl font-extrabold text-agri-ink mt-2.5 tabular-nums tracking-tight">
				{formatDays(summaryKpis.approvedDays)} d
			</p>
			<p class="text-xs text-slate-600 mt-1 tabular-nums">{summaryKpis.approvedCount} approved applications</p>
		</article>

		<article class="glass-card rounded-2xl p-4 sm:p-5 card-lift stagger-3">
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Pending Requests</span>
				<span class="bg-transparent text-amber-700 text-sm shrink-0" aria-hidden="true">
					<i class="fa-solid fa-hourglass-half"></i>
				</span>
			</div>
			<p class="text-2xl sm:text-3xl font-extrabold text-agri-ink mt-2.5 tabular-nums tracking-tight">{summaryKpis.pendingCount}</p>
		</article>

		<article
			class="glass-card {summaryKpis.deficitCount > 0 ? 'border-rose-200/90' : ''} rounded-2xl p-4 sm:p-5 card-lift stagger-4"
		>
			<div class="flex items-center justify-between gap-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Staff in Deficit</span>
				<span
					class="bg-transparent {summaryKpis.deficitCount > 0 ? 'text-rose-700' : 'text-slate-700'} text-sm shrink-0"
					aria-hidden="true"
				>
					<i class="fa-solid fa-triangle-exclamation"></i>
				</span>
			</div>
			<p
				class="text-2xl sm:text-3xl font-extrabold {summaryKpis.deficitCount > 0 ? 'text-rose-700' : 'text-slate-900'} mt-2.5 tabular-nums"
			>
				{summaryKpis.deficitCount}
			</p>
			<p class="text-xs text-slate-600 mt-1 tabular-nums">
				{formatDays(summaryKpis.totalDeficitDays)} d total overdrawn
			</p>
		</article>
	</section>

	{#if loading}
		<div role="status" aria-live="polite" class="glass-panel rounded-2xl p-4 sm:p-6 divide-y divide-slate-200/60 animate-pulse">
			<span class="sr-only">Loading report data…</span>
			{#each Array(6) as _, i (i)}
				<div class="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div class="space-y-1.5 flex-1">
						<div class="h-4 w-44 rounded bg-slate-200/80"></div>
						<div class="h-3 w-64 max-w-full rounded bg-slate-100"></div>
					</div>
					<div class="flex items-center gap-3 shrink-0">
						<div class="h-4 w-14 rounded bg-slate-100"></div>
						<div class="h-4 w-14 rounded bg-slate-100"></div>
						<div class="h-4 w-16 rounded bg-slate-200/70"></div>
					</div>
				</div>
			{/each}
		</div>
	{:else if loadError}
		<div role="alert" class="glass-panel rounded-2xl border-rose-200/90 p-10 text-center text-sm text-slate-600 space-y-3">
			<div class="bg-transparent text-rose-700 flex items-center justify-center mx-auto" aria-hidden="true">
				<i class="fa-solid fa-circle-exclamation text-2xl"></i>
			</div>
			<p class="font-semibold text-rose-900">Unable to load report data</p>
			<p class="text-xs text-rose-800">{loadError}</p>
			<button
				type="button"
				onclick={() => loadReports(false)}
				class="min-h-[44px] px-4 py-2 rounded-xl bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
			>
				Retry
			</button>
		</div>
	{:else if reportType === 'trends'}
		<!-- Monthly Leave Trends -->
		<section aria-labelledby="reports-trends-heading" class="glass-panel rounded-2xl p-4 sm:p-6">
			<h2 id="reports-trends-heading" class="text-base font-bold text-slate-900 mb-4 tabular-nums">
				Monthly Leave Trends ({selectedYear})
			</h2>
			<div class="space-y-3">
				{#each monthlyTrends as row (row.monthIndex)}
					<div class="flex flex-col sm:grid sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3 text-xs">
						<div class="flex items-center justify-between gap-2 sm:contents">
							<span class="sm:col-span-2 sm:order-1 font-semibold text-slate-700">{row.label}</span>
							<div class="sm:col-span-3 sm:order-3 text-right tabular-nums text-slate-700 font-medium">
								{formatDays(row.approvedDays)} d
								<span class="text-slate-600">({row.approvedCount} app)</span>
							</div>
						</div>
						<div
							class="w-full sm:col-span-7 sm:order-2 bg-slate-100 rounded-full h-2.5 overflow-hidden"
							role="progressbar"
							aria-label="{row.label} approved leave utilization"
							aria-valuenow={Math.round(row.pct)}
							aria-valuemin={0}
							aria-valuemax={100}
						>
							<div
								class="w-full origin-left bg-gradient-to-r from-brand-green-dark to-brand-green h-full rounded-full transition-transform duration-200 ease-[var(--ease-out-expo)]"
								style="transform: scaleX({Math.min(100, Math.max(0, row.pct)) / 100})"
							></div>
						</div>
					</div>
				{/each}
			</div>
		</section>
	{:else if reportType === 'applications'}
		<!-- Applications Audit Log -->
		<section aria-labelledby="reports-apps-heading" class="glass-panel rounded-2xl p-4 sm:p-6 space-y-4">
			<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div>
					<h2 id="reports-apps-heading" class="text-base font-bold text-slate-900">Applications Audit Log ({selectedYear})</h2>
					<p class="text-xs text-slate-600 tabular-nums">{filteredApplications.length} matching records</p>
				</div>
				<div class="flex items-center gap-2 w-full sm:w-auto">
					<label for="app-status-filter" class="text-xs font-semibold text-slate-600 shrink-0">Status:</label>
					<select
						id="app-status-filter"
						bind:value={appStatusFilter}
						class="w-full sm:w-auto flex-1 min-h-[44px] px-3 py-1.5 border border-slate-200/90 rounded-xl text-base sm:text-xs font-medium bg-white text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
					>
						<option value="all">All Statuses</option>
						<option value="Approved">Approved</option>
						<option value="Pending">Pending</option>
						<option value="Pending HR Approval">Pending HR Approval</option>
						<option value="Declined">Declined</option>
						<option value="Cancelled">Cancelled</option>
					</select>
				</div>
			</div>

			<!-- Mobile Card List -->
			<div class="md:hidden divide-y divide-slate-200/60 -mx-4 sm:-mx-6 border-t border-slate-200/70">
				{#if filteredApplications.length === 0}
					<div class="px-4 py-10 text-center text-xs text-slate-600 space-y-2.5">
						<p>No applications match the selected filters.</p>
						{#if hasActiveFilters}
							<button
								type="button"
								onclick={resetFilters}
								class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
							>
								Reset filters
							</button>
						{/if}
					</div>
				{:else}
					{#each filteredApplications as app (app.id)}
						{@const statusLabel = displayApplicationStatus(app)}
						<article class="px-4 py-3.5 space-y-2 text-xs">
							<div class="flex items-start justify-between gap-2">
								<div class="min-w-0">
									<p class="font-bold text-sm text-slate-900">{app.name}</p>
									<p class="text-[11px] text-slate-600 break-all">{app.email}</p>
								</div>
								<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 {statusBadgeClass(statusLabel)}">
									{statusLabel}
								</span>
							</div>
							<div class="flex flex-wrap items-center justify-between gap-2 text-slate-700">
								<span class="font-medium text-slate-900">{app.leaveType} <span class="text-slate-600 font-normal">• {app.department}</span></span>
								<span class="font-bold text-slate-900 tabular-nums">{formatDays(app.duration)} d</span>
							</div>
							<div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums">
								<span>{formatDate(app.startDate)} – {formatDate(app.endDate)}</span>
								<span>By: <strong class="font-medium text-slate-800">{app.processedBy || '—'}</strong></span>
							</div>
						</article>
					{/each}
				{/if}
			</div>

			<!-- Desktop Table -->
			<div class="hidden md:block overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
							<th scope="col" class="py-3 px-3 font-semibold">Staff</th>
							<th scope="col" class="py-3 px-3 font-semibold">Department</th>
							<th scope="col" class="py-3 px-3 font-semibold">Type</th>
							<th scope="col" class="py-3 px-3 font-semibold">Dates</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">Days</th>
							<th scope="col" class="py-3 px-3 font-semibold">Status</th>
							<th scope="col" class="py-3 px-3 font-semibold">Processed By</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100">
						{#if filteredApplications.length === 0}
							<tr>
								<td colspan="7" class="py-10 text-center text-slate-600">
									<div class="space-y-2.5">
										<p>No applications match the selected filters.</p>
										{#if hasActiveFilters}
											<button
												type="button"
												onclick={resetFilters}
												class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
											>
												Reset filters
											</button>
										{/if}
									</div>
								</td>
							</tr>
						{:else}
							{#each filteredApplications as app (app.id)}
								{@const statusLabel = displayApplicationStatus(app)}
								<tr class="hover:bg-slate-50/80 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]">
									<td class="py-3 px-3">
										<p class="font-semibold text-slate-900">{app.name}</p>
										<p class="text-[11px] text-slate-600">{app.email}</p>
									</td>
									<td class="py-3 px-3 text-slate-700">{app.department}</td>
									<td class="py-3 px-3 font-medium text-slate-800">{app.leaveType}</td>
									<td class="py-3 px-3 text-slate-600 tabular-nums">
										{formatDate(app.startDate)} – {formatDate(app.endDate)}
									</td>
									<td class="py-3 px-3 text-right font-semibold text-slate-900 tabular-nums">
										{formatDays(app.duration)}
									</td>
									<td class="py-3 px-3">
										<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border {statusBadgeClass(statusLabel)}">
											{statusLabel}
										</span>
									</td>
									<td class="py-3 px-3 text-slate-600">{app.processedBy || '—'}</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</section>
	{:else}
		<!-- Overview / Utilization / Deficit -->
		<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
			<!-- Departmental Breakdown -->
			<section aria-labelledby="reports-dept-heading" class="glass-panel rounded-2xl p-4 sm:p-6">
				<h2 id="reports-dept-heading" class="text-base font-bold text-slate-900 mb-4">Departmental Summary ({selectedYear})</h2>

				<!-- Mobile Card List -->
				<div class="md:hidden divide-y divide-slate-200/60 -mx-4 sm:-mx-6 border-t border-slate-200/70">
					{#if departmentBreakdown.length === 0}
						<div class="px-4 py-8 text-center text-xs text-slate-600">No department data available.</div>
					{:else}
						{#each departmentBreakdown as dept (dept.department)}
							<article class="px-4 py-3.5 space-y-2.5 text-xs">
								<div class="flex items-center justify-between gap-2">
									<span class="font-bold text-sm text-slate-900 truncate">{dept.department}</span>
									<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
										{dept.staffCount} staff
									</span>
								</div>
								<dl class="divide-y divide-slate-200/60 border-t border-slate-200/60">
									<div class="py-1.5 flex items-center justify-between gap-2">
										<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Approved</dt>
										<dd class="font-semibold text-emerald-700 tabular-nums">{formatDays(dept.approvedDays)} d</dd>
									</div>
									<div class="py-1.5 flex items-center justify-between gap-2">
										<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Available</dt>
										<dd class="font-semibold text-slate-800 tabular-nums">{formatDays(dept.totalAvailable)} d</dd>
									</div>
									<div class="py-1.5 flex items-center justify-between gap-2">
										<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Deficit</dt>
										<dd class="font-semibold tabular-nums {dept.deficitDays > 0 ? 'text-rose-700' : 'text-slate-600'}">
											{dept.deficitDays > 0 ? `${formatDays(dept.deficitDays)} d` : '—'}
										</dd>
									</div>
								</dl>
							</article>
						{/each}
					{/if}
				</div>

				<!-- Desktop Table -->
				<div class="hidden md:block overflow-x-auto">
					<table class="w-full text-left border-collapse text-xs">
						<thead>
							<tr class="border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
								<th scope="col" class="py-2.5 px-2 font-semibold">Department</th>
								<th scope="col" class="py-2.5 px-2 font-semibold text-right">Staff</th>
								<th scope="col" class="py-2.5 px-2 font-semibold text-right">Approved</th>
								<th scope="col" class="py-2.5 px-2 font-semibold text-right">Available</th>
								<th scope="col" class="py-2.5 px-2 font-semibold text-right">Deficit</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-100">
							{#if departmentBreakdown.length === 0}
								<tr>
									<td colspan="5" class="py-8 text-center text-slate-600">No department data available.</td>
								</tr>
							{:else}
								{#each departmentBreakdown as dept (dept.department)}
									<tr class="hover:bg-slate-50/80 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]">
										<td class="py-2.5 px-2 font-semibold text-slate-900">{dept.department}</td>
										<td class="py-2.5 px-2 text-right tabular-nums text-slate-700">{dept.staffCount}</td>
										<td class="py-2.5 px-2 text-right tabular-nums text-emerald-700 font-semibold">
											{formatDays(dept.approvedDays)} d
										</td>
										<td class="py-2.5 px-2 text-right tabular-nums text-slate-700">
											{formatDays(dept.totalAvailable)} d
										</td>
										<td
											class="py-2.5 px-2 text-right tabular-nums font-semibold {dept.deficitDays > 0
												? 'text-rose-700'
												: 'text-slate-600'}"
										>
											{dept.deficitDays > 0 ? `${formatDays(dept.deficitDays)} d` : '—'}
										</td>
									</tr>
								{/each}
							{/if}
						</tbody>
					</table>
				</div>
			</section>

			<!-- Leave Utilization by Type -->
			<section aria-labelledby="reports-util-heading" class="glass-panel rounded-2xl p-4 sm:p-6">
				<h2 id="reports-util-heading" class="text-base font-bold text-slate-900 mb-4 tabular-nums">
					Leave Utilization by Type ({selectedYear})
				</h2>
				{#if leaveTypeBreakdown.length === 0}
					<p class="text-xs text-slate-600 py-8 text-center">
						No approved leave applications recorded for {selectedYear}.
					</p>
				{:else}
					<div class="space-y-3.5">
						{#each leaveTypeBreakdown as item (item.leaveType)}
							<div class="space-y-1">
								<div class="flex items-center justify-between text-xs">
									<span class="font-semibold text-slate-800">{item.leaveType}</span>
									<span class="tabular-nums text-slate-600 font-medium">
										{formatDays(item.days)} d ({item.count} {item.count === 1 ? 'request' : 'requests'})
									</span>
								</div>
								<div
									class="w-full bg-slate-100 rounded-full h-2 overflow-hidden"
									role="progressbar"
									aria-label="{item.leaveType} leave utilization"
									aria-valuenow={Math.round(item.pct)}
									aria-valuemin={0}
									aria-valuemax={100}
								>
									<div
										class="w-full origin-left bg-gradient-to-r from-brand-blue to-[#3d9cd6] h-full rounded-full transition-transform duration-200 ease-[var(--ease-out-expo)]"
										style="transform: scaleX({Math.min(100, Math.max(0, item.pct)) / 100})"
									></div>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</section>
		</div>

		<!-- Staff Balances & Deficit Table -->
		<section aria-labelledby="reports-staff-heading" class="glass-panel rounded-2xl p-4 sm:p-6 space-y-4">
			<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div>
					<h2 id="reports-staff-heading" class="text-base font-bold text-slate-900">
						{reportType === 'deficit' ? 'Staff in Deficit (Overdrawn Leave)' : 'Staff Leave Balances & Deficit Report'}
					</h2>
					<p class="text-xs text-slate-600 tabular-nums">{filteredStaff.length} staff members shown</p>
				</div>

				{#if reportType !== 'deficit'}
					<div class="flex items-center gap-2 w-full sm:w-auto">
						<label for="staff-balance-filter" class="text-xs font-semibold text-slate-600 shrink-0">Balance Filter:</label>
						<select
							id="staff-balance-filter"
							bind:value={deficitFilter}
							class="w-full sm:w-auto flex-1 min-h-[44px] px-3 py-1.5 border border-slate-200/90 rounded-xl text-base sm:text-xs font-medium bg-white text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue focus-visible:border-brand-green-dark transition-[border-color,box-shadow] duration-150"
						>
							<option value="all">All Staff</option>
							<option value="deficit">In Deficit Only</option>
							<option value="healthy">Healthy Balance Only</option>
						</select>
					</div>
				{/if}
			</div>

			<!-- Mobile Card List -->
			<div class="md:hidden divide-y divide-slate-200/60 -mx-4 sm:-mx-6 border-t border-slate-200/70">
				{#if filteredStaff.length === 0}
					<div class="px-4 py-10 text-center text-xs text-slate-600 space-y-2.5">
						<p>No staff records match the current filters.</p>
						{#if hasActiveFilters}
							<button
								type="button"
								onclick={resetFilters}
								class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
							>
								Reset filters
							</button>
						{/if}
					</div>
				{:else}
					{#each filteredStaff as staff (staff.email)}
						{@const deficit = staff.balances?.annual?.deficit ?? 0}
						<article class="px-4 py-3.5 space-y-2.5 text-xs">
							<div class="flex items-start justify-between gap-2">
								<div class="min-w-0">
									<p class="font-bold text-sm text-slate-900">{staff.name}</p>
									<p class="text-[11px] text-slate-600 break-all">{staff.email}</p>
									<p class="text-[11px] text-slate-600 mt-0.5">{staff.department}</p>
								</div>
								<div class="text-right shrink-0">
									<span class="inline-block px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-xs font-bold text-emerald-900 tabular-nums">
										{formatDays(staff.balances?.totalAvailable ?? 0)} d
									</span>
									<span class="block text-[10px] text-slate-600 mt-0.5">Total Avail.</span>
								</div>
							</div>
							<dl class="divide-y divide-slate-200/60 border-t border-slate-200/60">
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Accrued</dt>
									<dd class="font-semibold text-slate-800 tabular-nums">{formatDays(staff.balances?.annual?.accrued ?? 0)}</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Used</dt>
									<dd class="font-semibold text-slate-800 tabular-nums">{formatSparseDays(staff.balances?.annual?.used)}</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Annual Avail.</dt>
									<dd class="font-semibold text-emerald-700 tabular-nums">{formatDays(staff.balances?.annual?.available ?? 0)}</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Deficit</dt>
									<dd class="font-semibold tabular-nums {deficit > 0 ? 'text-rose-700' : 'text-slate-600'}">
										{deficit > 0 ? `-${formatDays(deficit)}` : '—'}
									</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">B/Fwd</dt>
									<dd class="font-semibold text-slate-800 tabular-nums">{formatSparseDays(staff.balances?.broughtForward?.available)}</dd>
								</div>
								<div class="py-1.5 flex items-center justify-between gap-2">
									<dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-600">TOIL / Sick Avail.</dt>
									<dd class="font-semibold text-slate-800 tabular-nums">
										{formatSparseDays(staff.balances?.compensation?.balance)} / {formatSparseDays(staff.balances?.sick?.available)}
									</dd>
								</div>
							</dl>
						</article>
					{/each}
				{/if}
			</div>

			<!-- Desktop Table -->
			<div class="hidden md:block overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
							<th scope="col" class="py-3 px-3 font-semibold">Staff</th>
							<th scope="col" class="py-3 px-3 font-semibold">Department</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">Accrued</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">Used</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">Annual Avail.</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">Deficit</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">B/Fwd</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">TOIL</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">Sick Avail.</th>
							<th scope="col" class="py-3 px-3 font-semibold text-right">Total Avail.</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100">
						{#if filteredStaff.length === 0}
							<tr>
								<td colspan="10" class="py-10 text-center text-slate-600">
									<div class="space-y-2.5">
										<p>No staff records match the current filters.</p>
										{#if hasActiveFilters}
											<button
												type="button"
												onclick={resetFilters}
												class="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 text-slate-800 text-xs font-semibold cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
											>
												Reset filters
											</button>
										{/if}
									</div>
								</td>
							</tr>
						{:else}
							{#each filteredStaff as staff (staff.email)}
								{@const deficit = staff.balances?.annual?.deficit ?? 0}
								<tr class="hover:bg-slate-50/80 transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]">
									<td class="py-3 px-3">
										<p class="font-semibold text-slate-900">{staff.name}</p>
										<p class="text-[11px] text-slate-600">{staff.email}</p>
									</td>
									<td class="py-3 px-3 text-slate-700">{staff.department}</td>
									<td class="py-3 px-3 text-right tabular-nums text-slate-700">
										{formatDays(staff.balances?.annual?.accrued ?? 0)}
									</td>
									<td class="py-3 px-3 text-right tabular-nums text-slate-700">
										{formatSparseDays(staff.balances?.annual?.used)}
									</td>
									<td class="py-3 px-3 text-right tabular-nums font-semibold text-emerald-700">
										{formatDays(staff.balances?.annual?.available ?? 0)}
									</td>
									<td
										class="py-3 px-3 text-right tabular-nums font-semibold {deficit > 0
											? 'text-rose-700'
											: 'text-slate-600'}"
									>
										{deficit > 0 ? `-${formatDays(deficit)}` : '—'}
									</td>
									<td class="py-3 px-3 text-right tabular-nums text-slate-700">
										{formatSparseDays(staff.balances?.broughtForward?.available)}
									</td>
									<td class="py-3 px-3 text-right tabular-nums text-slate-700">
										{formatSparseDays(staff.balances?.compensation?.balance)}
									</td>
									<td class="py-3 px-3 text-right tabular-nums text-slate-700">
										{formatSparseDays(staff.balances?.sick?.available)}
									</td>
									<td class="py-3 px-3 text-right tabular-nums font-bold text-slate-900">
										{formatDays(staff.balances?.totalAvailable ?? 0)} d
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</section>
	{/if}
</div>
