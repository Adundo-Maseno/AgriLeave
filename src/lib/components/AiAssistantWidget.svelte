<script lang="ts">
	import { api, ApiError } from '$lib/api';
	import { appState, setActiveView, type ViewId } from '$lib/nav.svelte';
	import { parseMarkdownBlocks, type InlineToken } from '$lib/markdown';
	import { focusTrap } from '$lib/actions/focusTrap';

	interface ChatMessage {
		id: string;
		role: 'user' | 'model';
		text: string;
		timestamp: string;
		isError?: boolean;
		retryPrompt?: string;
	}

	function formatTime(d = new Date()): string {
		return d.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' });
	}

	function createWelcomeMessage(): ChatMessage {
		return {
			id: `welcome-${Date.now()}`,
			role: 'model',
			text: 'Hello! I am the **AgriLeave Policy Concierge**.\n\nAsk me about your **live leave balances**, **Kenya gazetted holidays**, **carryover & Easter rules**, or how to plan your next leave.',
			timestamp: formatTime()
		};
	}

	let isOpen = $state(false);
	let expanded = $state(false);
	let showPrompts = $state(true);
	let input = $state('');
	let sending = $state(false);
	let copiedId = $state<string | null>(null);
	let triggerBtn = $state<HTMLButtonElement | null>(null);
	let inputEl = $state<HTMLInputElement | null>(null);
	let scrollEl = $state<HTMLDivElement | null>(null);
	let messages = $state<ChatMessage[]>([createWelcomeMessage()]);

	const userRole = $derived((appState.bootstrap?.user?.role || 'staff').toLowerCase());
	const isSupervisorOrAbove = $derived(['supervisor', 'hr', 'admin'].includes(userRole));
	const toilEnabled = $derived(
		appState.bootstrap?.dashboard?.config?.feature_compensation_leave !== 'false'
	);

	const quickPrompts = $derived.by(() => {
		const base = [
			'How many annual leave days do I have?',
			'What are the upcoming gazetted holidays?',
			'When do brought-forward days expire?'
		];
		if (toilEnabled) {
			base.push('How does TOIL / compensation leave work?');
		}
		if (isSupervisorOrAbove) {
			base.push('Explain dual-tier approval rules');
		}
		return base;
	});

	function scrollToBottom() {
		queueMicrotask(() => {
			if (scrollEl) {
				scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' });
			}
		});
	}

	function openAssistant() {
		isOpen = true;
		queueMicrotask(() => {
			inputEl?.focus();
			scrollToBottom();
		});
	}

	function closeAssistant() {
		isOpen = false;
		queueMicrotask(() => triggerBtn?.focus());
	}

	function resetConversation() {
		messages = [createWelcomeMessage()];
		showPrompts = true;
		input = '';
		queueMicrotask(() => inputEl?.focus());
	}

	async function copyReply(msg: ChatMessage) {
		try {
			await navigator.clipboard.writeText(msg.text);
			copiedId = msg.id;
			setTimeout(() => {
				if (copiedId === msg.id) copiedId = null;
			}, 1800);
		} catch {
			// clipboard unavailable
		}
	}

	function getSuggestedActions(text: string): Array<{ label: string; view: ViewId; icon: string }> {
		const lower = text.toLowerCase();
		const actions: Array<{ label: string; view: ViewId; icon: string }> = [];
		if (/(apply|planning|plan your leave|book|bridge|request leave)/.test(lower)) {
			actions.push({ label: 'Apply for Leave', view: 'apply', icon: 'fa-calendar-plus' });
		}
		if (/(application|pending|amend|cancel|status)/.test(lower)) {
			actions.push({ label: 'My Applications', view: 'my-applications', icon: 'fa-file-lines' });
		}
		if (toilEnabled && /(toil|compensation|handover|overtime)/.test(lower)) {
			actions.push({ label: 'Handover & TOIL', view: 'handover', icon: 'fa-handshake' });
		}
		return actions.slice(0, 2);
	}

	function navigateAction(view: ViewId) {
		setActiveView(view);
		if (window.innerWidth < 640) {
			isOpen = false;
		}
	}

	async function sendMessage(textOverride?: string) {
		const q = (textOverride ?? input).trim();
		if (!q || sending) return;

		const history = messages
			.filter((m) => !m.isError)
			.slice(-8)
			.map((m) => ({ role: m.role, text: m.text }));

		messages = [
			...messages,
			{ id: `u-${Date.now()}`, role: 'user', text: q, timestamp: formatTime() }
		];
		if (!textOverride) input = '';
		showPrompts = false;
		sending = true;
		scrollToBottom();

		try {
			const res = await api.askAi(q, history);
			messages = [
				...messages,
				{ id: `m-${Date.now()}`, role: 'model', text: res.reply, timestamp: formatTime() }
			];
		} catch (err) {
			const msg = err instanceof ApiError ? err.message : 'Unable to reach AI assistant right now.';
			messages = [
				...messages,
				{
					id: `e-${Date.now()}`,
					role: 'model',
					text: msg,
					timestamp: formatTime(),
					isError: true,
					retryPrompt: q
				}
			];
		} finally {
			sending = false;
			scrollToBottom();
		}
	}
