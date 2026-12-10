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

<!-- Floating Trigger Button -->
<div class="fixed bottom-5 right-5 z-40">
	{#if !isOpen}
		<button
			type="button"
			onclick={() => (isOpen = true)}
			class="h-13 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-xl shadow-emerald-900/25 flex items-center gap-2.5 font-semibold text-sm transition active:scale-95 cursor-pointer"
			aria-label="Open AgriLeave AI Assistant"
		>
			<i class="fa-solid fa-wand-magic-sparkles text-emerald-200"></i>
			<span class="hidden sm:inline">Leave AI</span>
		</button>
	{:else}
		<div class="w-[340px] sm:w-[390px] h-[500px] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden animate-slide-up">
			<!-- Header -->
			<div class="px-4 py-3.5 bg-slate-900 text-white flex items-center justify-between">
				<div class="flex items-center gap-2.5">
					<div class="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center">
						<i class="fa-solid fa-wand-magic-sparkles text-xs"></i>
					</div>
					<div>
						<h3 class="text-sm font-bold leading-tight">AgriLeave AI Assistant</h3>
						<p class="text-[11px] text-emerald-300">Grounded in your live balances</p>
					</div>
				</div>
				<button
					type="button"
					onclick={() => (isOpen = false)}
					class="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
					aria-label="Close AI Assistant"
				>
					<i class="fa-solid fa-xmark"></i>
				</button>
			</div>

			<!-- Messages -->
			<div class="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
				{#each messages as msg, i (i)}
					<div class="flex {msg.role === 'user' ? 'justify-end' : 'justify-start'}">
						<div
							class="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap {msg.role === 'user'
								? 'bg-emerald-600 text-white rounded-br-sm'
								: 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm shadow-2xs'}"
						>
							{msg.text}
						</div>
					</div>
				{/each}
				{#if sending}
					<div class="flex justify-start">
						<div class="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs text-slate-500">
							<i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-emerald-600"></i>Thinking...
						</div>
					</div>
				{/if}
			</div>

			<!-- Quick Prompts -->
			{#if messages.length <= 2}
				<div class="px-3 py-2 bg-white border-t border-slate-100 flex flex-wrap gap-1.5">
					{#each quickPrompts as prompt}
						<button
							type="button"
							onclick={() => sendMessage(prompt)}
							class="text-[11px] px-2.5 py-1 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition cursor-pointer"
						>
							{prompt}
						</button>
					{/each}
				</div>
			{/if}

			<!-- Input -->
			<form
				onsubmit={(e) => {
					e.preventDefault();
					sendMessage();
				}}
				class="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
			>
				<input
					type="text"
					bind:value={input}
					placeholder="Ask about leave policy or balances..."
					class="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
				/>
				<button
					type="submit"
					disabled={sending || !input.trim()}
					class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
					aria-label="Send message"
				>
					<i class="fa-solid fa-paper-plane"></i>
				</button>
			</form>
		</div>
	{/if}
</div>
