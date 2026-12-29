import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const directory = mkdtempSync(path.join(tmpdir(), 'serverhub-access-test-'));
process.chdir(directory);
let closeDb: () => void;
let server: Server;
let origin: string;
let sign: (username: string, isAdmin?: boolean) => string;
let users: typeof import('../src/modules/users/users.service');
let auth: typeof import('../src/modules/auth/auth.service');
let adminPassword: string;

const FILES: Record<string, string> = {
  'index.html': 'PUBLIC PAGE', 'app.html': 'PLATFORM PAGE',
  'assets/site.js': 'site', 'assets/shared.js': 'shared', 'assets/landing.js': 'landing', 'assets/shot.webp': 'shot',
  'assets/app.js': 'SECRET', 'assets/globe.js': 'SECRET', 'dossiers/crash/content.json': 'SECRET',
  'samples/video/plane.mp4': 'SECRET', 'cesium/Cesium.js': 'SECRET',
  '.vite/manifest.json': JSON.stringify({
    'index.html': { file: 'assets/site.js', imports: ['_shared.js'], dynamicImports: ['landing.tsx'] },
    '_shared.js': { file: 'assets/shared.js' },
    'landing.tsx': { file: 'assets/landing.js', imports: ['index.html'], assets: ['assets/shot.webp'] },
    'app.html': { file: 'assets/app.js', imports: ['_shared.js'], dynamicImports: ['globe.tsx'] },
    'globe.tsx': { file: 'assets/globe.js' },
  }),
};
const PRIVATE_FILES = Object.keys(FILES).filter((file) => FILES[file] === 'SECRET').map((file) => `/${file}`);

before(async () => {
  const dist = path.join(directory, 'dist');
  for (const [file, content] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(dist, file)), { recursive: true });
    writeFileSync(path.join(dist, file), content);
  }
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  users = await import('../src/modules/users/users.service');
  auth = await import('../src/modules/auth/auth.service');
  for (const name of ['alice', 'bob', 'carol']) await users.createUser(name, 'password', 'none');
  const { config } = await import('../src/config/env');
  adminPassword = config.admin.password;
  sign = (username, is_admin = false) => jwt.sign({ username, is_admin }, config.jwt.secret);
  const { router } = await import('../src/routes');
  const { serveFrontend } = await import('../src/middleware/frontend');
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(serveFrontend(dist));
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  closeDb();
  process.chdir(originalCwd);
  rmSync(directory, { recursive: true, force: true });
});

const get = (url: string, { token, html = false }: { token?: string; html?: boolean } = {}) => fetch(origin + url, {
  redirect: 'manual',
  headers: { Accept: html ? 'text/html,*/*' : '*/*', ...(token === undefined ? {} : { Cookie: `user=x; token=${token}` }) },
});

test('the public pages and the files they load need no session', async () => {
  for (const url of ['/landing', '/login']) assert.equal(await (await get(url, { html: true })).text(), 'PUBLIC PAGE');
  for (const url of ['/assets/site.js', '/assets/shared.js', '/assets/landing.js', '/assets/shot.webp']) {
    const response = await get(url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('cache-control') ?? '', /^public.*immutable/);
  }
});

test('without a valid session, private files look like missing ones', async () => {
  const expired = jwt.sign({ username: 'alice', exp: 1 }, (await import('../src/config/env')).config.jwt.secret);
  const forged = jwt.sign({ username: 'admin', is_admin: true }, 'another secret');
  const unsigned = jwt.sign({ username: 'admin', is_admin: true }, '', { algorithm: 'none' });
  for (const token of [undefined, '', 'nonsense', '%E0%A4%A', expired, forged, unsigned]) {
    for (const url of [...PRIVATE_FILES, '/app.html', '/index.html', '/.vite/manifest.json', '/assets/missing.js',
      '/assets/%61pp.js', '//assets/app.js', '/assets/site.js/%2e%2e/app.js', '/ASSETS/app.js']) {
      const response = await get(url, { token });
      assert.equal(response.status, 404, `${url} with ${token}`);
      assert.equal(await response.text(), 'Not found');
    }
  }
});

