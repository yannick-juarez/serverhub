import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Desktop, DesktopItem } from '../src/modules/desktop/desktop.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-desktop-test-'));
process.chdir(temporaryDirectory);
let closeDb: () => void;
let first: string;
let second: string;
let server: Server;
let origin: string;
let secret: string;

before(async () => {
  const environments = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  const actor = { username: 'admin', is_admin: true };
  const input = { name: 'Test', description: '', color: '#3b82f6', banner: null, apps: null };
  first = environments.createEnvironment(actor, input).id;
  second = environments.createEnvironment(actor, { ...input, name: 'Other' }).id;
  const users = await import('../src/modules/users/users.service');
  await users.createUser('alice', 'password', 'none');
  await users.createUser('bob', 'password', 'none');
  for (const environment of [first, second]) environments.addMember(actor, environment, 'alice', 'member');
  environments.addMember(actor, first, 'bob', 'member');
  secret = (await import('../src/config/env')).config.jwt.secret;
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { desktopRouter } = await import('../src/modules/desktop/desktop.routes');
  const app = express();
  app.use(express.json());
  app.use('/api/desktop', requireAuth, requireEnvironment, desktopRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/desktop`;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function request<T>(user: string, environment: string, route: string, method = 'GET', body?: unknown, expected = 200): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json', 'X-Environment-Id': environment,
      Authorization: `Bearer ${jwt.sign({ username: user, is_admin: false }, secret)}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { success: boolean; data: T; error?: string };
  assert.equal(response.status, expected, JSON.stringify(envelope));
  return envelope.data;
}

const shortcut = (overrides: Partial<DesktopItem> = {}): DesktopItem => ({
  id: 'a1', kind: 'link', label: 'Docs', target: 'https://example.com/docs', color: null, parentId: null,
  grid: { col: 0, row: 0 }, free: { x: 24, y: 24 }, ...overrides,
});

test('creates a first desktop per user and environment, and saves both layouts', async () => {
  const [initial] = await request<Desktop[]>('alice', first, '/');
  assert.equal(initial.name, 'Desktop');
  assert.deepEqual(initial.items, []);
  const items = [shortcut(), shortcut({ id: 'a2', kind: 'app', label: 'Notes', target: 'notes', grid: { col: 1, row: 0 }, free: { x: 140.4, y: 30 } }),
    shortcut({ id: 'a3', kind: 'folder', label: 'Logs', target: '/var/log', color: 'amber', grid: { col: 0, row: 1 } })];
  const saved = await request<Desktop>('alice', first, `/${initial.id}`, 'PUT', { name: 'Work', layout: 'free', iconSize: 'lg', items });
  assert.equal(saved.layout, 'free');
  assert.equal(saved.items[1].free.x, 140);
  assert.deepEqual((await request<Desktop[]>('alice', first, '/'))[0], saved);

  // Other users and other environments have their own desktops.
  const [bobs] = await request<Desktop[]>('bob', first, '/');
  assert.notEqual(bobs.id, saved.id);
  assert.deepEqual(bobs.items, []);
  await request('bob', first, `/${saved.id}`, 'PUT', { name: 'X', layout: 'grid', iconSize: 'md', items: [] }, 404);
  assert.deepEqual((await request<Desktop[]>('alice', second, '/'))[0].items, []);
});

test('rejects unsafe or malformed shortcuts', async () => {
  const [desktop] = await request<Desktop[]>('alice', first, '/');
  const save = (items: unknown[], expected = 400) =>
    request('alice', first, `/${desktop.id}`, 'PUT', { name: 'Work', layout: 'grid', iconSize: 'md', items }, expected);
  await save([shortcut({ target: 'javascript:alert(1)' })]);
  await save([shortcut({ kind: 'file', target: 'relative/path' })]);
  await save([shortcut({ kind: 'app', target: '../settings' })]);
  await save([shortcut({ kind: 'graph', target: '../x' })]);
  await save([shortcut({ kind: 'graph', target: 'aB3dE:globe' })]);
  await save([shortcut(), shortcut()]);
  await save([shortcut({ grid: { col: -1, row: 0 } })]);
  await save([shortcut({ color: 'not-a-color' })]);
  // Folders: only a desktop folder holds shortcuts, has no target, and never contains itself.
  await save([shortcut({ id: 'g1', kind: 'group', target: 'x' })]);
  await save([shortcut({ id: 'f1', kind: 'folder', target: '/srv' }), shortcut({ parentId: 'f1' })]);
  await save([shortcut({ id: 'g1', kind: 'group', target: '', parentId: 'g2' }), shortcut({ id: 'g2', kind: 'group', target: '', parentId: 'g1' })]);
  await save([shortcut({ parentId: 'missing' })]);
  assert.equal((await request<Desktop[]>('alice', first, '/'))[0].items.length, 3);
});

test('stores desktop folders and their contents', async () => {
  const [desktop] = await request<Desktop[]>('alice', first, '/');
  const items = [shortcut({ id: 'g1', kind: 'group', label: 'Tools', target: '' }), shortcut({ id: 'g2', kind: 'group', label: 'Inner', target: '', parentId: 'g1' }),
    shortcut({ parentId: 'g2' })];
  const saved = await request<Desktop>('alice', first, `/${desktop.id}`, 'PUT', { name: 'Work', layout: 'grid', iconSize: 'md', items });
  assert.deepEqual(saved.items.map((entry) => [entry.id, entry.parentId, entry.target]), [['g1', null, ''], ['g2', 'g1', ''], ['a1', 'g2', 'https://example.com/docs']]);
});

test('stores graphs, opened in Graph or in the app of their outputs', async () => {
  const [desktop] = await request<Desktop[]>('bob', first, '/');
  const targets = ['aB3dE', 'aB3dE:globe:out-1', 'aB3dE:globe:*'];
  const items = targets.map((target, index) => shortcut({ id: `g${index}`, kind: 'graph', label: 'Stores', target }));
  const saved = await request<Desktop>('bob', first, `/${desktop.id}`, 'PUT', { name: 'Work', layout: 'grid', iconSize: 'md', items });
  assert.deepEqual(saved.items.map((entry) => entry.target), targets);
});

test('creates several desktops and keeps at least one', async () => {
  const extra = await request<Desktop>('alice', second, '/', 'POST', { name: 'Media' }, 201);
  assert.equal(extra.layout, 'grid');
  const all = await request<Desktop[]>('alice', second, '/');
  assert.equal(all.length, 2);
  await request('alice', second, `/${extra.id}`, 'DELETE');
  const [last] = await request<Desktop[]>('alice', second, '/');
  await request('alice', second, `/${last.id}`, 'DELETE', undefined, 409);
});
