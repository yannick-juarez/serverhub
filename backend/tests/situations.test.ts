import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-situations-test-'));
process.chdir(temporaryDirectory);
let service: typeof import('../src/modules/situations/situations.service');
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
  service = await import('../src/modules/situations/situations.service');
  await (await import('../src/modules/users/users.service')).createUser('member', 'password', 'none');
  environments.addMember(actor, first, 'member', 'member');
  secret = (await import('../src/config/env')).config.jwt.secret;
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment, requireEnvironmentApp } = await import('../src/middleware/environment');
  const { situationsRouter } = await import('../src/modules/situations/situations.routes');
  const app = express();
  app.use(express.json());
  app.use('/api/situations', requireAuth, requireEnvironment, requireEnvironmentApp('situations'), situationsRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/situations`;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});
const replacement = { label: 'Merged', color: 'blue' as const, closed: false };

test('merges tags transactionally, deduplicates tickets, and isolates environments', () => {
  const original = service.list(first);
  assert.equal(original.situations.length, 10);
  const before = original.situations.find((s) => s.id === 'SIT-001')!;
  assert.ok(before.tags.includes('Database') && before.tags.includes('Infrastructure'));
  assert.throws(() => service.remove(first, 'tag', 'Database'), /replacement/i);
  assert.deepEqual(service.list(first), original);
  const merged = service.remove(first, 'tag', 'Database', 'Infrastructure');
  const after = merged.situations.find((s) => s.id === 'SIT-001')!;
  assert.equal(after.tags.filter((tag) => tag === 'Infrastructure').length, 1);
  assert.ok(!merged.tags.some((tag) => tag.id === 'Database'));
  assert.deepEqual(service.list(second), original);
  closeDb();
  assert.deepEqual(service.list(first), merged);
});

test('creates replacement atomically and updates priority and status references', () => {
  const before = service.list(first);
  assert.throws(() => service.remove(first, 'priority', 'critical', undefined, { ...replacement, label: 'high' }), /already exists/i);
  assert.deepEqual(service.list(first), before);
  const merged = service.remove(first, 'priority', 'critical', undefined, replacement);
  const target = merged.priorities.find((item) => item.label === 'Merged')!;
  assert.equal(merged.situations.filter((s) => s.priority === target.id).length, 2);
  const changed = service.remove(first, 'status', 'open', 'investigating');
  assert.equal(changed.situations.filter((s) => s.status === 'investigating').length, 8);
  assert.throws(() => service.remove(first, 'status', 'mitigating', 'missing'), /not found/i);
  assert.deepEqual(service.list(first), changed);
});

test('HTTP endpoints require authentication and environment management rights', async () => {
  const headers = (username: string) => ({
    'Content-Type': 'application/json',
    'X-Environment-Id': first,
    Authorization: `Bearer ${jwt.sign({ username, is_admin: username === 'admin' }, secret)}`,
  });
  assert.equal((await fetch(origin)).status, 401);
  assert.equal((await fetch(origin, { headers: headers('member') })).status, 200);
  const request = (username: string, body: unknown) => fetch(`${origin}/categories/tag`, {
    method: 'POST', headers: headers(username), body: JSON.stringify(body),
  });
  assert.equal((await request('member', replacement)).status, 403);
  assert.equal((await request('admin', { ...replacement, color: 'unknown' })).status, 400);
  const response = await request('admin', { ...replacement, label: 'HTTP tag' });
  assert.equal(response.status, 201);
  const envelope = await response.json() as { success: boolean; data: { tags: Array<{ label: string }> } };
  assert.equal(envelope.success, true);
  assert.ok(envelope.data.tags.some((item) => item.label === 'HTTP tag'));
});