test('without a session, pages lead to the landing page or the login', async () => {
  const location = async (url: string) => {
    const response = await get(url, { html: true });
    assert.equal(response.status, 302, url);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    return response.headers.get('location');
  };
  assert.equal(await location('/'), '/landing');
  assert.equal(await location('/?shop=a&hmac=b'), '/landing?shop=a&hmac=b');
  for (const url of ['/globe', '/settings/users', '/app.html', '/dossiers/crash/content.json', '/nowhere']) {
    assert.equal(await location(url), '/login', url);
  }
});

test('an invitation link opens with or without a session', async () => {
  assert.equal(await (await get('/invite/abc-_123', { html: true })).text(), 'PUBLIC PAGE');
  assert.equal(await (await get('/invite/abc-_123', { html: true, token: sign('alice') })).text(), 'PLATFORM PAGE');
  assert.equal((await get('/invite/abc/other', { html: true })).headers.get('location'), '/login');
});

test('a session opens the platform and its files', async () => {
  const token = sign('alice');
  for (const url of ['/', '/globe', '/settings/users']) {
    const response = await get(url, { token, html: true });
    assert.equal(await response.text(), 'PLATFORM PAGE', url);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  }
  for (const url of PRIVATE_FILES) {
    const response = await get(url, { token });
    assert.equal(await response.text(), 'SECRET', url);
    assert.match(response.headers.get('cache-control') ?? '', /^private/);
  }
});

test('the API refuses everything but its public routes, known or not, and never takes the cookie', async () => {
  const { router } = await import('../src/routes');
  const mounts = (router.stack as unknown as { regexp: RegExp }[])
    .map((layer) => /^\^((?:\\\/[\w-]+)+)/.exec(layer.regexp.source)?.[1].replace(/\\/g, '')).filter((item): item is string => Boolean(item));
  assert.ok(mounts.length > 30, `${mounts.length} mounts found`);
  for (const url of [...mounts, '/unknown', '/auth/me', '/AUTH/ME', '/assets/bindings']) {
    if (['/media/stream', '/shopify-oauth', '/graph-photos', '/assets/f'].includes(url)) continue;
    assert.equal((await get(`/api${url}`)).status, 401, url);
    assert.equal((await get(`/api${url}`, { token: sign('admin', true) })).status, 401, `${url} with the cookie`);
  }
  // Reached without a session, then refused for lack of a valid signature or password.
  assert.notEqual((await get('/api/media/stream?ticket=bad')).status, 200);
  assert.equal((await get('/api/graph-photos/bad.bad')).status, 404);
  assert.equal((await fetch(`${origin}/api/auth/login`, { method: 'POST' })).status, 400);
});

test('the server itself (nginx, build and install scripts) is out of reach, even for administrators', async () => {
  const headers = { Authorization: `Bearer ${sign('admin', true)}` };
  assert.equal((await fetch(`${origin}/api/auth/me`, { headers })).status, 200);
  assert.equal((await fetch(`${origin}/api/system/settings`, { headers })).status, 404);
  for (const url of ['/system/build', '/system/install', '/system/domains/apply']) {
    assert.equal((await fetch(`${origin}/api${url}`, { method: 'POST', headers })).status, 404, url);
  }
});

test('deactivating, deleting or demoting an account applies to its open sessions', async () => {
  const me = async (token: string) => {
    const response = await fetch(`${origin}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    return response.ok ? (await response.json() as { data: { is_admin: boolean } }).data : response.status;
  };
  const bob = sign('bob');
  assert.deepEqual(await me(bob), { username: 'bob', is_admin: false });
  await users.updateUserStatus('bob', false, 'admin');
  assert.equal(await me(bob), 401);
  assert.equal((await get('/assets/app.js', { token: bob })).status, 404);

  assert.deepEqual(await me(sign('carol', true)), { username: 'carol', is_admin: false }, 'the role comes from the account, not the token');
  await users.deleteUser('carol');
  assert.equal(await me(sign('carol')), 401);
});

test('once the administrator password is changed, the one of .env stops working', async () => {
  assert.ok(await auth.login('admin', adminPassword));
  await users.updateUserPassword('admin', 'a new password');
  assert.equal(await auth.login('admin', adminPassword), null);
  assert.ok(await auth.login('admin', 'a new password'));
});
