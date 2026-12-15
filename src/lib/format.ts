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
		return 'bg-status-approved-bg text-status-approved-text border-brand-green/25';
	}
	if (s === 'pending hr') {
		return 'bg-brand-blue-soft text-brand-blue border-brand-blue/25';
	}
	if (s === 'pending' || s === 'pending supervisor') {
		return 'bg-status-pending-bg text-status-pending-text border-status-pending-text/25';
	}
	if (s === 'declined' || s === 'rejected') {
		return 'bg-status-rejected-bg text-status-rejected-text border-status-rejected-text/25';
	}
	if (s === 'cancelled') {
		return 'bg-agri-bg text-agri-muted border-agri-border';
	}
	return 'bg-brand-blue-soft text-brand-blue border-brand-blue/25';
}

export function statusIconClass(status: string | null | undefined): string {
	const s = (status || '').toLowerCase();
	if (s === 'approved' || s === 'accepted') return 'fa-check';
	if (s === 'pending' || s === 'pending supervisor' || s === 'pending hr') return 'fa-clock';
	if (s === 'declined' || s === 'rejected') return 'fa-xmark';
	if (s === 'cancelled') return 'fa-ban';
	return 'fa-circle-info';
}

export function durationChipClass(status: string | null | undefined): string {
	const s = (status || '').toLowerCase();
	if (s === 'approved' || s === 'accepted') {
		return 'bg-status-approved-bg text-status-approved-text border-brand-green/25';
	}
	if (s === 'pending' || s === 'pending supervisor' || s === 'pending hr') {
		return 'bg-status-pending-bg text-status-pending-text border-status-pending-text/25';
	}
	if (s === 'declined' || s === 'rejected') {
		return 'bg-status-rejected-bg text-status-rejected-text border-status-rejected-text/25';
	}
	return 'bg-agri-bg text-agri-muted border-agri-border';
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
