import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inCategory, pinAccepts, templates, textMatcher } from '../src/apps/graph/model';

test('locations template connects the database table to a typed locations output', () => {
  const template = templates.find((item) => item.id === 'locations');
  assert.ok(template);
  const document = template.build();
  assert.deepEqual(document.nodes.map((node) => node.kind), [
    'source.database', 'query.table', 'bind.location', 'output.locations',
  ]);
  assert.deepEqual(document.edges.map(({ from, fromPin, to, toPin }) => [from, fromPin, to, toPin]), [
    ['db', 'db', 'table', 'db'], ['table', 'rows', 'bind', 'rows'], ['bind', 'locations', 'out', 'locations'],
  ]);
  assert.equal(pinAccepts('table', 'locations'), true);
  assert.equal(pinAccepts('contacts', 'locations'), false);
  assert.equal(templates.some((item) => item.id === 'contacts-join'), false);
});

test('shop templates plug the ready Orders / Contacts outputs of Shopify and PrestaShop straight into the sync outputs', () => {
  for (const [id, source, output, pin] of [
    ['orders-prestashop', 'source.prestashop', 'output.orders', 'ready'], ['orders-shopify', 'source.shopify', 'output.orders', 'ready'],
    ['customers-prestashop', 'source.prestashop', 'output.contacts', 'contacts'], ['customers-shopify', 'source.shopify', 'output.contacts', 'contacts'],
  ] as const) {
    const document = templates.find((item) => item.id === id)!.build();
    assert.ok(document.nodes.some((node) => node.kind === source), id);
    const out = document.nodes.find((node) => node.kind === output)!;
    const edge = document.edges.find((item) => item.to === out.id)!;
    assert.equal(edge.fromPin, pin, id);
    assert.equal(document.nodes.some((node) => node.kind.startsWith('bind.')), false, `${id} needs no bind node`);
  }
  assert.equal(pinAccepts('orders', 'orders'), true);
  for (const id of ['orders-prestashop', 'orders-shopify']) {
    const document = templates.find((item) => item.id === id)!.build();
    const catalog = document.edges.find((item) => item.toPin === 'products')!;
    assert.deepEqual([document.nodes.find((node) => node.id === catalog.from)?.kind.split('.')[1], catalog.fromPin], ['products', 'ready'], `${id} plugs its catalog into the Orders output`);
  }
  assert.equal(pinAccepts('products', 'table'), false);
});

test('the timeline template joins events to their venues before the locations output', () => {
  const document = templates.find((item) => item.id === 'locations-timeline')!.build();
  assert.deepEqual(document.edges.filter((edge) => edge.to === 'time').map((edge) => [edge.from, edge.toPin]), [['events', 'events'], ['bind', 'locations']]);
  assert.ok(document.edges.some((edge) => edge.from === 'time' && edge.to === 'out'));
});

test('the events template feeds one table to Planning and to the Globe timeline', () => {
  const document = templates.find((item) => item.id === 'events-planning-globe')!.build();
  assert.deepEqual(document.edges.filter((edge) => edge.from === 'table').map((edge) => edge.to), ['event', 'location']);
  assert.deepEqual(document.nodes.filter((node) => node.kind.startsWith('output.')).map((node) => node.kind), ['output.events', 'output.locations']);
  assert.deepEqual(Object.keys(document.nodes.find((node) => node.id === 'location')!.config.bindings as object), ['start', 'end']);
});

test('the welcome search matches every word without accents, and categories cover graph outputs', () => {
  assert.equal(textMatcher('evenements  PARIS')('Événements', 'à Paris'), true);
  assert.equal(textMatcher('paris lyon')('Paris'), false);
  assert.equal(textMatcher(' ')('anything'), true);
  assert.equal(inCategory('planning', ['locations', 'events']), true);
  assert.equal(inCategory('mail', ['events']), false);
  assert.equal(inCategory('all', []), true);
});
