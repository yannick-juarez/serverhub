import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  describeDocument, documentFileName, documentFromMarkdown, documentFromText, documentSearchText, emptyDocument, isEmptyDocument, pageMetrics, parseDocument, serializeDocument,
} from '../src/apps/notes/document/model';
import { normalizeLink } from '../src/apps/notes/document/links';
import { describeAnyNote, isEmptyNote, matchesNoteSearch } from '../src/apps/notes/model';
import type { Note } from '../src/api/notes';

test('documents round-trip and broken data falls back to defaults', () => {
  const document = { ...documentFromText('Hello\nWorld'), title: 'Letter' };
  assert.deepEqual(parseDocument(serializeDocument(document)), document);
  for (const body of ['', 'not json', '[]', '{}', '{"content":{"type":"page"}}']) assert.deepEqual(parseDocument(body), emptyDocument());
  const repaired = parseDocument('{"page":{"size":"b7","margins":{"top":900,"left":"x"}},"content":{"type":"doc","content":[]}}').page;
  assert.equal(repaired.size, 'a4');
  assert.deepEqual(repaired.margins, { top: 60, right: 25, bottom: 25, left: 25 });
});

test('page geometry follows the paper and its orientation', () => {
  const portrait = pageMetrics(emptyDocument().page);
  assert.equal(Math.round(portrait.width), 794);
  assert.equal(Math.round(portrait.height), 1123);
  assert.equal(Math.round(portrait.contentWidth), 605);
  assert.equal(pageMetrics({ ...emptyDocument().page, orientation: 'landscape' }).width, portrait.height);
});

test('documents are named, previewed and searched by their text, not their JSON', () => {
  const document = documentFromText('First line\nSecond line');
  assert.deepEqual(describeDocument(document), { title: 'First line', preview: 'Second line' });
  assert.equal(describeDocument({ ...document, title: 'Report' }).preview, 'First line Second line');
  assert.ok(documentSearchText(document).includes('Second'));
  const note = { id: '1', kind: 'document', body: serializeDocument({ ...document, title: 'Report' }) } as Note;
  assert.equal(describeAnyNote('document', note.body).title, 'Report');
  assert.ok(matchesNoteSearch(note, 'report second'));
  assert.ok(!matchesNoteSearch(note, 'paragraph'));
});

test('only a document without title, text or object is empty', () => {
  assert.ok(isEmptyNote('document', ''));
  assert.ok(isEmptyDocument(emptyDocument()));
  assert.ok(!isEmptyDocument({ ...emptyDocument(), title: 'x' }));
  assert.ok(!isEmptyDocument({ ...emptyDocument(), content: { type: 'doc', content: [{ type: 'image' }] } }));
});

test('Markdown notes convert to rich content', () => {
  const { title, content } = documentFromMarkdown('# Plan\n\nSome **bold *both* end** and `code`\n\n- one\n  - nested\n- two\n\n- [x] done\n- plain\n\n3. three\n\n> quote\n\n---\n\n```js\nlet a\n```');
  assert.equal(title, 'Plan');
  assert.deepEqual(content.content?.map((node) => node.type), ['heading', 'paragraph', 'bulletList', 'taskList', 'bulletList', 'orderedList', 'blockquote', 'horizontalRule', 'codeBlock']);
  assert.deepEqual(content.content?.[1].content?.map((node) => [node.text, (node.marks ?? []).map((mark) => mark.type)]),
    [['Some ', []], ['bold ', ['bold']], ['both', ['bold', 'italic']], [' end', ['bold']], [' and ', []], ['code', ['code']]]);
  const list = content.content?.[2];
  assert.equal(list?.content?.length, 2);
  assert.equal(list?.content?.[0].content?.[1].type, 'bulletList');
  assert.equal(content.content?.[3].content?.[0].attrs?.checked, true);
  assert.equal(content.content?.[5].attrs?.start, 3);
});

test('file names and links are made safe', () => {
  assert.equal(documentFileName('Q3: plan / draft?', 'pdf'), 'Q3 plan draft.pdf');
  assert.equal(documentFileName(' .. ', 'docx'), 'Document.docx');
  assert.equal(normalizeLink('example.com/a'), 'https://example.com/a');
  assert.equal(normalizeLink('me@example.com'), 'mailto:me@example.com');
  assert.equal(normalizeLink('javascript:alert(1)'), null);
  assert.equal(normalizeLink('hello'), null);
});
