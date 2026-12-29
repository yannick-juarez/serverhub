import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import type { OrbitItem } from '../src/apps/globe/components/OrbitObjects';

// Through Vite: the module reads import.meta.env (the API's address).
const vite = await createServer({ configFile: false, logLevel: 'silent', server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true }, appType: 'custom' });
after(() => vite.close());
const { orbitAttachments } = await vite.ssrLoadModule('/src/apps/globe/attachments.ts') as typeof import('../src/apps/globe/attachments');

const item = (name: string, model: string, modelMax = 64, modelTriangles: number | null = 1000) =>
  ({ id: `g:n|${name}`, row: { name, model, modelMax, modelTriangles, modelUrl: `/api/assets/f/t/${model}` } }) as unknown as OrbitItem;
const many = (count: number, model: string, max?: number, triangles?: number) => Array.from({ length: count }, (_, index) => item(`${model}-${index}`, model, max, triangles));
const plan = (items: OrbitItem[], active: string | null = null, tracked: string[] = []) => {
  const { shown, limited } = orbitAttachments([], items, active, new Set(tracked));
  return { shown: shown.map((entry) => entry.item.row.name), limited: limited.map((entry) => [entry.name, entry.count]) };
};

test('a model above its maximum is drawn on the active object only; the others keep theirs', () => {
  const items = [...many(11_000, 'starlink'), item('ISS', 'iss')];
  assert.deepEqual(plan(items), { shown: ['ISS'], limited: [['starlink', 11_000]] });
  assert.deepEqual(plan(items, 'g:n|starlink-7').shown, ['ISS', 'starlink-7']);
  // A tracked object draws its own model: never twice, even when active.
  assert.deepEqual(plan(items, 'g:n|starlink-7', ['g:n|starlink-7']).shown, ['ISS']);
  // Filtered down to the maximum, every model comes back.
  assert.deepEqual([plan(many(64, 'starlink')).shown.length, plan(many(65, 'starlink')).shown.length], [64, 0]);
});

test('the triangles and instances of the whole scene are limited, the rarest models first', () => {
  assert.deepEqual(plan([...many(60, 'heavy', 64, 40_000), item('ISS', 'iss')]), { shown: ['ISS'], limited: [['heavy', 60]] });
  const two = plan([...many(120, 'a', 200), ...many(100, 'b', 200)]);
  assert.deepEqual([two.shown.length, two.limited], [100, [['a', 120]]]);
});
