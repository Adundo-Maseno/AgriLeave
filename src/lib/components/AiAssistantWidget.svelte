<script lang="ts">
	import { api, ApiError } from '$lib/api';
	import { appState } from '$lib/nav.svelte';

	interface ChatMessage {
		role: 'user' | 'model';
		text: string;
	}

	let isOpen = $state(false);
	let input = $state('');
	let sending = $state(false);
	let triggerBtn = $state<HTMLButtonElement | null>(null);
	let inputEl = $state<HTMLInputElement | null>(null);
	let messages = $state<ChatMessage[]>([
		{
			role: 'model',
			text: 'Hello! I am the AgriLeave Policy Concierge. Ask me about your live leave balances, Kenya gazetted holidays, carryover rules, or how to plan your leave.'
		}
	]);

	function openAssistant() {
		isOpen = true;
		queueMicrotask(() => inputEl?.focus());
	}

	function closeAssistant() {
		isOpen = false;
		queueMicrotask(() => triggerBtn?.focus());
	}

	const quickPrompts = [
		'How many annual leave days do I have?',
		'When do brought-forward days expire?',
		'What are the upcoming gazetted holidays?'
	];

	async function sendMessage(textOverride?: string) {
		const q = (textOverride ?? input).trim();
		if (!q || sending) return;

		const history = messages.slice(-8);
		messages = [...messages, { role: 'user', text: q }];
		if (!textOverride) input = '';
		sending = true;

		try {
			const res = await api.askAi(q, history);
			messages = [...messages, { role: 'model', text: res.reply }];
		} catch (err) {
			const msg = err instanceof ApiError ? err.message : 'Unable to reach AI assistant right now.';
			messages = [...messages, { role: 'model', text: `Sorry: ${msg}` }];
		} finally {
			sending = false;
		}
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && isOpen) {
			closeAssistant();
		}
	}}
/>

<!-- Floating Trigger Button & Corporate Assistant Panel -->
{#if appState.bootstrap?.dashboard?.config?.feature_ai_assistant !== 'false'}
	{#if !isOpen}
		<div class="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-5 right-4 lg:right-5 z-40">
			<button
				bind:this={triggerBtn}
				type="button"
				onclick={openAssistant}
				class="min-h-[44px] h-12 w-12 sm:w-auto px-0 sm:px-4 rounded-full bg-[#0b1f1c]/95 backdrop-blur-md hover:bg-[#092638] text-white border border-[#4ca850]/40 ring-1 ring-[#4ca850]/40 shadow-xl shadow-[#0b1f1c]/30 flex items-center justify-center gap-2.5 font-semibold text-sm transition-[background-color,transform,box-shadow] duration-150 ease-out active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b6b2f] cursor-pointer"
				aria-label="Open AgriLeave Policy Concierge"
			>
				<span class="bg-transparent text-[#5fc064] flex items-center justify-center text-sm" aria-hidden="true">
					<i class="fa-solid fa-seedling"></i>
				</span>
				<span class="hidden sm:inline">Leave Concierge</span>
			</button>
		</div>
	{:else}
		<div
			role="dialog"
			aria-label="AgriLeave Policy Concierge"
			class="fixed inset-0 sm:inset-auto sm:bottom-5 sm:right-5 z-50 w-full sm:w-[396px] h-dvh sm:h-[510px] sm:max-h-[calc(100dvh-2.5rem)] rounded-none sm:rounded-2xl pt-[env(safe-area-inset-top)] sm:pt-0 glass-modal flex flex-col overflow-hidden animate-chat-pop"
		>
			<!-- Dual-Tone Corporate Accent Line -->
			<div class="h-0.5 w-full brand-accent-bar shrink-0" aria-hidden="true"></div>

			<!-- Corporate Dark Header -->
			<header class="px-4 py-3 brand-header-dark text-white flex items-center justify-between border-b border-[#4ca850]/20">
				<div class="flex items-center gap-2.5">
					<span class="bg-transparent text-[#5fc064] flex items-center justify-center text-sm shrink-0" aria-hidden="true">
						<i class="fa-solid fa-seedling"></i>
					</span>
					<div>
						<h3 class="text-sm font-bold leading-tight text-balance">AgriLeave Policy Concierge</h3>
						<p class="text-[11px] text-[#89d18e] mt-0.5">Grounded in your live balances</p>
					</div>
				</div>
				<button
					type="button"
					onclick={closeAssistant}
					class="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5fc064]"
					aria-label="Close Policy Concierge"
				>
					<i class="fa-solid fa-xmark" aria-hidden="true"></i>
				</button>
			</header>

			<!-- Messages -->
			<div
				aria-live="polite"
				class="flex-1 overflow-y-auto p-4 space-y-3 bg-[#f3f7f6]/65"
			>
				{#each messages as msg, i (i)}
					<div class="flex {msg.role === 'user' ? 'justify-end' : 'justify-start'} twk-message-enter">
						<div
							class="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-pretty {msg.role === 'user'
								? 'bg-[#2b6b2f] text-white rounded-br-sm shadow-2xs'
								: 'bg-white border border-slate-200/80 text-[#0b1f1c] rounded-bl-sm shadow-2xs'}"
						>
							{msg.text}
						</div>
					</div>
				{/each}
				{#if sending}
					<div role="status" aria-live="polite" class="flex justify-start twk-message-enter">
						<div class="bg-white border border-slate-200/80 rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-xs text-slate-600 shadow-2xs flex items-center gap-2.5">
							<span class="inline-flex items-end gap-0.5 h-4" aria-hidden="true">
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
							</span>
							<span>Thinking…</span>
						</div>
					</div>
				{/if}
			</div>

			<!-- Quick Prompts -->
			{#if messages.length <= 2}
				<div class="px-3.5 py-2.5 bg-white/70 border-t border-slate-200/70 flex flex-nowrap overflow-x-auto no-scrollbar sm:flex-wrap gap-1.5">
					{#each quickPrompts as prompt}
						<button
							type="button"
							onclick={() => sendMessage(prompt)}
							class="shrink-0 whitespace-nowrap min-h-[44px] text-[11px] font-medium px-3 py-1.5 rounded-full bg-brand-green-50/90 hover:bg-brand-green-100 text-brand-green-900 border border-brand-green-200/80 transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b6b2f] cursor-pointer"
						>
							{prompt}
						</button>
					{/each}
				</div>
			{/if}

			<!-- Input Bar -->
			<form
				onsubmit={(e) => {
					e.preventDefault();
					sendMessage();
				}}
				class="p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3 bg-white/80 border-t border-slate-200/80 flex items-center gap-2"
			>
				<label for="ai-chat-input" class="sr-only">Ask about leave policy or balances</label>
				<input
					bind:this={inputEl}
					id="ai-chat-input"
					type="text"
					bind:value={input}
					placeholder="Ask about leave policy or balances..."
					class="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200/90 text-base sm:text-xs text-[#0b1f1c] placeholder:text-slate-500 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4ca850]/35 focus:border-[#2b6b2f] transition-[border-color,box-shadow] duration-150 ease-out"
				/>
				<button
					type="submit"
					disabled={sending || !input.trim()}
					class="min-w-[44px] min-h-[44px] rounded-xl bg-[#2b6b2f] hover:bg-[#215325] disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center shrink-0 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b6b2f]"
					aria-label="Send message"
				>
					<i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
				</button>
			</form>
		</div>
	{/if}
{/if}
