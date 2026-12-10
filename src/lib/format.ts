export function formatDate(value: string | null | undefined): string {
	if (!value) return '—';
	const str = String(value).slice(0, 10);
	const [y, m, d] = str.split('-');
	if (!y || !m || !d) return str;
	const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	const monthName = months[Number(m) - 1] ?? m;
	return `${Number(d)} ${monthName} ${y}`;
}

export function formatDays(value: number | string | null | undefined, decimals = 2): string {
	const num = Number(value ?? 0);
	if (Number.isNaN(num)) return '0';
	return Number(num.toFixed(decimals)).toString();
}

export function getInitials(name: string | null | undefined): string {
	if (!name) return 'U';
	const parts = name.trim().split(/\s+/);
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function statusBadgeClass(status: string | null | undefined): string {
	const s = (status || '').toLowerCase();
	if (s === 'approved' || s === 'accepted') {
		return 'bg-emerald-50 text-emerald-700 border-emerald-200';
	}
	if (s === 'pending' || s === 'pending hr' || s === 'pending supervisor') {
		return 'bg-amber-50 text-amber-700 border-amber-200';
	}
	if (s === 'declined' || s === 'rejected') {
		return 'bg-rose-50 text-rose-700 border-rose-200';
	}
	if (s === 'cancelled') {
		return 'bg-slate-100 text-slate-600 border-slate-200';
	}
	return 'bg-sky-50 text-sky-700 border-sky-200';
}

export const LEAVE_TYPES = [
	'Annual Leave',
	'Sick Leave',
	'Compensation Leave',
	'Maternity Leave',
	'Paternity Leave',
	'Study Leave',
	'Compassionate Leave',
	'Unpaid Leave'
] as const;

export const DEPARTMENTS = [
	'Administration',
	'Finance',
	'HR',
	'Operations',
	'Agronomy',
	'Tech Team',
	'Sales & Marketing',
	'Research'
] as const;
