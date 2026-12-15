const FOCUSABLE_SELECTOR = [
	'a[href]',
	'area[href]',
	'button:not([disabled])',
	'input:not([disabled]):not([type="hidden"])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'iframe',
	'[tabindex]:not([tabindex="-1"])',
	'[contenteditable="true"]'
].join(',');

function getVisibleFocusableElements(container: HTMLElement): HTMLElement[] {
	const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
	return candidates.filter((el) => {
		if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
			return false;
		}
		if (el.closest('[inert], [hidden]')) {
			return false;
		}
		const style = window.getComputedStyle(el);
		if (style.display === 'none' || style.visibility === 'hidden') {
			return false;
		}
		if (el.offsetParent === null && style.position !== 'fixed') {
			return false;
		}
		return true;
	});
}

export function focusTrap(node: HTMLElement): { destroy(): void } {
	const previouslyFocused = document.activeElement as HTMLElement | null;

	const rafId = window.requestAnimationFrame(() => {
		if (!node.isConnected) return;
		if (node.contains(document.activeElement)) return;
		const focusables = getVisibleFocusableElements(node);
		if (focusables.length > 0) {
			focusables[0].focus();
		} else {
			if (!node.hasAttribute('tabindex')) {
				node.setAttribute('tabindex', '-1');
			}
			node.focus();
		}
	});

	function handleKeydown(e: KeyboardEvent) {
		if (e.key !== 'Tab') return;

		const focusables = getVisibleFocusableElements(node);
		if (focusables.length === 0) {
			e.preventDefault();
			node.focus();
			return;
		}

		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		const active = document.activeElement as HTMLElement | null;

		if (e.shiftKey) {
			if (!active || active === first || !node.contains(active)) {
				e.preventDefault();
				last.focus();
			}
		} else if (!active || active === last || !node.contains(active)) {
			e.preventDefault();
			first.focus();
		}
	}

	node.addEventListener('keydown', handleKeydown);

	return {
		destroy() {
			window.cancelAnimationFrame(rafId);
			node.removeEventListener('keydown', handleKeydown);
			if (
				previouslyFocused &&
				previouslyFocused.isConnected &&
				typeof previouslyFocused.focus === 'function'
			) {
				previouslyFocused.focus();
			}
		}
	};
}
