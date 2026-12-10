<script lang="ts">
	import { api, ApiError } from '$lib/api';

	interface ChatMessage {
		role: 'user' | 'model';
		text: string;
	}

	let isOpen = $state(false);
	let input = $state('');
	let sending = $state(false);
	let messages = $state<ChatMessage[]>([
		{
			role: 'model',
			text: 'Hello! I am the AgriLeave AI Assistant. Ask me about your leave balances, Kenya gazetted holidays, carryover rules, or how to apply for leave.'
		}
	]);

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

<!-- Floating Trigger Button & Corporate Assistant Panel -->
<div class="fixed bottom-5 right-5 z-40">
	{#if !isOpen}
		<button
			type="button"
			onclick={() => (isOpen = true)}
			class="h-12 px-4 rounded-full bg-[#0d1914] hover:bg-[#13261e] text-white border border-emerald-500/30 shadow-xl shadow-slate-950/25 flex items-center gap-2.5 font-semibold text-sm transition-[background-color,transform,box-shadow] duration-150 ease-out active:scale-[0.96] cursor-pointer"
			aria-label="Open AgriLeave AI Assistant"
		>
			<span class="w-6 h-6 rounded-full bg-emerald-600/90 flex items-center justify-center text-[11px] text-emerald-50">
				<i class="fa-solid fa-wand-magic-sparkles"></i>
			</span>
			<span class="hidden sm:inline">Leave AI</span>
		</button>
	{:else}
		<div class="w-[340px] sm:w-[396px] h-[510px] bg-white rounded-2xl shadow-2xl border border-slate-200/80 flex flex-col overflow-hidden animate-slide-up">
			<!-- Botanical-Slate Header -->
			<div class="px-4 py-3.5 bg-[#0d1914] text-white flex items-center justify-between border-b border-emerald-950/60">
				<div class="flex items-center gap-3">
					<div class="w-9 h-9 rounded-xl bg-emerald-600/90 border border-emerald-400/30 flex items-center justify-center shrink-0">
						<i class="fa-solid fa-wand-magic-sparkles text-xs text-emerald-50"></i>
					</div>
					<div>
						<h3 class="text-sm font-bold leading-tight text-balance">AgriLeave AI Assistant</h3>
						<p class="text-[11px] text-emerald-300/90 mt-0.5">Grounded in your live balances</p>
					</div>
				</div>
				<button
					type="button"
					onclick={() => (isOpen = false)}
					class="w-9 h-9 -mr-1 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer transition-[background-color,color] duration-150 ease-out"
					aria-label="Close AI Assistant"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>

			<!-- Messages -->
			<div class="flex-1 overflow-y-auto p-4 space-y-3 bg-[#f8faf9]">
				{#each messages as msg, i (i)}
					<div class="flex {msg.role === 'user' ? 'justify-end' : 'justify-start'}">
						<div
							class="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-pretty {msg.role === 'user'
								? 'bg-emerald-600 text-white rounded-br-sm shadow-2xs'
								: 'bg-white border border-slate-200/80 text-slate-800 rounded-bl-sm shadow-2xs'}"
						>
							{msg.text}
						</div>
					</div>
				{/each}
				{#if sending}
					<div class="flex justify-start">
						<div class="bg-white border border-slate-200/80 rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-xs text-slate-500 shadow-2xs">
							<i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-emerald-600"></i>Thinking...
						</div>
					</div>
				{/if}
			</div>

			<!-- Quick Prompts -->
			{#if messages.length <= 2}
				<div class="px-3.5 py-2.5 bg-white border-t border-slate-200/70 flex flex-wrap gap-1.5">
					{#each quickPrompts as prompt}
						<button
							type="button"
							onclick={() => sendMessage(prompt)}
							class="text-[11px] font-medium px-2.5 py-1.5 rounded-full bg-emerald-50/80 hover:bg-emerald-100/90 text-emerald-800 border border-emerald-200/80 transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.97] cursor-pointer"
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
				class="p-3 bg-white border-t border-slate-200/80 flex items-center gap-2"
			>
				<input
					type="text"
					bind:value={input}
					placeholder="Ask about leave policy or balances..."
					class="flex-1 px-3.5 py-2 rounded-xl border border-slate-200/90 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600 transition-[border-color,box-shadow] duration-150 ease-out"
				/>
				<button
					type="submit"
					disabled={sending || !input.trim()}
					class="w-9 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center shrink-0 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.96]"
					aria-label="Send message"
				>
					<i class="fa-solid fa-paper-plane"></i>
				</button>
			</form>
		</div>
	{/if}
</div>