</script>

{#snippet renderTokens(tokens: InlineToken[])}
	{#each tokens as tok, idx (idx)}
		{#if tok.type === 'bold'}
			<strong class="font-semibold text-agri-ink">{tok.text}</strong>
		{:else if tok.type === 'italic'}
			<em class="italic">{tok.text}</em>
		{:else if tok.type === 'code'}
			<code class="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200/80 font-mono text-[11px] text-brand-blue-dark">{tok.text}</code>
		{:else}
			{tok.text}
		{/if}
	{/each}
{/snippet}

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
				class="min-h-[44px] h-12 w-12 sm:w-auto px-0 sm:px-4 rounded-full bg-agri-ink/95 backdrop-blur-md hover:bg-[#092638] text-white border border-brand-green/40 ring-1 ring-brand-green/40 shadow-xl shadow-agri-ink/30 flex items-center justify-center gap-2.5 font-semibold text-sm transition-[background-color,transform,box-shadow] duration-150 ease-out active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue cursor-pointer"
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
			use:focusTrap
			role="dialog"
			aria-modal="true"
			aria-label="AgriLeave Policy Concierge"
			class="fixed inset-0 sm:inset-auto sm:bottom-5 sm:right-5 z-50 w-full h-dvh rounded-none sm:rounded-2xl pt-[env(safe-area-inset-top)] sm:pt-0 glass-modal flex flex-col overflow-hidden animate-chat-pop {expanded
				? 'sm:w-[540px] sm:h-[640px] sm:max-h-[calc(100dvh-2.5rem)]'
				: 'sm:w-[416px] sm:h-[540px] sm:max-h-[calc(100dvh-2.5rem)]'}"
		>
			<!-- Dual-Tone Corporate Accent Line -->
			<div class="h-0.5 w-full brand-accent-bar shrink-0" aria-hidden="true"></div>

			<!-- Corporate Dark Header -->
			<header class="px-4 py-3 brand-header-dark text-white flex items-center justify-between gap-2 border-b border-brand-green/20 shrink-0">
				<div class="flex items-center gap-2.5 min-w-0">
					<span class="w-8 h-8 rounded-xl bg-brand-green/15 border border-brand-green/35 text-[#5fc064] flex items-center justify-center text-sm shrink-0" aria-hidden="true">
						<i class="fa-solid fa-seedling"></i>
					</span>
					<div class="min-w-0">
						<h2 class="text-sm font-bold leading-tight truncate">AgriLeave Policy Concierge</h2>
						<p class="text-[11px] text-[#89d18e] mt-0.5 flex items-center gap-1.5">
							<span class="w-1.5 h-1.5 rounded-full bg-brand-green shrink-0" aria-hidden="true"></span>
							<span class="truncate">Grounded in your live balances</span>
						</p>
					</div>
				</div>

				<div class="flex items-center gap-0.5 shrink-0">
					<button
						type="button"
						onclick={resetConversation}
						title="New conversation"
						class="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5fc064]"
						aria-label="Start new conversation"
					>
						<i class="fa-solid fa-rotate-right text-xs" aria-hidden="true"></i>
					</button>
					<button
						type="button"
						onclick={() => (expanded = !expanded)}
						title={expanded ? 'Compact view' : 'Expand view'}
						class="hidden sm:flex min-w-[44px] min-h-[44px] rounded-xl items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5fc064]"
						aria-label={expanded ? 'Switch to compact chat size' : 'Expand chat window'}
					>
						<i class="fa-solid {expanded ? 'fa-compress' : 'fa-expand'} text-xs" aria-hidden="true"></i>
					</button>
					<button
						type="button"
						onclick={closeAssistant}
						class="min-w-[44px] min-h-[44px] -mr-1 rounded-xl flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition-[background-color,color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5fc064]"
						aria-label="Close Policy Concierge"
					>
						<i class="fa-solid fa-xmark" aria-hidden="true"></i>
					</button>
				</div>
			</header>

			<!-- Messages -->
			<div
				bind:this={scrollEl}
				aria-live="polite"
				class="flex-1 overflow-y-auto px-3.5 py-4 space-y-3.5 bg-agri-bg/75"
			>
				{#each messages as msg, i (msg.id)}
					{#if msg.role === 'user'}
						<div class="flex flex-col items-end gap-1 twk-message-enter">
							<div class="max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2.5 text-[13px] leading-relaxed bg-brand-green-dark text-white shadow-2xs text-pretty">
								{msg.text}
							</div>
							<span class="text-[10px] text-slate-600 px-1 tabular-nums">{msg.timestamp}</span>
						</div>
					{:else}
						{@const blocks = parseMarkdownBlocks(msg.text)}
						{@const actions = i > 0 && !msg.isError ? getSuggestedActions(msg.text) : []}
						<div class="flex items-start gap-2 twk-message-enter">
							<span
								class="mt-0.5 w-6 h-6 rounded-lg bg-brand-green-soft border border-brand-green/25 text-brand-green-dark flex items-center justify-center text-[10px] shrink-0"
								aria-hidden="true"
							>
								<i class="fa-solid fa-seedling"></i>
							</span>
							<div class="min-w-0 flex-1 max-w-[88%] space-y-1.5">
								<div
									class="rounded-2xl rounded-tl-sm px-3.5 py-3 text-[13px] leading-relaxed shadow-2xs space-y-2 {msg.isError
										? 'bg-rose-50/95 border border-rose-200/80 text-rose-900'
										: 'bg-white border border-slate-200/80 text-agri-ink'}"
								>
									{#each blocks as block, bIdx (bIdx)}
										{#if block.type === 'heading'}
											<p class="font-bold text-agri-ink {block.level === 1 ? 'text-sm' : 'text-[13px]'} pt-0.5">
												{@render renderTokens(block.tokens)}
											</p>
										{:else if block.type === 'hr'}
											<hr class="border-slate-200/80 my-1" />
										{:else if block.type === 'ul'}
											<ul class="space-y-1.5 pl-0.5">
												{#each block.items as item, itemIdx (itemIdx)}
													<li class="flex items-start gap-2 text-pretty">
														<span class="mt-[7px] w-1.5 h-1.5 rounded-full bg-brand-green shrink-0" aria-hidden="true"></span>
														<span class="flex-1 min-w-0">{@render renderTokens(item)}</span>
													</li>
												{/each}
											</ul>
										{:else if block.type === 'ol'}
											<ol class="space-y-1.5 pl-0.5">
												{#each block.items as item, itemIdx (itemIdx)}
													<li class="flex items-start gap-2 text-pretty">
														<span class="mt-0.5 min-w-[18px] h-[18px] rounded-full bg-[#eef7fc] border border-[#b2d8f0] text-brand-blue-dark text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
															{itemIdx + 1}
														</span>
														<span class="flex-1 min-w-0">{@render renderTokens(item)}</span>
													</li>
												{/each}
											</ol>
										{:else}
											<p class="text-pretty">
												{#each block.lines as lineTokens, lIdx (lIdx)}
													{#if lIdx > 0}<br />{/if}
													{@render renderTokens(lineTokens)}
												{/each}
											</p>
										{/if}
									{/each}

									{#if msg.isError && msg.retryPrompt}
										<button
											type="button"
											onclick={() => sendMessage(msg.retryPrompt)}
											class="mt-1 min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-status-rejected-text hover:opacity-90 text-white text-xs font-semibold cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]"
										>
											<i class="fa-solid fa-rotate-right text-[10px]" aria-hidden="true"></i>
											<span>Retry</span>
										</button>
									{/if}
								</div>

								{#if actions.length > 0}
									<div class="flex flex-wrap gap-1.5 pt-0.5">
										{#each actions as act (act.view)}
											<button
												type="button"
												onclick={() => navigateAction(act.view)}
												class="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#eef7fc] hover:bg-[#d8ecf8] text-brand-blue-dark border border-[#b2d8f0] text-[11px] font-semibold cursor-pointer transition-ui"
											>
												<i class="fa-solid {act.icon} text-[10px]" aria-hidden="true"></i>
												<span>{act.label}</span>
												<i class="fa-solid fa-arrow-right text-[9px]" aria-hidden="true"></i>
											</button>
										{/each}
									</div>
								{/if}

								<div class="flex items-center justify-between px-1 text-[10px] text-slate-600">
									<span class="tabular-nums">{msg.timestamp}</span>
									{#if i > 0 && !msg.isError}
										<button
											type="button"
											onclick={() => copyReply(msg)}
											class="min-h-[44px] px-2 -my-2.5 inline-flex items-center gap-1 rounded hover:bg-slate-200/60 hover:text-slate-800 cursor-pointer transition-[background-color,color] duration-150 ease-[var(--ease-out-expo)]"
											aria-label="Copy response"
										>
											<i class="fa-solid {copiedId === msg.id ? 'fa-check text-brand-green-dark' : 'fa-copy'}" aria-hidden="true"></i>
											<span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
										</button>
									{/if}
								</div>
							</div>
						</div>
					{/if}
				{/each}

				{#if sending}
					<div role="status" aria-live="polite" class="flex items-start gap-2 twk-message-enter">
						<span
							class="mt-0.5 w-6 h-6 rounded-lg bg-brand-green-soft border border-brand-green/25 text-brand-green-dark flex items-center justify-center text-[10px] shrink-0"
							aria-hidden="true"
						>
							<i class="fa-solid fa-seedling"></i>
						</span>
						<div class="bg-white border border-slate-200/80 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs text-slate-600 shadow-2xs flex items-center gap-2.5">
							<span class="inline-flex items-end gap-0.5 h-4" aria-hidden="true">
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
								<span class="twk-waveform-bar"></span>
							</span>
							<span>Checking policy &amp; balances…</span>
						</div>
					</div>
				{/if}
			</div>

			<!-- Quick Prompts Drawer -->
			{#if showPrompts}
				<div class="px-3.5 py-2.5 bg-white/85 border-t border-slate-200/70 flex flex-nowrap overflow-x-auto no-scrollbar sm:flex-wrap gap-1.5 shrink-0">
					{#each quickPrompts as prompt (prompt)}
						<button
							type="button"
							onclick={() => sendMessage(prompt)}
							class="shrink-0 whitespace-nowrap min-h-[44px] text-[11px] font-medium px-3.5 py-2 rounded-full bg-brand-green-soft hover:bg-[#dcf2dd] text-status-approved-text border border-brand-green/25 transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue cursor-pointer"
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
				class="p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3 bg-white/90 border-t border-slate-200/80 flex items-center gap-2 shrink-0"
			>
				<button
					type="button"
					onclick={() => (showPrompts = !showPrompts)}
					title={showPrompts ? 'Hide suggested questions' : 'Show suggested questions'}
					aria-label={showPrompts ? 'Hide suggested questions' : 'Show suggested questions'}
					aria-pressed={showPrompts}
					class="min-w-[44px] min-h-[44px] rounded-xl border text-xs flex items-center justify-center shrink-0 cursor-pointer transition-ui {showPrompts
						? 'bg-brand-green-soft border-brand-green/25 text-brand-green-dark'
						: 'bg-white border-slate-200/90 text-slate-600 hover:text-agri-ink hover:bg-slate-50'}"
				>
					<i class="fa-solid fa-lightbulb" aria-hidden="true"></i>
				</button>
				<label for="ai-chat-input" class="sr-only">Ask about leave policy or balances</label>
				<input
					bind:this={inputEl}
					id="ai-chat-input"
					type="text"
					bind:value={input}
					placeholder="Ask about leave policy or balances..."
					class="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200/90 text-base sm:text-xs text-agri-ink placeholder:text-slate-600 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green/35 focus:border-brand-green-dark transition-[border-color,box-shadow] duration-150 ease-out"
				/>
				<button
					type="submit"
					disabled={sending || !input.trim()}
					class="min-w-[44px] min-h-[44px] rounded-xl bg-brand-green-dark hover:bg-brand-green disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center shrink-0 cursor-pointer transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
					aria-label="Send message"
				>
					<i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
				</button>
			</form>
		</div>
	{/if}
{/if}
