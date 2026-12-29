import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GraphAnnotation, GraphDocument, NodeDefinition } from '../src/api/graphs';
import { copyItems, duplicateItems, lineBox, lineEnds, pasteItems, removeItems, selectAnnotations, selectNodes, withZoneContents, zoneParents, type Box } from '../src/apps/graph/annotations';
import { arrange, boxesOf, detectDirection, nudge, tidy, zoneAround } from '../src/apps/graph/layout';
import { GRID, PIN_ROW, logicSignature, pinPosition, straightenStep, templates } from '../src/apps/graph/model';

const pins = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `p${index}`, label: `p${index}`, type: 'table' }));
const definitions = new Map([1, 2, 3].map((count) => [`k${count}`, { kind: `k${count}`, category: 'transform', inputs: pins(count), outputs: pins(count), fields: [] } as unknown as NodeDefinition]));
const node = (id: string, x: number, y: number, kind = 'k1') => ({ id, kind, x, y, config: {} });
const wire = (from: string, to: string, toPin = 'p0') => ({ id: `${from}-${to}`, from, fromPin: 'p0', to, toPin });
const zone = (id: string, x: number, y: number, width: number, height: number, text = ''): GraphAnnotation => ({ id, type: 'zone', x, y, width, height, title: id, text, color: 'blue' });
const text = (id: string, x: number, y: number): GraphAnnotation => ({ id, type: 'text', x, y, width: 200, height: 28, text: 'Title', size: 'heading', color: 'gray' });
const at = (document: GraphDocument, id: string) => [...document.nodes, ...(document.annotations ?? [])].find((item) => item.id === id)!;
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Nothing overlaps but a zone and what it holds. */
function assertClear(document: GraphDocument, defs = definitions) {
  const boxes = [...boxesOf(document, defs, undefined, true)];
  const parents = zoneParents(document);
  const within = (id: string, zoneId: string) => { for (let current = parents.get(id); current; current = parents.get(current)) if (current === zoneId) return true; return false; };
  for (const [index, [a, boxA]] of boxes.entries()) for (const [b, boxB] of boxes.slice(index + 1)) {
    if (!within(a, b) && !within(b, a)) assert.ok(!overlap(boxA, boxB), `${a} overlaps ${b}`);
  }
}

test('tidy puts a chain in columns on a straight line and leaves the corner in place', () => {
  const document = { nodes: [node('c', 90, 400), node('a', 500, 80), node('b', 10, 10)], edges: [wire('a', 'b'), wire('b', 'c')] };
  const result = tidy(document, definitions);
  assert.deepEqual(result.nodes.map((item) => item.y), [10, 10, 10]);
  assert.deepEqual([at(result, 'a').x, at(result, 'b').x, at(result, 'c').x], [10, 346, 682]);
  assert.equal(logicSignature(result), logicSignature(document));
});

test('tidy orders the sources of a node like its pins', () => {
  const document = { nodes: [node('low', 0, 0), node('high', 0, 300), node('join', 400, 0, 'k2')], edges: [wire('low', 'join', 'p1'), wire('high', 'join', 'p0')] };
  const result = tidy(document, definitions);
  assert.ok(at(result, 'high').y < at(result, 'low').y);
  assertClear(result);
});

test('tidy keeps nodes in their zone, resizes it, and accepts wires going both ways between zones', () => {
  const document: GraphDocument = {
    nodes: [node('a', 20, 60), node('b', 40, 90), node('out', 60, 900), node('back', 30, 120)],
    edges: [wire('a', 'out'), wire('out', 'back')],
    annotations: [zone('inner', 10, 50, 330, 260, 'What this step does'), zone('outer', 0, 0, 800, 600), text('caption', 20, 500)],
  };
  const before = zoneParents(document);
  const result = tidy(document, definitions);
  assert.deepEqual([...zoneParents(result)].sort(), [...before].sort());
  assert.equal(before.get('a'), 'inner');
  assert.equal(before.get('inner'), 'outer');
  assertClear(result);
  assert.deepEqual(tidy(result, definitions), result);
});

test('tidy is stable and never overlaps, on every template and with captions', () => {
  for (const template of templates) {
    const built = template.build();
    const defs = new Map(built.nodes.map((item) => {
      const names = (pick: 'to' | 'from', pin: 'toPin' | 'fromPin') => [...new Set(built.edges.filter((edge) => edge[pick] === item.id).map((edge) => edge[pin]))].map((id) => ({ id }));
      return [`${item.kind}:${item.id}`, { kind: item.kind, category: 'transform', fields: [], inputs: names('to', 'toPin'), outputs: names('from', 'fromPin') } as unknown as NodeDefinition];
    }));
    const document: GraphDocument = { ...built, nodes: built.nodes.map((item) => ({ ...item, kind: `${item.kind}:${item.id}` })),
      annotations: built.nodes.length ? [text('title', built.nodes[0].x, built.nodes[0].y - 200), text('caption', built.nodes[0].x, built.nodes[0].y - 40)] : [] };
    const result = tidy(document, defs);
    assertClear(result, defs);
    assert.deepEqual(tidy(result, defs), result, template.id);
  }
});

