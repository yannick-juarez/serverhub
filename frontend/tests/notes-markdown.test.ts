import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseBlocks, parseInline, plainLine, toggleChecklistLine } from '../src/apps/notes/markdown';
import { continueList, indentLines, insertLink, toggleInline, toggleLineFormat } from '../src/apps/notes/editing';
import { describeNote, groupNotes, matchesNoteSearch } from '../src/apps/notes/model';
import MarkdownView from '../src/apps/notes/MarkdownView';
import type { Note } from '../src/api/notes';

test('blocks: headings, lists, checklists, quotes, code and dividers', () => {
  const blocks = parseBlocks('# Title\nFirst line\nsecond line\n\n- a\n  - b\n- [x] done\n1. one\n2. two\n> quoted\n---\n```js\nconst a = 1;\n```');
  // Bullets and checklist items side by side share one list; numbered items start another.
  assert.deepEqual(blocks.map((block) => block.type), ['heading', 'paragraph', 'list', 'list', 'quote', 'divider', 'code']);
  const [heading, paragraph, bullets, numbers] = blocks;
  assert.equal(heading.type === 'heading' && heading.level, 1);
  assert.equal(paragraph.type === 'paragraph' && paragraph.lines.length, 2);
  assert.deepEqual(bullets.type === 'list' && bullets.items.map((item) => [item.level, item.checked, item.line]), [[0, undefined, 4], [1, undefined, 5], [0, true, 6]]);
  assert.deepEqual(numbers.type === 'list' && numbers.items.map((item) => item.number), [1, 2]);
  const code = blocks[6];
  assert.equal(code.type === 'code' && code.text, 'const a = 1;');
});

test('inline: emphasis, code, links, and text that only looks like markup', () => {
  assert.deepEqual(parseInline('**bold** and *it*'), [
    { type: 'strong', children: [{ type: 'text', text: 'bold' }] }, { type: 'text', text: ' and ' },
    { type: 'em', children: [{ type: 'text', text: 'it' }] },
  ]);
  assert.deepEqual(parseInline('`**not bold**`'), [{ type: 'code', text: '**not bold**' }]);
  assert.deepEqual(parseInline('snake_case_name'), [{ type: 'text', text: 'snake_case_name' }]);
  assert.deepEqual(parseInline('2 * 3 * 4'), [{ type: 'text', text: '2 * 3 * 4' }]);
  assert.deepEqual(parseInline('\\*literal\\*'), [{ type: 'text', text: '*literal*' }]);
  assert.equal(parseInline('[site](https://example.com)')[0].type, 'link');
  // Unsafe schemes are never links.
  assert.deepEqual(parseInline('[x](javascript:alert(1))').every((node) => node.type === 'text'), true);
  const bare = parseInline('see https://example.com/a.');
  assert.equal(bare[1].type === 'link' && bare[1].href, 'https://example.com/a');
  assert.equal(plainLine('## **Big** ~~idea~~'), 'Big idea');
  assert.equal(plainLine('- [ ] Buy *milk*'), 'Buy milk');
});

test('rendering is escaped React output with working checklist boxes', () => {
  const html = renderToStaticMarkup(createElement(MarkdownView, { source: '<img src=x onerror=alert(1)>\n- [ ] task', onToggleChecklist: () => {} }));
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('type="checkbox"'));
  const link = renderToStaticMarkup(createElement(MarkdownView, { source: '[a](https://example.com)' }));
  assert.ok(link.includes('rel="noopener noreferrer nofollow"'));
});

test('toggling a checklist item changes only its box', () => {
  assert.equal(toggleChecklistLine('a\n- [ ] b [ ]\n  * [x] c', 1), 'a\n- [x] b [ ]\n  * [x] c');
  assert.equal(toggleChecklistLine('a\n- [ ] b\n  * [x] c', 2), 'a\n- [ ] b\n  * [ ] c');
  assert.equal(toggleChecklistLine('plain', 0), 'plain');
});

