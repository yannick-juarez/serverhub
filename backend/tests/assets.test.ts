import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-assets-test-')));
const outside = path.join(temporaryDirectory, 'outside');
mkdirSync(outside);
writeFileSync(path.join(outside, 'secret.txt'), 'secret');
process.chdir(temporaryDirectory);
const assetsDir = path.join(temporaryDirectory, 'storage', 'assets');

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;

before(async () => {
  const { filesRouter } = await import('../src/modules/files/files.routes');
  const { assetFilesRouter, assetsRouter } = await import('../src/modules/assets/assets.routes');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  const app = express();
  app.use(express.json());
  app.use('/api/files', filesRouter);
  app.use('/api/assets/f', assetFilesRouter);
  app.use('/api/assets', requireAuth, requireEnvironment, assetsRouter);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

const auth = () => ({ Authorization: `Bearer ${jwt.sign({ username: 'admin', is_admin: true }, secret)}` });

async function upload(folder: string, files: [string, string][]) {
  const form = new FormData();
  for (const [name, content] of files) form.append('files', new Blob([content]), name);
  const response = await fetch(`${origin}/api/files/upload?${new URLSearchParams({ path: folder })}`, { method: 'POST', headers: auth(), body: form });
  return { status: response.status, body: await response.json() as { success: boolean; data?: { paths: string[] }; error?: string } };
}

test('uploads go to Assets, under paths that do not show the server, and never overwrite', async () => {
  const root = await fetch(`${origin}/api/files/root`, { headers: auth() }).then((response) => response.json()) as { data: { root: string; assets: string } };
  assert.deepEqual([root.data.root, root.data.assets], ['/assets', '/assets']);
  assert.ok(existsSync(assetsDir), 'created on first use');

  mkdirSync(path.join(assetsDir, 'models', 'iss'), { recursive: true });
  const first = await upload('/assets/models/iss', [['iss.gltf', '{"buffers":[{"uri":"iss.bin"}]}'], ['iss.bin', 'BIN']]);
  assert.equal(first.status, 200, first.body.error);
  const again = await upload(path.join(assetsDir, 'models', 'iss'), [['iss.gltf', 'second']]);
  assert.deepEqual(again.body.data?.paths, ['/assets/models/iss/iss-2.gltf'], 'the absolute path of an earlier version still works');
  assert.equal(readFileSync(path.join(assetsDir, 'models', 'iss', 'iss.gltf'), 'utf8'), '{"buffers":[{"uri":"iss.bin"}]}');

  // Names lose any folder part; outside Assets is refused.
  const odd = await upload(assetsDir, [['../../évasion.png', 'PNG'], ['.hidden', 'x']]);
  assert.deepEqual(odd.body.data?.paths.map((item) => path.basename(item)), ['évasion.png', 'hidden']);
  const denied = await upload(outside, [['x.txt', 'x']]);
  assert.equal(denied.status, 403);
  assert.ok(!existsSync(path.join(outside, 'x.txt')));
  // A symlink inside Assets pointing outside is not a way out.
  symlinkSync(outside, path.join(assetsDir, 'escape'));
  assert.equal((await upload(path.join(assetsDir, 'escape'), [['y.txt', 'y']])).status, 403);
  assert.ok(!existsSync(path.join(outside, 'y.txt')));
});

test('assets are listed by kind with links loaded without a session, confined to their folder', async () => {
  const unauthenticated = await fetch(`${origin}/api/assets`);
  assert.equal(unauthenticated.status, 401);
  type List = { data: { assets: { path: string; kind: string; url: string }[] } };
  const all = await fetch(`${origin}/api/assets`, { headers: auth() }).then((response) => response.json()) as List;
  assert.deepEqual(all.data.assets.map((asset) => asset.path).sort(), ['hidden', 'models/iss/iss-2.gltf', 'models/iss/iss.gltf', 'évasion.png'].sort(),
    'model parts (.bin) are not listed; symlinked folders are not followed');
  const models = await fetch(`${origin}/api/assets?kind=model`, { headers: auth() }).then((response) => response.json()) as List;
  assert.deepEqual(models.data.assets.map((asset) => asset.kind), ['model', 'model']);
  assert.equal((await fetch(`${origin}/api/assets?kind=bogus`, { headers: auth() })).status, 400);

  const gltf = models.data.assets.find((asset) => asset.path === 'models/iss/iss.gltf')!;
  const model = await fetch(`${origin}${gltf.url}`);
  assert.equal(model.status, 200);
  assert.equal(await model.text(), '{"buffers":[{"uri":"iss.bin"}]}');
  // The .bin it names resolves next to it, under the same signed folder.
  const bin = await fetch(`${origin}${gltf.url.replace(/[^/]+$/, 'iss.bin')}`);
  assert.equal(await bin.text(), 'BIN');
  const image = all.data.assets.find((asset) => asset.path === 'évasion.png')!;
  assert.equal((await fetch(`${origin}${image.url}`)).status, 200);

  const token = gltf.url.split('/')[4];
  for (const forged of [
    `/api/assets/f/${token}/..%2F..%2F..%2Fouside%2Fsecret.txt`,
    `/api/assets/f/${token}/%2E%2E/%2E%2E/%2E%2E/outside/secret.txt`,
    `/api/assets/f/${token.slice(0, -2)}xx/iss.gltf`,
    `/api/assets/f/${image.url.split('/')[4]}/escape/secret.txt`,
  ]) {
    const response = await fetch(`${origin}${forged}`);
    assert.equal(response.status, 404, forged);
  }
});

test('where clauses: text without case, numbers by value, lists, patterns, all / any', async () => {
  const { rowMatches, readWhere } = await import('../src/modules/assets/assets.bindings');
  const iss = { name: 'ISS (ZARYA)', noradId: '25544', cosparId: '1998-067A' };
  const module = { name: 'ISS (NAUKA)', noradId: '49044', cosparId: '2021-066A' };
  const dragon = { name: 'CREW DRAGON 13', noradId: '100882' };
  const where = (match: 'all' | 'any', ...conditions: [string, string, string][]) =>
    readWhere({ match, conditions: conditions.map(([column, operator, value]) => ({ column, operator, value })) });
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('all', ['noradId', 'equals', '025544']))), [true, false, false]);
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('all', ['name', 'contains', 'dragon']))), [false, false, true]);
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('all', ['name', 'starts-with', 'iss (']))), [true, true, false]);
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('all', ['name', 'like', 'iss (*']))), [true, true, false]);
  assert.equal(rowMatches(iss, where('all', ['name', 'like', 'iss'])), false, 'without * the whole text must be equal');
  assert.equal(rowMatches({ name: 'A.B' }, where('all', ['name', 'like', 'a.?'])), true);
  assert.equal(rowMatches({ name: 'AxB' }, where('all', ['name', 'like', 'a.?'])), false);
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('all', ['noradId', 'in', '25544, 100882']))), [true, false, true]);
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('all', ['name', 'matches', '^ISS \\((ZARYA|UNITY)\\)$']))), [true, false, false]);
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('any', ['name', 'contains', 'dragon'], ['noradId', 'equals', '25544']))), [true, false, true]);
  assert.deepEqual([iss, module, dragon].map((row) => rowMatches(row, where('all', ['name', 'starts-with', 'ISS'], ['noradId', 'not-equals', '25544']))), [false, true, false]);
  assert.equal(rowMatches(iss, where('all')), true, 'no condition joins every row');
  assert.throws(() => where('all', ['name', 'matches', '(']), /invalid regular expression/);
  assert.throws(() => where('all', ['', 'equals', 'x']), /choose a column/);
  assert.throws(() => readWhere({ match: 'some' }), /match must be/);
});

