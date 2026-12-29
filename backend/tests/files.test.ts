import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-files-test-')));
const assetsDir = path.join(temporaryDirectory, 'storage', 'assets');
const outside = path.join(temporaryDirectory, 'outside');
mkdirSync(assetsDir, { recursive: true });
mkdirSync(outside);
writeFileSync(path.join(outside, 'secret.txt'), 'secret');
writeFileSync(path.join(assetsDir, 'example.txt'), 'hello');
process.chdir(temporaryDirectory);

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
let common: string;
/** Two environments without server access, like those of customers. */
const own: string[] = [];

before(async () => {
  const { filesRouter } = await import('../src/modules/files/files.routes');
  const { assetFilesRouter, assetsRouter } = await import('../src/modules/assets/assets.routes');
  const { mediaFilesTicketRouter } = await import('../src/modules/media/media.routes');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const environments = await import('../src/modules/environments/environments.service');
  const { getDb } = await import('../src/modules/storage/db');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  common = environments.getPrimaryEnvironmentId();
  for (const name of ['One', 'Two']) {
    const { id } = environments.createEnvironment({ username: 'admin', is_admin: true }, { name, description: '', color: '#3b82f6', banner: null, apps: null });
    getDb().prepare('UPDATE environments SET server_access = 0 WHERE id = ?').run(id);
    own.push(id);
  }
  const app = express();
  app.use(express.json());
  app.use('/files', filesRouter);
  app.use('/assets/f', assetFilesRouter);
  app.use('/assets', requireAuth, requireEnvironment, assetsRouter);
  app.use('/ticket', requireAuth, requireEnvironment, mediaFilesTicketRouter);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  console.error = () => undefined;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

type Reply<T> = { status: number; data: T; error: string };
async function call<T = unknown>(method: string, route: string, body?: unknown, environment = common): Promise<Reply<T>> {
  const response = await fetch(`${origin}${route}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { Authorization: `Bearer ${jwt.sign({ username: 'admin', is_admin: true }, secret)}`, 'Content-Type': 'application/json', 'X-Environment-Id': environment },
  });
  const payload = await response.json() as { data: T; error?: string };
  return { status: response.status, data: payload.data, error: payload.error ?? '' };
}
type Entry = { name: string; path: string; linkTarget?: string };
const list = (target?: string, environment?: string) => call<Entry[]>('GET', `/files${target === undefined ? '' : `?${new URLSearchParams({ path: target })}`}`, undefined, environment);

/** Ways to name something of the server that is not in Assets. */
const OUTSIDE = ['..', '/etc', '/etc/passwd', '/var/www', '/root', '/assets/..', '/assets/../..', '/assets/../../outside', '/assets/../app.db', 'x/../../..', '/assets2', '/assets\\..\\..', outside, path.dirname(assetsDir)];

test('Files opens on Assets and reaches nothing else of the server, even for an administrator', async () => {
  const opened = await list();
  assert.deepEqual(opened.data.map((entry) => entry.path), ['/assets/example.txt']);
  for (const same of ['/assets', '/', '/assets/', assetsDir]) assert.deepEqual((await list(same)).data, opened.data, same);
  for (const target of OUTSIDE) {
    const denied = await list(target);
    assert.equal(denied.status, 403, target);
    assert.ok(!denied.error.includes(temporaryDirectory), 'no real path in the message');
  }
  // "~" was the home of the account running the server.
  for (const home of ['~', '~/.ssh']) assert.equal((await list(home)).status, 404);
  const missing = await list('/assets/nope');
  assert.deepEqual([missing.status, missing.error], [404, 'This file or folder no longer exists.']);
});

test('no operation leaves Assets', async () => {
  const target = path.join(outside, 'secret.txt');
  for (const input of [target, '/assets/../../outside/secret.txt']) {
    const query = new URLSearchParams({ path: input });
    const attempts: [string, string, unknown?][] = [
      ['GET', `/files/read?${query}`], ['GET', `/files/download?${query}`], ['DELETE', `/files?${query}`],
      ['PUT', '/files/write', { path: input, content: 'x' }], ['DELETE', '/files/batch', { paths: [input] }],
      ['PATCH', '/files/rename', { path: input, newName: 'y' }], ['POST', '/files/duplicate', { path: input }], ['POST', '/files/mkdir', { path: `${input}-folder` }],
      ['PATCH', '/files/permissions', { path: input, permissions: '777' }], ['PATCH', '/files/permissions/batch', { paths: [input], permissions: '777' }],
      ['POST', '/files/compress', { paths: [input] }], ['POST', '/files/archive/download', { paths: [input] }],
      ['POST', '/files/remote', { path: path.dirname(input), url: 'https://example.com/a.txt' }], ['POST', '/ticket', { path: input }],
    ];
    for (const [method, route, body] of attempts) assert.equal((await call(method, route, body)).status, 403, `${method} ${route} ${input}`);
  }
  assert.equal(readFileSync(target, 'utf8'), 'secret');
  // Assets itself is not an entry one can delete, rename or archive (its archive would hold the other environments).
  for (const [method, route, body] of [['DELETE', '/files?path=/assets'], ['DELETE', '/files?path=/'], ['PATCH', '/files/rename', { path: '/assets', newName: 'y' }],
    ['POST', '/files/compress', { paths: ['/assets'] }], ['GET', '/files/download?path=/assets']] as [string, string, unknown?][]) {
    assert.equal((await call(method, route, body)).status, 403, `${method} ${route}`);
  }
  for (const newName of ['../up.txt', 'a/b', '..', '.', ' ']) assert.equal((await call('PATCH', '/files/rename', { path: '/assets/example.txt', newName })).status, 400, newName);
});

test('an environment without server access has Assets of its own', async () => {
  const [one, two] = own;
  assert.deepEqual((await list('/assets', one)).data, [], 'not the common Assets');
  assert.equal((await call('PUT', '/files/write', { path: '/assets/mine.txt', content: 'one' }, one)).status, 200);
  assert.deepEqual((await list('/assets', one)).data.map((entry) => entry.path), ['/assets/mine.txt']);
  assert.deepEqual((await list('/assets', two)).data, []);
  assert.ok(existsSync(path.join(assetsDir, 'environments', one, 'mine.txt')));
  for (const target of [path.join(assetsDir, 'environments', one), `/assets/../${one}/mine.txt`, assetsDir]) assert.equal((await list(target, two)).status, 403, target);
  // Nor does the common Assets show them.
  assert.ok(!(await list('/assets')).data.some((entry) => entry.name === 'environments'));
  for (const target of ['/assets/environments', `/assets/environments/${one}`, path.join(assetsDir, 'environments')]) assert.equal((await list(target)).status, 403, target);

  type Assets = { assets: { path: string; url: string }[] };
  const mine = (await call<Assets>('GET', '/assets', undefined, one)).data.assets;
  assert.deepEqual(mine.map((asset) => asset.path), ['mine.txt']);
  assert.equal(await (await fetch(`${origin}${mine[0].url.replace('/api', '')}`)).text(), 'one');
  const shared = (await call<Assets>('GET', '/assets')).data.assets;
  assert.deepEqual(shared.map((asset) => asset.path), ['example.txt']);
  // The link of a file at the root of the common Assets is signed for that whole folder: not for the others inside.
  const token = shared[0].url.split('/')[4];
  assert.equal((await fetch(`${origin}/assets/f/${token}/environments/${one}/mine.txt`)).status, 404);
  assert.equal((await call('POST', '/assets/bindings', { asset: 'mine.txt' }, one)).status, 403, 'bindings are for the common Assets');
});

test('the Assets of an environment without server access are limited', async () => {
  const { checkAssetsSpace } = await import('../src/modules/files/files.service');
  await checkAssetsSpace(own[0], 1000);
  await assert.rejects(checkAssetsSpace(own[0], 2 * 1024 ** 3), { statusCode: 507 });
  await checkAssetsSpace(common, 2 * 1024 ** 3);
});

test('links lead to a folder of Sources or nowhere, and deleting can remove the original too', async () => {
  mkdirSync(path.join(assetsDir, 'images'));
  mkdirSync(path.join(assetsDir, 'picked'));
  for (const name of ['a.jpg', 'b.jpg']) {
    writeFileSync(path.join(assetsDir, 'images', name), name);
    symlinkSync(path.join(assetsDir, 'images', name), path.join(assetsDir, 'picked', name));
  }
  symlinkSync(path.join(outside, 'secret.txt'), path.join(assetsDir, 'picked', 'z.txt'));
  symlinkSync(outside, path.join(assetsDir, 'escape'));
  const listed = (await list('/assets/picked')).data;
  assert.deepEqual(listed.map((entry) => entry.linkTarget), ['/assets/images/a.jpg', '/assets/images/b.jpg', 'secret.txt']);
  assert.equal((await call('GET', '/files/read?path=/assets/picked/z.txt')).status, 403);
  assert.equal((await list('/assets/escape')).status, 403);

  // A folder a platform administrator registered may be read through the links graphs make.
  const { createLocalFolder } = await import('../src/modules/connections/local-folders');
  await assert.rejects(createLocalFolder(common, { name: 'Outside', path: outside }, { isAdmin: false }), { statusCode: 403 });
  await assert.rejects(createLocalFolder(own[0], { name: 'Outside', path: outside }, { isAdmin: true }), { statusCode: 403 });
  await createLocalFolder(common, { name: 'Outside', path: outside }, { isAdmin: true });
  assert.equal((await call<{ content: string }>('GET', '/files/read?path=/assets/picked/z.txt')).data.content, 'secret');

  assert.equal((await call('DELETE', '/files?path=/assets/picked/a.jpg')).status, 200);
  assert.ok(lstatSync(path.join(assetsDir, 'images', 'a.jpg')).isFile(), 'a plain delete keeps the original');
  assert.equal((await call('DELETE', '/files/batch', { paths: ['/assets/picked/b.jpg'], originals: true })).status, 200);
  assert.equal(existsSync(path.join(assetsDir, 'images', 'b.jpg')), false);
  assert.equal((await call('DELETE', '/files/batch', { paths: ['/assets/picked/z.txt'], originals: true })).status, 403);
  assert.ok(existsSync(path.join(outside, 'secret.txt')), 'originals outside Assets are never deleted');
  assert.equal((await call('DELETE', '/files?path=/assets/escape')).status, 200, 'the link itself can go');
  assert.ok(existsSync(outside));
});

test('files are renamed without overwriting, duplicated and archived; a name is never an option of tar', async () => {
  writeFileSync(path.join(assetsDir, '--checkpoint-action=exec=touch pwned'), 'x');
  writeFileSync(path.join(assetsDir, '--checkpoint=1'), 'x');
  const archived = await call<{ archivePath: string }>('POST', '/files/compress', { paths: ['/assets/--checkpoint=1', '/assets/--checkpoint-action=exec=touch pwned', '/assets/example.txt'], archiveName: 'all' });
  assert.deepEqual([archived.status, archived.data.archivePath], [200, '/assets/all.tar.gz']);
  assert.ok(!existsSync(path.join(temporaryDirectory, 'pwned')) && !existsSync(path.join(assetsDir, 'pwned')));
  assert.equal((await call<{ path: string }>('POST', '/files/duplicate', { path: '/assets/example.txt' })).data.path, '/assets/example copy.txt');
  assert.equal((await call('PATCH', '/files/rename', { path: '/assets/example copy.txt', newName: 'example.txt' })).status, 409);
  assert.equal((await call('PATCH', '/files/rename', { path: '/assets/example copy.txt', newName: 'renamed.txt' })).status, 200);
  assert.equal(readFileSync(path.join(assetsDir, 'renamed.txt'), 'utf8'), 'hello');
});