test('random graphs: no overlap, wires go right, and zones keep their members', () => {
  let seed = 7;
  const random = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
  for (let round = 0; round < 40; round++) {
    const nodes = Array.from({ length: 4 + random(20) }, (_, index) => node(`n${index}`, random(2000), random(2000), `k${1 + random(3)}`));
    const edges = nodes.flatMap((item, index) => index && random(4) ? [wire(`n${random(index)}`, item.id)] : []);
    const flat = tidy({ nodes, edges }, definitions);
    assertClear(flat);
    for (const edge of edges) assert.ok(at(flat, edge.from).x < at(flat, edge.to).x);
    const zoned = { nodes, edges, annotations: [zone('z1', 0, 0, 900, 900), zone('z2', 1000, 500, 1200, 1400), text('t', random(2000), random(2000))] };
    const result = tidy(zoned, definitions);
    assertClear(result);
    assert.deepEqual([...zoneParents(result)].sort(), [...zoneParents(zoned)].sort());
  }
});

test('tidying a selection moves nothing else, and its zone grows around it', () => {
  const document: GraphDocument = { nodes: [node('a', 20, 60), node('b', 30, 80), node('far', 2000, 0)], edges: [wire('a', 'b')], annotations: [zone('z', 0, 0, 400, 200)] };
  const result = tidy(document, definitions, undefined, selectNodes(['a', 'b']));
  assert.deepEqual(at(result, 'far'), document.nodes[2]);
  const box = at(result, 'z') as GraphAnnotation;
  assert.ok(box.x === 0 && box.x + box.width >= at(result, 'b').x + 248);
});

test('align and distribute move whole items; a zone takes its contents along', () => {
  const document: GraphDocument = { nodes: [node('a', 0, 0), node('b', 300, 50), node('c', 1000, 90), node('in', 420, 660)], edges: [], annotations: [zone('z', 400, 600, 300, 200)] };
  const boxes = boxesOf(document, definitions);
  assert.deepEqual(arrange(document, selectNodes(['a', 'b', 'c']), boxes, 'top').nodes.map((item) => item.y), [0, 0, 0, 660]);
  assert.deepEqual(arrange(document, selectNodes(['a', 'b', 'c']), boxes, 'spread-x').nodes.map((item) => item.x), [0, 500, 1000, 420]);
  const left = arrange(document, { nodes: ['a', 'in'], annotations: ['z'], edge: null }, boxes, 'left');
  assert.deepEqual([at(left, 'z').x, at(left, 'in').x], [0, 20]);
  assert.equal(arrange(document, selectNodes(['a']), boxes, 'left'), document);
  assert.equal(at(nudge(document, selectAnnotations(['z']), 16, 0), 'in').x, 436);
});

test('zones: grouping surrounds the selection, duplicating copies contents, deleting keeps them', () => {
  const base: GraphDocument = { nodes: [node('a', 0, 0), node('b', 400, 0)], edges: [wire('a', 'b')] };
  const box = zoneAround(base, selectNodes(['a', 'b']), boxesOf(base, definitions))!;
  const document = { ...base, annotations: [zone('z', box.x, box.y, box.width, box.height)] };
  assert.deepEqual(withZoneContents(document, selectAnnotations(['z'])).nodes, ['a', 'b']);
  const copy = duplicateItems(document, selectAnnotations(['z']));
  assert.equal(copy.document.nodes.length, 4);
  assert.equal(copy.document.edges.length, 2);
  assert.equal(copy.document.annotations?.length, 2);
  const removed = removeItems(document, selectAnnotations(['z']));
  assert.deepEqual([removed.nodes.length, removed.edges.length, removed.annotations?.length], [2, 1, 0]);
});

test('zones go down or right: detected from where things are, or chosen, and stable', () => {
  const stacked: GraphDocument = { nodes: [node('a', 20, 60), node('b', 30, 200), node('c', 25, 340)], edges: [wire('a', 'b'), wire('b', 'c')], annotations: [zone('z', 0, 0, 320, 480)] };
  assert.equal(detectDirection(stacked, 'z', boxesOf(stacked, definitions)), 'vertical');
  const down = tidy(stacked, definitions);
  assert.equal(new Set(down.nodes.map((item) => item.x)).size, 1);
  assert.ok(at(down, 'a').y < at(down, 'b').y && at(down, 'b').y < at(down, 'c').y);
  assertClear(down);
  assert.deepEqual(tidy(down, definitions), down);
  const chosen = tidy({ ...stacked, annotations: [{ ...stacked.annotations![0], direction: 'horizontal' } as GraphAnnotation] }, definitions);
  assert.equal(new Set(chosen.nodes.map((item) => item.y)).size, 1);
  assert.equal(detectDirection(chosen, 'z', boxesOf(chosen, definitions)), 'horizontal');
  const loose = tidy({ ...stacked, edges: [] }, definitions);
  assert.equal(new Set(loose.nodes.map((item) => item.x)).size, 1);
  assert.equal(detectDirection({ ...stacked, nodes: [stacked.nodes[0]] }, 'z', boxesOf(stacked, definitions)), null);
});

