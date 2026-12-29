import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  alignNodes, boundaryPoint, cloneSelection, createNode, describeDiagram, diagramSearchText, parseDiagram, serializeDiagram,
  type Diagram,
} from '../src/apps/notes/diagram/model';
import { describeAnyNote, isEmptyNote, matchesNoteSearch } from '../src/apps/notes/model';
import type { Note } from '../src/api/notes';

const sample: Diagram = {
  version: 1, title: 'Domain',
  nodes: [
    { id: 'a', shape: 'class', color: 'blue', x: 0, y: 0, width: 200, height: 120, text: 'User\n---\n+ name: string' },
    { id: 'b', shape: 'box', color: 'neutral', x: 400, y: 0, width: 160, height: 64, text: 'Account' },
  ],
  edges: [{ id: 'e', from: 'a', to: 'b', style: 'compose', label: 'owns' }],
};

test('diagrams round-trip and broken data is repaired, not rejected', () => {
  assert.deepEqual(parseDiagram(serializeDiagram(sample)), sample);
  assert.deepEqual(parseDiagram(''), { version: 1, title: '', nodes: [], edges: [] });
  assert.deepEqual(parseDiagram('not json').nodes, []);
  const repaired = parseDiagram(JSON.stringify({
    title: 3,
    nodes: [{ id: 'x', shape: 'hexagon', color: 'pink', x: 'left', width: 1 }, { id: 'x' }, { shape: 'box' }],
    edges: [{ id: 'e1', from: 'x', to: 'missing' }, { id: 'e2', from: 'x', to: 'x' }],
  }));
  assert.equal(repaired.title, '');
  assert.equal(repaired.nodes.length, 1);
  assert.deepEqual([repaired.nodes[0].shape, repaired.nodes[0].color, repaired.nodes[0].x, repaired.nodes[0].width], ['box', 'neutral', 0, 48]);
  assert.deepEqual(repaired.edges, []);
});

test('links leave blocks on their outline', () => {
  const box = { x: 0, y: 0, width: 100, height: 50 };
  assert.deepEqual(boundaryPoint(box, { x: 500, y: 25 }), { x: 100, y: 25 });
  assert.deepEqual(boundaryPoint({ ...box, shape: 'diamond' }, { x: 50, y: -400 }), { x: 50, y: 0 });
  const point = boundaryPoint({ ...box, shape: 'ellipse' }, { x: 300, y: 300 });
  assert.ok(Math.abs(((point.x - 50) / 50) ** 2 + ((point.y - 25) / 25) ** 2 - 1) < 1e-9);
});

test('alignment, cloning and new blocks', () => {
  const aligned = alignNodes(sample.nodes, new Set(['a', 'b']), 'bottom');
  assert.deepEqual(aligned.map((node) => node.y + node.height), [120, 120]);
  const copy = cloneSelection(sample.nodes, sample.edges, 24);
  assert.equal(copy.edges.length, 1);
  assert.ok(copy.nodes.every((node) => !['a', 'b'].includes(node.id)));
  assert.deepEqual([copy.edges[0].from, copy.edges[0].to], copy.nodes.map((node) => node.id));
  assert.equal(copy.nodes[0].x, 24);
  // Links to blocks left out of the copy are not copied.
  assert.equal(cloneSelection([sample.nodes[0]], sample.edges, 0).edges.length, 0);
  const sticky = createNode('sticky', 100, 100);
  assert.equal(sticky.color, 'yellow');
  assert.equal(sticky.x % 8, 0);
});

const note = (body: string): Note => ({ id: 'n', kind: 'diagram', folderId: null, body, pinned: false, createdAt: '', updatedAt: '', access: 'owner', shared: false, ownerName: null, from: null });

test('diagram notes are described and searched by what they show', () => {
  assert.deepEqual(describeDiagram(sample), { title: 'Domain', preview: '2 blocks · 1 link — User, Account' });
  assert.equal(describeAnyNote('diagram', '').title, 'New diagram');
  assert.ok(diagramSearchText(sample).includes('owns'));
  assert.ok(matchesNoteSearch(note(serializeDiagram(sample)), 'account owns'));
  // JSON keys are not content.
  assert.ok(!matchesNoteSearch(note(serializeDiagram(sample)), 'shape'));
  assert.ok(isEmptyNote('diagram', ''));
  assert.ok(isEmptyNote('diagram', serializeDiagram({ ...sample, title: '', nodes: [], edges: [] })));
  assert.ok(!isEmptyNote('diagram', serializeDiagram(sample)));
  assert.ok(isEmptyNote('text', '  \n'));
});
