<script lang="ts">
	import { focusTrap } from '$lib/actions/focusTrap';

	let {
		open = false,
		title,
		message,
		confirmLabel = 'Confirm',
		cancelLabel = 'Cancel',
		tone = 'brand',
		busy = false,
		onConfirm,
		onCancel
	}: {
		open: boolean;
		title: string;
		message: string;
		confirmLabel?: string;
		cancelLabel?: string;
		tone?: 'brand' | 'danger' | 'blue';
		busy?: boolean;
		onConfirm: () => void;
		onCancel: () => void;
	} = $props();

	let dialogEl = $state<HTMLDivElement | null>(null);

	function handleBackdropClick(e: MouseEvent) {
		if (e.target === e.currentTarget && !busy) {
			onCancel();
		}
	}

	const toneConfig = $derived.by(() => {
		if (tone === 'danger') {
			return {
				icon: 'fa-triangle-exclamation',
				iconClass: 'text-status-rejected-text',
				confirmBtn:
					'bg-status-rejected-text hover:opacity-90 focus-visible:outline-brand-blue text-white'
			};
		}
		if (tone === 'blue') {
			return {
				icon: 'fa-circle-info',
				iconClass: 'text-brand-blue',
				confirmBtn:
					'bg-brand-blue hover:bg-brand-blue-dark focus-visible:outline-brand-blue text-white'
			};
		}
		return {
			icon: 'fa-circle-check',
			iconClass: 'text-brand-green-dark',
			confirmBtn:
				'bg-brand-green-dark hover:bg-brand-green focus-visible:outline-brand-blue text-white'
		};
	});
</script>

{#if open}
	<div
		bind:this={dialogEl}
		use:focusTrap
		role="dialog"
		aria-modal="true"
		aria-labelledby="confirm-dialog-title"
		aria-describedby="confirm-dialog-message"
		tabindex="-1"
		onclick={handleBackdropClick}
		onkeydown={(e) => {
			if (e.key === 'Escape' && !busy) {
				e.preventDefault();
				e.stopPropagation();
				onCancel();
			}
		}}
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-agri-ink/40 backdrop-blur-xs p-0 sm:p-4 animate-fade-in focus:outline-none"
	>
		<div
			class="relative overflow-hidden bg-agri-surface border border-agri-border shadow-xl text-agri-ink rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] sm:max-h-[90vh] pb-[env(safe-area-inset-bottom)] overflow-y-auto animate-modal-pop"
		>
			<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>

			<div
				class="bg-agri-surface border-b border-agri-border px-4 sm:px-6 pt-5 pb-4 flex items-start justify-between gap-3"
			>
				<div class="flex items-start gap-3 min-w-0">
					<span class="mt-0.5 bg-transparent shrink-0 {toneConfig.iconClass}" aria-hidden="true">
						<i class="fa-solid {toneConfig.icon} text-lg"></i>
					</span>
					<h2
						id="confirm-dialog-title"
						class="font-display text-base sm:text-lg font-bold text-agri-ink text-balance leading-snug"
					>
						{title}
					</h2>
				</div>
				<button
					type="button"
					disabled={busy}
					onclick={onCancel}
					aria-label="Close confirmation dialog"
					class="min-w-[44px] min-h-[44px] -mr-2 -mt-2 rounded-xl flex items-center justify-center text-agri-muted hover:text-agri-ink hover:bg-agri-bg disabled:opacity-40 cursor-pointer transition-[background-color,color,opacity] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue shrink-0"
				>
					<i class="fa-solid fa-xmark text-current" aria-hidden="true"></i>
				</button>
			</div>

			<div class="px-4 sm:px-6 py-4 sm:py-5">
				<p id="confirm-dialog-message" class="text-sm text-agri-muted leading-relaxed text-pretty">
					{message}
				</p>
			</div>

			<div
				class="px-4 sm:px-6 py-4 border-t border-agri-border bg-agri-bg/60 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5"
			>
				<button
					type="button"
					disabled={busy}
					onclick={onCancel}
					class="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-lg border border-agri-border bg-agri-surface text-agri-ink hover:bg-brand-blue-soft hover:text-brand-blue disabled:opacity-50 text-xs font-semibold cursor-pointer transition-[background-color,color,border-color,opacity] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
				>
					{cancelLabel}
				</button>
				<button
					type="button"
					disabled={busy}
					onclick={onConfirm}
					class="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-lg disabled:opacity-50 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-[var(--ease-out-expo)] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 {toneConfig.confirmBtn}"
				>
					{#if busy}
						<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>
					{/if}
					<span>{busy ? 'Processing…' : confirmLabel}</span>
				</button>
			</div>
		</div>
	</div>
{/if}