test('a vertical zone with branches, captions and separate groups never overlaps and is stable', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'alone'].map((id, index) => node(id, 20 + (index * 37) % 500, 60 + index * 90, id === 'e' ? 'k3' : 'k1'));
  const document: GraphDocument = { nodes, edges: [wire('a', 'e', 'p0'), wire('b', 'e', 'p1'), wire('c', 'e', 'p2'), wire('a', 'd'), wire('f', 'g')],
    annotations: [{ ...zone('z', 0, 0, 900, 900, 'Description'), direction: 'vertical' } as GraphAnnotation, text('t', 20, 40)] };
  const result = tidy(document, definitions);
  assertClear(result);
  for (const edge of document.edges) assert.ok(at(result, edge.from).y < at(result, edge.to).y);
  assert.deepEqual(tidy(result, definitions), result);
  const detected = { ...result, annotations: result.annotations!.map((item) => ({ ...item, direction: undefined })) as GraphAnnotation[] };
  assert.equal(detectDirection(detected, 'z', boxesOf(detected, definitions)), 'vertical');
});

test('lines keep both ends whatever their direction, and follow what they are beside', () => {
  for (const [a, b] of [[{ x: 0, y: 0 }, { x: 90, y: 40 }], [{ x: 0, y: 40 }, { x: 90, y: 0 }], [{ x: 5, y: 0 }, { x: 5, y: 40 }]]) {
    for (const box of [lineBox(a, b), lineBox(b, a)]) assert.deepEqual(lineEnds({ id: 'l', type: 'line', color: 'gray', text: '', stroke: 'solid', thickness: 2, ...box }), [a, b]);
  }
  const line = (id: string, x: number, y: number): GraphAnnotation => ({ id, type: 'line', x, y, width: 248, height: 0, color: 'red', text: '', stroke: 'dashed', thickness: 3 });
  const document: GraphDocument = { nodes: [node('a', 0, 0), node('b', 100, 300)], edges: [wire('a', 'b')], annotations: [line('l', 100, 290), line('left', -50, -20), zone('z', 2000, 0, 400, 300), line('in', 2050, 100)] };
  const result = tidy(document, definitions);
  assert.deepEqual([at(result, 'l').x - at(result, 'b').x, at(result, 'l').y - at(result, 'b').y], [0, -10]);
  assert.deepEqual([at(result, 'in').x - at(result, 'z').x, at(result, 'in').y - at(result, 'z').y], [50, 100]);
  assert.equal((at(result, 'z') as GraphAnnotation).width, 400);
  assert.deepEqual(tidy(result, definitions), result);
});

test('any two pins can face each other: rows and node heights are whole grid steps', () => {
  assert.equal(PIN_ROW % GRID, 0);
  for (const box of boxesOf({ nodes: [node('a', 0, 0), node('b', 0, 0, 'k2'), node('c', 0, 0, 'k3')], edges: [] }, definitions).values()) assert.equal(box.height % GRID, 0);
});

test('dragging a node straightens a wire within reach, even to a node off the grid', () => {
  const document = { nodes: [node('a', 0, 0), node('b', 400, 37, 'k3')], edges: [wire('a', 'b', 'p1')] };
  const pinY = (id: string, pin: string, side: 'in' | 'out', dy = 0) => { const item = at(document, id) as ReturnType<typeof node>; return pinPosition({ ...item, y: item.y + dy }, definitions.get(item.kind)!, pin, side).y; };
  const step = straightenStep(document, definitions, ['a'], 58, 6)!;
  assert.equal(pinY('a', 'p0', 'out', step), pinY('b', 'p1', 'in'));
  assert.equal(pinY('b', 'p1', 'in', straightenStep(document, definitions, ['b'], -58, 6)!), pinY('a', 'p0', 'out'));
  assert.equal(straightenStep(document, definitions, ['a'], 40, 6), null);
  assert.equal(straightenStep(document, definitions, ['a', 'b'], 61, 6), null);
});

test('copied items paste into another graph with their wires, under new ids', () => {
  const source: GraphDocument = { nodes: [node('a', 0, 0), node('b', 400, 0), node('c', 800, 0)], edges: [wire('a', 'b'), wire('b', 'c')], annotations: [text('t', 0, 200)] };
  const clip = copyItems(source, { nodes: ['a', 'b'], annotations: ['t'], edge: null })!;
  const { document, selection } = pasteItems({ nodes: [node('a', 5, 5)], edges: [] }, clip, { x: 32, y: 64 });
  assert.equal(document.nodes.length, 3);
  assert.equal(document.edges.length, 1);
  assert.deepEqual([document.edges[0].from, document.edges[0].to], selection.nodes);
  assert.deepEqual([at(document, selection.annotations[0]).x, at(document, selection.annotations[0]).y], [32, 264]);
  assert.equal(new Set(document.nodes.map((item) => item.id)).size, 3);
  assert.equal(copyItems(source, { nodes: [], annotations: [], edge: null }), null);
});
