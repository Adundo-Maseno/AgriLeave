<script lang="ts">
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

	$effect(() => {
		if (open && dialogEl) {
			dialogEl.focus();
		}
	});

	function handleWindowKeydown(e: KeyboardEvent) {
		if (!open || busy) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			onCancel();
		}
	}

	function handleBackdropClick(e: MouseEvent) {
		if (e.target === e.currentTarget && !busy) {
			onCancel();
		}
	}

	const toneConfig = $derived.by(() => {
		if (tone === 'danger') {
			return {
				headerShade: 'shade-card-rose',
				icon: 'fa-triangle-exclamation',
				iconClass: 'text-rose-700',
				confirmBtn:
					'bg-rose-700 hover:bg-rose-800 focus-visible:outline-rose-700 text-white'
			};
		}
		if (tone === 'blue') {
			return {
				headerShade: 'shade-card-blue',
				icon: 'fa-circle-info',
				iconClass: 'text-[#1073af]',
				confirmBtn:
					'bg-[#1073af] hover:bg-[#0d5f92] focus-visible:outline-[#1073af] text-white'
			};
		}
		return {
			headerShade: 'shade-card-emerald',
			icon: 'fa-circle-check',
			iconClass: 'text-[#2b6b2f]',
			confirmBtn:
				'bg-[#2b6b2f] hover:bg-[#215325] focus-visible:outline-[#2b6b2f] text-white'
		};
	});
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if open}
	<div
		bind:this={dialogEl}
		role="dialog"
		aria-modal="true"
		aria-labelledby="confirm-dialog-title"
		aria-describedby="confirm-dialog-message"
		tabindex="-1"
		onclick={handleBackdropClick}
		onkeydown={(e) => {
			if (e.key === 'Escape' && !busy) {
				e.preventDefault();
				onCancel();
			}
		}}
		class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4 animate-fade-in focus:outline-none"
	>
		<div
			class="relative overflow-hidden glass-modal rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] sm:max-h-[90vh] pb-[env(safe-area-inset-bottom)] overflow-y-auto animate-modal-pop"
		>
			<div class="brand-accent-bar absolute inset-x-0 top-0 h-[2px]" aria-hidden="true"></div>

			<div
				class="{toneConfig.headerShade} px-4 sm:px-6 pt-5 pb-4 border-b border-slate-200/70 flex items-start justify-between gap-3"
			>
				<div class="flex items-start gap-3 min-w-0">
					<span class="mt-0.5 bg-transparent shrink-0 {toneConfig.iconClass}" aria-hidden="true">
						<i class="fa-solid {toneConfig.icon} text-lg"></i>
					</span>
					<h3
						id="confirm-dialog-title"
						class="font-display text-base sm:text-lg font-bold text-[#0b1f1c] text-balance leading-snug"
					>
						{title}
					</h3>
				</div>
				<button
					type="button"
					disabled={busy}
					onclick={onCancel}
					aria-label="Close confirmation dialog"
					class="min-w-[44px] min-h-[44px] -mr-2 -mt-2 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100/80 disabled:opacity-40 cursor-pointer transition-[background-color,color,opacity] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700 shrink-0"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</div>

			<div class="px-4 sm:px-6 py-4 sm:py-5">
				<p id="confirm-dialog-message" class="text-sm text-slate-700 leading-relaxed text-pretty">
					{message}
				</p>
			</div>

			<div
				class="px-4 sm:px-6 py-4 border-t border-slate-200/70 bg-white/60 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5"
			>
				<button
					type="button"
					disabled={busy}
					onclick={onCancel}
					class="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-slate-200/90 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold cursor-pointer transition-[background-color,opacity] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
				>
					{cancelLabel}
				</button>
				<button
					type="button"
					disabled={busy}
					onclick={onConfirm}
					class="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl disabled:opacity-50 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 {toneConfig.confirmBtn}"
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
