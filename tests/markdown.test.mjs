import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

const { parseMarkdownBlocks, parseInlineMarkdown } = await import('../src/lib/markdown.ts');

describe('AI Assistant Markdown Formatter', () => {
	test('parseInlineMarkdown parses bold, italic, and inline code without HTML', () => {
		const tokens = parseInlineMarkdown('**Jamhuri Day:** December 12, 2026 (`STAT-1212`) *statutory*');
		assert.deepEqual(tokens, [
			{ type: 'bold', text: 'Jamhuri Day:' },
			{ type: 'text', text: ' December 12, 2026 (' },
			{ type: 'code', text: 'STAT-1212' },
			{ type: 'text', text: ') ' },
			{ type: 'italic', text: 'statutory' }
		]);
	});

	test('parseMarkdownBlocks structures paragraphs, bullet lists, numbered lists, and headings', () => {
		const sample = [
			'### Upcoming Holidays',
			'',
			'Hello! The upcoming Kenya gazetted holidays are:',
			'',
			'* **Jamhuri Day:** December 12, 2026',
			'* **Christmas Day:** December 25, 2026',
			'* **Boxing Day:** December 26, 2026',
			'',
			'1. Compensation (TOIL)',
			'2. Brought Forward'
		].join('\n');

		const blocks = parseMarkdownBlocks(sample);
		assert.equal(blocks.length, 4);
		assert.equal(blocks[0].type, 'heading');
		assert.equal(blocks[1].type, 'paragraph');
		assert.equal(blocks[2].type, 'ul');
		assert.equal(blocks[2].items.length, 3);
		assert.deepEqual(blocks[2].items[1], [
			{ type: 'bold', text: 'Christmas Day:' },
			{ type: 'text', text: ' December 25, 2026' }
		]);
		assert.equal(blocks[3].type, 'ol');
		assert.equal(blocks[3].items.length, 2);
	});
});
