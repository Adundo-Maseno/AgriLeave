export type InlineToken =
	| { type: 'text'; text: string }
	| { type: 'bold'; text: string }
	| { type: 'italic'; text: string }
	| { type: 'code'; text: string };

export type MarkdownBlock =
	| { type: 'heading'; level: 1 | 2 | 3; tokens: InlineToken[] }
	| { type: 'ul'; items: InlineToken[][] }
	| { type: 'ol'; items: InlineToken[][] }
	| { type: 'hr' }
	| { type: 'paragraph'; lines: InlineToken[][] };

const INLINE_RE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+?`|\*[^*\n]+?\*)/g;

/**
 * Parses inline markdown (**bold**, *italic*, `code`) into safe structured tokens.
 * No HTML is ever emitted — callers render tokens natively in Svelte.
 */
export function parseInlineMarkdown(input: string): InlineToken[] {
	const tokens: InlineToken[] = [];
	if (!input) return tokens;

	let lastIndex = 0;
	INLINE_RE.lastIndex = 0;
	let match: RegExpExecArray | null;

	while ((match = INLINE_RE.exec(input)) !== null) {
		if (match.index > lastIndex) {
			tokens.push({ type: 'text', text: input.slice(lastIndex, match.index) });
		}
		const raw = match[0];
		if ((raw.startsWith('**') && raw.endsWith('**')) || (raw.startsWith('__') && raw.endsWith('__'))) {
			tokens.push({ type: 'bold', text: raw.slice(2, -2) });
		} else if (raw.startsWith('`') && raw.endsWith('`')) {
			tokens.push({ type: 'code', text: raw.slice(1, -1) });
		} else if (raw.startsWith('*') && raw.endsWith('*')) {
			tokens.push({ type: 'italic', text: raw.slice(1, -1) });
		} else {
			tokens.push({ type: 'text', text: raw });
		}
		lastIndex = INLINE_RE.lastIndex;
	}

	if (lastIndex < input.length) {
		tokens.push({ type: 'text', text: input.slice(lastIndex) });
	}
	return tokens;
}

/**
 * Parses lightweight Markdown (headings, bullet/numbered lists, dividers, paragraphs,
 * and inline bold/italic/code) into safe structured blocks for Svelte rendering.
 */
export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
	const normalized = (text || '').replace(/\r\n?/g, '\n').trim();
	if (!normalized) return [];

	const lines = normalized.split('\n');
	const blocks: MarkdownBlock[] = [];
	let i = 0;

	const isUlLine = (line: string) => /^\s*(?:[-*•])\s+(.+)$/.test(line);
	const isOlLine = (line: string) => /^\s*\d+[.)]\s+(.+)$/.test(line);
	const isHeadingLine = (line: string) => /^\s*(#{1,3})\s+(.+)$/.test(line);
	const isHrLine = (line: string) => /^\s*(?:---+|\*\*\*+)\s*$/.test(line);

	while (i < lines.length) {
		const line = lines[i];
		if (!line.trim()) {
			i++;
			continue;
		}

		if (isHrLine(line)) {
			blocks.push({ type: 'hr' });
			i++;
			continue;
		}

		const headingMatch = line.match(/^\s*(#{1,3})\s+(.+)$/);
		if (headingMatch) {
			const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
			blocks.push({ type: 'heading', level, tokens: parseInlineMarkdown(headingMatch[2].trim()) });
			i++;
			continue;
		}

		if (isUlLine(line)) {
			const items: InlineToken[][] = [];
			while (i < lines.length && isUlLine(lines[i])) {
				const m = lines[i].match(/^\s*(?:[-*•])\s+(.+)$/);
				if (m) items.push(parseInlineMarkdown(m[1].trim()));
				i++;
			}
			blocks.push({ type: 'ul', items });
			continue;
		}

		if (isOlLine(line)) {
			const items: InlineToken[][] = [];
			while (i < lines.length && isOlLine(lines[i])) {
				const m = lines[i].match(/^\s*\d+[.)]\s+(.+)$/);
				if (m) items.push(parseInlineMarkdown(m[1].trim()));
				i++;
			}
			blocks.push({ type: 'ol', items });
			continue;
		}

		const paraLines: InlineToken[][] = [];
		while (
			i < lines.length &&
			lines[i].trim() &&
			!isUlLine(lines[i]) &&
			!isOlLine(lines[i]) &&
			!isHeadingLine(lines[i]) &&
			!isHrLine(lines[i])
		) {
			paraLines.push(parseInlineMarkdown(lines[i].trim()));
			i++;
		}
		if (paraLines.length > 0) {
			blocks.push({ type: 'paragraph', lines: paraLines });
		}
	}

	return blocks;
}