test('asset bindings: models and images join data; other files, unknown targets and missing assets are handled', async () => {
  type Binding = { id: string; asset: string; url: string | null; missing: boolean; kind: string; size: number; conditions: unknown[] };
  const call = async (method: string, url: string, body?: unknown) => {
    const response = await fetch(`${origin}/api/assets${url}`, { method, headers: { ...auth(), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() as { success: boolean; data?: unknown; error?: string } };
  };
  const dragon = { asset: 'models/iss/iss.gltf', target: 'orbits', match: 'all', conditions: [{ column: 'name', operator: 'contains', value: 'DRAGON' }] };
  const created = await call('POST', '/bindings', dragon);
  assert.equal(created.status, 201, created.body.error);
  const binding = created.body.data as Binding;
  assert.equal(binding.kind, 'model');
  assert.equal(binding.missing, false);
  assert.ok(binding.url?.startsWith('/api/assets/f/'));
  assert.equal((await fetch(`${origin}${binding.url}`)).status, 200);
  assert.equal(binding.size, 48, 'models are drawn at least 48 px by default');

  assert.equal((await call('POST', '/bindings', { ...dragon, asset: '../outside/secret.txt' })).status, 400);
  assert.equal((await call('POST', '/bindings', { ...dragon, asset: 'hidden' })).status, 400, 'only models and images');
  assert.equal((await call('POST', '/bindings', { ...dragon, asset: 'models/nope.glb' })).status, 404);
  assert.equal((await call('POST', '/bindings', { ...dragon, target: 'ships' })).status, 400);
  assert.equal((await call('POST', '/bindings', { ...dragon, graphId: 'g1' })).status, 400, 'graphId needs nodeId');

  const updated = await call('PUT', `/bindings/${binding.id}`, { conditions: [{ column: 'noradId', operator: 'equals', value: '25544' }], size: 64 });
  assert.equal(updated.status, 200, updated.body.error);
  assert.equal((updated.body.data as Binding).size, 64);
  const image = await call('POST', '/bindings', { asset: 'évasion.png', target: 'locations', conditions: [] });
  assert.equal(image.status, 201, image.body.error);

  const forAsset = await call('GET', `/bindings?asset=${encodeURIComponent('models/iss/iss.gltf')}`);
  assert.deepEqual((forAsset.body.data as Binding[]).map((item) => item.id), [binding.id]);
  // A moved or deleted asset keeps its binding, marked missing, without a link.
  rmSync(path.join(assetsDir, 'évasion.png'));
  const all = (await call('GET', '/bindings')).body.data as Binding[];
  assert.deepEqual(all.map((item) => [item.asset, item.missing, item.url === null]), [['models/iss/iss.gltf', false, false], ['évasion.png', true, true]]);

  assert.equal((await call('DELETE', `/bindings/${binding.id}`)).status, 200);
  assert.equal((await call('DELETE', `/bindings/${binding.id}`)).status, 404);
  assert.equal((await call('GET', '/bindings')).body.data && ((await call('GET', '/bindings')).body.data as Binding[]).length, 1);
  assert.ok(existsSync(path.join(temporaryDirectory, 'storage', 'asset-bindings.json')));
});
