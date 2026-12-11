import type { BootstrapPayload } from './api';

export type ViewId =
	| 'dashboard'
	| 'apply'
	| 'my-applications'
	| 'team'
	| 'handover'
	| 'hr'
	| 'staff'
	| 'reports'
	| 'admin';

export const VALID_VIEWS: readonly ViewId[] = [
	'dashboard',
	'apply',
	'my-applications',
	'team',
	'handover',
	'hr',
	'staff',
	'reports',
	'admin'
];

export interface ApplyLeavePrefill {
	startDate: string;
	endDate: string;
	reason: string;
	leaveType?: string;
}

export const appState = $state<{
	activeView: ViewId;
	bootstrap: BootstrapPayload | null;
	loading: boolean;
	sidebarOpen: boolean;
	applyPrefill: ApplyLeavePrefill | null;
	selectedApplicationId: string | null;
}>({
	activeView: 'dashboard',
	bootstrap: null,
	loading: true,
	sidebarOpen: false,
	applyPrefill: null,
	selectedApplicationId: null
});

export function getInitialViewFromUrl(): ViewId | null {
	if (typeof window === 'undefined') return null;
	const param = new URLSearchParams(window.location.search).get('view');
	if (param && (VALID_VIEWS as readonly string[]).includes(param)) {
		return param as ViewId;
	}
	return null;
}

export function setActiveView(
	view: ViewId,
	options?: { syncUrl?: boolean; replace?: boolean }
): void {
	appState.activeView = view;
	appState.sidebarOpen = false;
	if (options?.syncUrl === false || typeof window === 'undefined') return;
	if (window.location.pathname.startsWith('/login')) return;
	try {
		const url = new URL(window.location.href);
		if (url.searchParams.get('view') !== view) {
			url.searchParams.set('view', view);
			if (options?.replace) {
				window.history.replaceState(window.history.state, '', url.toString());
			} else {
				window.history.pushState(window.history.state, '', url.toString());
			}
		}
	} catch {
		// ignore history API errors
	}
}

export function navigateToApplyLeave(prefill?: ApplyLeavePrefill | null): void {
	appState.applyPrefill = prefill ?? null;
	setActiveView('apply');
}

export function navigateToApplication(appId: string): void {
	appState.selectedApplicationId = appId;
	setActiveView('my-applications');
}
