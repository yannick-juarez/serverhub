import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-leads-test-')));
process.chdir(temporaryDirectory);

let server: Server;
let url: string;
let secret: string;
let closeDb: () => void;

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  ({ closeDb } = await import('../src/modules/storage/db'));
  secret = (await import('../src/config/env')).config.jwt.secret;
  const { createUser, updateUserRole } = await import('../src/modules/users/users.service');
  await createUser('member', 'password', 'none');
  await createUser('boss', 'password', 'none');
  await updateUserRole('boss', true, 'member');
  const app = express();
  app.use(express.json(), router, errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/leads`;
});

after(() => {
  server?.close();
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

const call = (method: string, suffix = '', body?: unknown, admin?: boolean) => fetch(url + suffix, {
  method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(admin === undefined ? {} : { Authorization: `Bearer ${jwt.sign({ username: admin ? 'boss' : 'member', is_admin: admin }, secret)}` }) },
});

test('visitors send requests, only admins read them', async () => {
  const demo = { kind: 'demo', name: 'Ada', email: 'ada@example.org', company: 'Example', role: 'ignored' };
  assert.equal((await call('POST', '', demo)).status, 201);
  assert.equal((await call('POST', '', { kind: 'career', name: 'Bo', email: 'bo@example.org', role: 'Design', link: 'https://example.org/cv' })).status, 201);
  // A robot gets the same answer, but nothing is kept.
  assert.equal((await call('POST', '', { ...demo, website: 'spam' })).status, 201);
  assert.equal((await call('POST', '', { ...demo, email: 'nope' })).status, 400);
  assert.equal((await call('POST', '', { ...demo, kind: 'other' })).status, 400);
  assert.equal((await call('POST', '', { kind: 'career', name: 'Bo', email: 'bo@example.org', role: 'Design', link: 'javascript:alert(1)' })).status, 400);

  assert.equal((await call('GET')).status, 401);
  assert.equal((await call('GET', '', undefined, false)).status, 403);
  const { data } = await (await call('GET', '', undefined, true)).json() as { data: { id: string; kind: string; role: string; handled: boolean }[] };
  assert.deepEqual(data.map((lead) => lead.kind).sort(), ['career', 'demo']);
  const lead = data.find((item) => item.kind === 'demo')!;
  assert.equal(lead.role, '');

  assert.equal((await call('PATCH', `/${lead.id}`, { handled: true }, false)).status, 403);
  assert.equal((await call('PATCH', `/${lead.id}`, { handled: true }, true)).status, 200);
  assert.equal((await call('DELETE', `/${lead.id}`, undefined, true)).status, 200);
  assert.equal((await call('DELETE', `/${lead.id}`, undefined, true)).status, 404);

  // A sign-up brings its password, which only ever comes back as a working account.
  const signUp = { kind: 'access', name: 'Zoé Martin', email: 'zoe@example.org', password: ' pass word ' };
  assert.equal((await call('POST', '', { ...signUp, password: 'short' })).status, 400);
  assert.equal((await call('POST', '', signUp)).status, 201);
  const listed = await (await call('GET', '', undefined, true)).text();
  assert.doesNotMatch(listed, /\$2[aby]\$|pass word|password_hash/);
  const waiting = (JSON.parse(listed) as { data: { id: string; kind: string; name: string; hasPassword: boolean }[] }).data.find((item) => item.kind === 'access')!;
  assert.deepEqual([waiting.name, waiting.hasPassword], ['Zoé Martin', true]);
  const { login } = await import('../src/modules/auth/auth.service');
  assert.equal(await login('zoe.martin', signUp.password), null, 'no account before approval');
  assert.equal((await call('POST', `/${waiting.id}/account`, { username: 'zoe.martin' })).status, 401);
  assert.equal((await call('POST', `/${waiting.id}/account`, { username: 'zoe.martin' }, false)).status, 403);
  assert.equal((await call('POST', `/${waiting.id}/account`, { username: 'member' }, true)).status, 400);
  assert.equal((await call('POST', `/${waiting.id}/account`, { username: 'zoe.martin' }, true)).status, 201);
  assert.ok(await login('zoe.martin', signUp.password));
  assert.equal((await call('POST', `/${waiting.id}/account`, { username: 'zoe.again' }, true)).status, 409);

  // Ten requests an hour from one address, valid or not.
  const last = await Promise.all(Array.from({ length: 6 }, () => call('POST', '', demo)));
  assert.ok(last.some((response) => response.status === 429));
});
