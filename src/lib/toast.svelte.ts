export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
	id: number;
	kind: ToastKind;
	message: string;
}

let nextId = 1;
export const toastState = $state<{ items: ToastItem[] }>({
	items: []
});

export function pushToast(message: string, kind: ToastKind = 'info', durationMs = 4500): void {
	const id = nextId++;
	toastState.items = [...toastState.items, { id, kind, message }];
	if (durationMs > 0 && typeof window !== 'undefined') {
		setTimeout(() => dismissToast(id), durationMs);
	}
}

export function dismissToast(id: number): void {
	toastState.items = toastState.items.filter((t) => t.id !== id);
}

export const notifySuccess = (msg: string) => pushToast(msg, 'success');
export const notifyError = (msg: string) => pushToast(msg, 'error', 6500);
export const notifyWarning = (msg: string) => pushToast(msg, 'warning', 5500);
export const notifyInfo = (msg: string) => pushToast(msg, 'info');