test('inline formatting wraps and unwraps the selection', () => {
  assert.deepEqual(toggleInline({ value: 'say hello now', start: 4, end: 9 }, 'bold'), { value: 'say **hello** now', start: 6, end: 11 });
  assert.deepEqual(toggleInline({ value: 'say **hello** now', start: 6, end: 11 }, 'bold'), { value: 'say hello now', start: 4, end: 9 });
  assert.deepEqual(toggleInline({ value: 'say **hello** now', start: 4, end: 13 }, 'bold'), { value: 'say hello now', start: 4, end: 9 });
  // A word selected with its trailing space keeps the space outside.
  assert.deepEqual(toggleInline({ value: 'hello world', start: 0, end: 6 }, 'italic'), { value: '*hello* world', start: 1, end: 6 });
  // Nothing selected: empty markers with the caret between them.
  assert.deepEqual(toggleInline({ value: 'ab', start: 1, end: 1 }, 'code'), { value: 'a``b', start: 2, end: 2 });
  // Italic does not unwrap bold.
  assert.equal(toggleInline({ value: '**b**', start: 2, end: 3 }, 'italic').value, '***b***');
});

test('line formats replace each other and toggle off', () => {
  assert.equal(toggleLineFormat({ value: 'a\nb', start: 0, end: 3 }, 'check').value, '- [ ] a\n- [ ] b');
  assert.equal(toggleLineFormat({ value: '- [ ] a\n- [ ] b', start: 0, end: 15 }, 'check').value, 'a\nb');
  assert.equal(toggleLineFormat({ value: '- a\n- b', start: 0, end: 7 }, 'number').value, '1. a\n2. b');
  assert.equal(toggleLineFormat({ value: '## x', start: 4, end: 4 }, 'h1').value, '# x');
  const caret = toggleLineFormat({ value: 'text', start: 2, end: 2 }, 'bullet');
  assert.deepEqual(caret, { value: '- text', start: 4, end: 4 });
});

test('Enter continues lists and ends them on an empty item; Tab indents', () => {
  assert.deepEqual(continueList({ value: '- [x] milk', start: 10, end: 10 }), { value: '- [x] milk\n- [ ] ', start: 17, end: 17 });
  assert.deepEqual(continueList({ value: '9. nine', start: 7, end: 7 }), { value: '9. nine\n10. ', start: 12, end: 12 });
  assert.deepEqual(continueList({ value: 'a\n- ', start: 4, end: 4 }), { value: 'a\n', start: 2, end: 2 });
  assert.deepEqual(continueList({ value: '  - ', start: 4, end: 4 }), { value: '- ', start: 2, end: 2 });
  assert.equal(continueList({ value: 'plain', start: 5, end: 5 }), null);
  assert.deepEqual(indentLines({ value: '- a', start: 3, end: 3 }, false), { value: '  - a', start: 5, end: 5 });
  assert.deepEqual(indentLines({ value: '  - a', start: 5, end: 5 }, true), { value: '- a', start: 3, end: 3 });
  assert.equal(indentLines({ value: 'plain', start: 0, end: 0 }, false), null);
  assert.deepEqual(insertLink({ value: 'docs', start: 0, end: 4 }), { value: '[docs](https://)', start: 7, end: 15 });
});

const note = (overrides: Partial<Note>): Note => ({
  id: 'n', kind: 'text', folderId: null, body: '', pinned: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', access: 'owner', shared: false, ownerName: null, from: null, ...overrides,
});

test('titles, previews, search and date groups', () => {
  assert.deepEqual(describeNote('\n# **Trip** plan\n\n- [ ] Tickets\nHotel'), { title: 'Trip plan', preview: 'Tickets Hotel' });
  assert.deepEqual(describeNote('   \n'), { title: 'New note', preview: '' });
  assert.ok(matchesNoteSearch(note({ body: 'Buy Milk and bread' }), 'milk BREAD'));
  assert.ok(!matchesNoteSearch(note({ body: 'Buy milk' }), 'milk eggs'));
  const now = new Date(2026, 11, 18, 12);
  const at = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const groups = groupNotes([
    note({ id: 'old', updatedAt: new Date(2025, 2, 1).toISOString() }), note({ id: 'today', updatedAt: at(0) }),
    note({ id: 'pin', pinned: true, updatedAt: at(40) }), note({ id: 'yesterday', updatedAt: at(1) }), note({ id: 'week', updatedAt: at(3) }),
  ], now);
  assert.deepEqual(groups.map((group) => [group.label, group.notes.map((item) => item.id)]), [
    ['Pinned', ['pin']], ['Today', ['today']], ['Yesterday', ['yesterday']], ['Previous 7 days', ['week']], ['2025', ['old']],
  ]);
});
