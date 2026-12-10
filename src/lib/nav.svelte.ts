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

export const appState = $state<{
	activeView: ViewId;
	bootstrap: BootstrapPayload | null;
	loading: boolean;
	sidebarOpen: boolean;
}>({
	activeView: 'dashboard',
	bootstrap: null,
	loading: true,
	sidebarOpen: false
});

export function setActiveView(view: ViewId): void {
	appState.activeView = view;
	appState.sidebarOpen = false;
}
