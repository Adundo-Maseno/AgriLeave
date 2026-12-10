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
}>({
	activeView: 'dashboard',
	bootstrap: null,
	loading: true,
	sidebarOpen: false,
	applyPrefill: null
});

export function setActiveView(view: ViewId): void {
	appState.activeView = view;
	appState.sidebarOpen = false;
}

export function navigateToApplyLeave(prefill?: ApplyLeavePrefill | null): void {
	appState.applyPrefill = prefill ?? null;
	setActiveView('apply');
}
