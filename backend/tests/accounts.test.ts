import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { after, before, test } from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Profile } from '../src/modules/accounts/profiles.service';
import type { Passkey } from '../src/modules/accounts/passkeys.service';

const originalCwd = process.cwd();
const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-accounts-test-')));
process.chdir(directory);

const ORIGIN = 'https://hub.example.test';
let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
let getDb: typeof import('../src/modules/storage/db')['getDb'];

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  ({ closeDb, getDb } = await import('../src/modules/storage/db'));
  secret = (await import('../src/config/env')).config.jwt.secret;
  const { createUser, updateUserRole } = await import('../src/modules/users/users.service');
  await createUser('boss', 'password', 'none');
  await updateUserRole('boss', true, 'none');
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(directory, { recursive: true, force: true });
});

type Session = { token: string; username: string };
async function call<T>(token: string | null, method: string, route: string, body?: unknown, expected = 200, from = ORIGIN): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method, headers: { 'Content-Type': 'application/json', Origin: from, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { data: T };
  assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(envelope).slice(0, 300)}`);
  return envelope.data;
}
const boss = () => jwt.sign({ username: 'boss' }, secret);
const person = (firstName: string, lastName: string, email: string) => ({ fullName: `${firstName} ${lastName}`, email, password: 'long enough' });
const signUp = (form: Record<string, unknown>, expected = 201) => call<Session>(null, 'POST', '/auth/signup', form, expected);
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(40)]).toString('base64')}`;

test('signing up opens an account with its profile, reached by email or username', async () => {
  for (const wrong of [{ fullName: ' ' }, { email: 'nope' }, { password: 'short' }, { password: 'é'.repeat(40) }, { avatar: 'data:image/png;base64,PHN2Zz4=' }]) {
    await signUp({ ...person('Zoé', 'Martin', 'zoe@example.test'), ...wrong }, 400);
  }
  const session = await signUp({ ...person('Zoé', 'Martin', 'Zoe@Example.test'), title: 'Engineer', avatar: PNG, is_admin: true, username: 'boss' });
  assert.equal(session.username, 'zoe.martin');
  const profile = await call<Profile>(session.token, 'GET', '/account');
  assert.deepEqual([profile.displayName, profile.title, profile.email, profile.emailVerified], ['Zoé Martin', 'Engineer', 'zoe@example.test', false]);
  const photo = await fetch(`${origin.replace('/api', '')}${profile.avatarUrl}`);
  assert.deepEqual([photo.status, photo.headers.get('content-type'), photo.headers.get('x-content-type-options')], [200, 'image/png', 'nosniff']);
  assert.deepEqual(await call(session.token, 'GET', '/auth/me'), { username: 'zoe.martin', is_admin: false });
  assert.deepEqual(await call(session.token, 'GET', '/environments'), [], 'the platform then offers to create one');

  await signUp(person('Other', 'Person', 'zoe@example.test'), 409);
  assert.equal((await signUp(person('Zoe', 'Martin', 'second@example.test'))).username, 'zoe.martin2');
  assert.equal((await signUp(person('李', '小龙', 'bruce@example.test'))).username, 'bruce');
  assert.equal((await signUp(person('Admin', '李', 'x@example.test'))).username, 'admin2', 'never the name of the system administrator');
  for (const username of ['ZOE@example.test', 'zoe.martin']) {
    assert.equal((await call<Session>(null, 'POST', '/auth/login', { username, password: 'long enough' })).username, 'zoe.martin');
  }
  await call(null, 'POST', '/auth/login', { username: 'zoe@example.test', password: 'wrong' }, 401);
  await call(null, 'POST', '/auth/login', { username: { a: 1 }, password: 'x' }, 400);
});

test('the same form sent twice, or many at once, opens each account once', async () => {
  const same = await Promise.all([1, 2].map(() => fetch(`${origin}/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(person('Twin', 'One', 'twin@example.test')),
  }).then((response) => response.status)));
  assert.deepEqual(same.sort(), [201, 409]);
  const names = await Promise.all([1, 2, 3].map((index) => signUp(person('Ana', 'Lima', `ana${index}@example.test`)).then((session) => session.username)));
  assert.deepEqual(names.sort(), ['ana.lima', 'ana.lima2', 'ana.lima3']);
  const { listUsers } = await import('../src/modules/users/users.service');
  const kept = (await listUsers()).map((user) => user.username);
  assert.ok(names.every((name) => kept.includes(name)));
});

test('the platform decides how accounts are opened', async () => {
  const { token } = await signUp(person('No', 'Rights', 'no@example.test'));
  await call(token, 'GET', '/users', undefined, 403);
  // Decided by whoever runs the platform (SIGN_UP), no longer from the app.
  const removed = await fetch(`${origin}/account/settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${boss()}` }, body: '{"signUp":"request"}' });
  assert.equal(removed.status, 404);
  const settings = (await import('../src/config/env')).config as { signUp: string };
  settings.signUp = 'request';
  assert.deepEqual(await call(null, 'GET', '/auth/options'), { signUp: 'request', passwordReset: false });
  assert.deepEqual(await signUp({ ...person('Wait', 'Ing', 'wait@example.test'), displayName: 'Waity', title: 'Pilot' }), { pending: true });
  await call(null, 'POST', '/auth/login', { username: 'wait@example.test', password: 'long enough' }, 401);
  const [lead] = await call<{ id: string }[]>(boss(), 'GET', '/leads');
  await call(boss(), 'POST', `/leads/${lead.id}/account`, { username: 'wait.ing' }, 201);
  const session = await call<Session>(null, 'POST', '/auth/login', { username: 'wait@example.test', password: 'long enough' });
  assert.deepEqual((({ fullName, displayName, title }) => [fullName, displayName, title])(await call<Profile>(session.token, 'GET', '/account')), ['Wait Ing', 'Waity', 'Pilot']);
  settings.signUp = 'invitation';
  await signUp(person('Shut', 'Out', 'shut@example.test'), 403);
  settings.signUp = 'open';
});

test('a new password ends the other sessions; the email asks for the current one', async () => {
  const session = await signUp(person('Pass', 'Word', 'pass@example.test'));
  const old = jwt.sign({ username: session.username, iat: Math.floor(Date.now() / 1000) - 5 }, secret);
  await call(old, 'GET', '/account', undefined, 401);
  getDb().prepare("UPDATE users SET created_at = '2020-01-01T00:00:00.000Z' WHERE username = ?").run(session.username);
  await call(old, 'GET', '/account');
  await call(old, 'PATCH', '/account', { email: 'new@example.test' }, 403);
  const names = async (patch: object) => (({ fullName, displayName, chosenDisplayName, title }: Profile) => [fullName, displayName, chosenDisplayName, title])(await call<Profile>(old, 'PATCH', '/account', patch));
  assert.deepEqual(await names({ title: 'Chief', displayName: 'Passy', userId: 'x' }), ['Pass Word', 'Passy', 'Passy', 'Chief']);
  assert.deepEqual(await names({ displayName: ' ' }), ['Pass Word', 'Pass Word', '', 'Chief'], 'without a display name, the full name is shown');
  await call(old, 'PATCH', '/account', { email: 'new@example.test', password: 'long enough' });
  await call(old, 'POST', '/account/password', { current: 'nope', password: 'another one' }, 403);
  const next = await call<Session>(old, 'POST', '/account/password', { current: 'long enough', password: 'another one' });
  await call(old, 'GET', '/account', undefined, 401);
  await call(next.token, 'GET', '/account');

  await call(boss(), 'DELETE', `/users/${session.username}`);
  await call(next.token, 'GET', '/account', undefined, 401);
  assert.equal((await signUp(person('Pass', 'Word', 'new@example.test'))).username, 'pass.word2', 'its name is not given again');
});

test('reset links work once, for the address they were sent to', async () => {
  const { username } = await signUp(person('Lost', 'Key', 'lost@example.test'));
  // Same answer with and without an account, and nothing is sent while no mail account is set.
  await call(null, 'POST', '/auth/password/forgot', { email: 'lost@example.test' });
  await call(null, 'POST', '/auth/password/forgot', { email: 'nobody@example.test' });
  const { userId } = (await import('../src/modules/accounts/profiles.service')).requireProfile(username);
  const link = (kind: string, minutes = 5) => {
    const token = randomBytes(32).toString('base64url');
    getDb().prepare('INSERT INTO account_tokens (token_hash, user_id, kind, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(createHash('sha256').update(token).digest('hex'), userId, kind, 'lost@example.test', Date.now(), Date.now() + minutes * 60_000);
    return token;
  };
  await call(null, 'POST', '/auth/password/reset', { token: link('verify'), password: 'brand new one' }, 404);
  await call(null, 'POST', '/auth/password/reset', { token: link('reset', -1), password: 'brand new one' }, 404);
  const token = link('reset');
  await call(null, 'POST', '/auth/password/reset', { token, password: 'short' }, 400);
  const session = await call<Session>(null, 'POST', '/auth/password/reset', { token, password: 'brand new one' });
  await call(null, 'POST', '/auth/password/reset', { token, password: 'brand new two' }, 404);
  assert.equal((await call<Profile>(session.token, 'GET', '/account')).emailVerified, true);
  await call(null, 'POST', '/auth/login', { username, password: 'brand new one' });
});

test('the browser signs the desktop app in, with a code only that app can use, once', async () => {
  const session = await signUp(person('Desk', 'Top', 'desk@example.test'));
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  await call(null, 'POST', '/account/app-code', { challenge }, 401);
  await call(session.token, 'POST', '/account/app-code', { challenge: 'short' }, 400);
  const code = async () => (await call<{ code: string }>(session.token, 'POST', '/account/app-code', { challenge })).code;
  const stolen = await code();
  await call(null, 'POST', '/auth/app', { code: stolen, verifier: 'other' }, 400);
  await call(null, 'POST', '/auth/app', { code: stolen, verifier }, 400);
  await call(null, 'POST', '/auth/app', {}, 400);
  const used = await code();
  const opened = await call<Session>(null, 'POST', '/auth/app', { code: used, verifier });
  assert.equal(opened.username, session.username);
  await call(opened.token, 'GET', '/account');
  await call(null, 'POST', '/auth/app', { code: used, verifier }, 400);
});

// ── Passkeys, with a device made of a P-256 key ──

const cbor = (value: unknown): Buffer => {
  const head = (type: number, length: number) => length < 24 ? Buffer.from([type << 5 | length]) : length < 256 ? Buffer.from([type << 5 | 24, length]) : Buffer.from([type << 5 | 25, length >> 8, length & 255]);
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  const entries = [...(value as Map<unknown, unknown>)];
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([key, item]) => [cbor(key), cbor(item)])]);
};
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();

function device(rpId = 'hub.example.test', at = ORIGIN) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const id = randomBytes(16);
  let counter = 0;
  const data = (flags: number) => { const count = Buffer.alloc(4); count.writeUInt32BE(++counter); return Buffer.concat([sha256(rpId), Buffer.from([flags]), count]); };
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin: at }));
  const base = { id: id.toString('base64url'), rawId: id.toString('base64url'), type: 'public-key', clientExtensionResults: {} };
  return {
    create(challenge: string) {
      const key = cbor(new Map<unknown, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x!, 'base64url')], [-3, Buffer.from(y!, 'base64url')]]));
      const authData = Buffer.concat([data(0x45), Buffer.alloc(16), Buffer.from([0, id.length]), id, key]);
      return { ...base, response: {
        clientDataJSON: client('webauthn.create', challenge).toString('base64url'),
        attestationObject: cbor(new Map<unknown, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])).toString('base64url'),
      } };
    },
    get(challenge: string, flags = 0x05) {
      const authenticatorData = data(flags);
      const clientData = client('webauthn.get', challenge);
      return { ...base, response: {
        clientDataJSON: clientData.toString('base64url'), authenticatorData: authenticatorData.toString('base64url'),
        signature: sign('sha256', Buffer.concat([authenticatorData, sha256(clientData)]), privateKey).toString('base64url'),
      } };
    },
  };
}
type Options = { challengeId: string; options: { challenge: string } };

test('a passkey signs in without a password, on its own domain only', async () => {
  const { token, username } = await signUp(person('Key', 'Holder', 'key@example.test'));
  const phone = device();
  const adding = await call<Options>(token, 'POST', '/account/passkeys/options', {});
  const [added] = await call<Passkey[]>(token, 'POST', '/account/passkeys', { challengeId: adding.challengeId, response: phone.create(adding.options.challenge), name: 'Phone' }, 201);
  assert.equal(added.name, 'Phone');
  await call(token, 'POST', '/account/passkeys', { challengeId: adding.challengeId, response: phone.create(adding.options.challenge) }, 400);

  const ask = (from = ORIGIN) => call<Options>(null, 'POST', '/auth/passkey/options', {}, 200, from);
  const asked = await ask();
  const response = phone.get(asked.options.challenge);
  assert.equal((await call<Session>(null, 'POST', '/auth/passkey', { challengeId: asked.challengeId, response })).username, username);
  await call(null, 'POST', '/auth/passkey', { challengeId: asked.challengeId, response }, 400);

  const unlocked = await ask();
  await call(null, 'POST', '/auth/passkey', { challengeId: unlocked.challengeId, response: phone.get(unlocked.options.challenge, 0x01) }, 401);
  const stranger = await ask();
  await call(null, 'POST', '/auth/passkey', { challengeId: stranger.challengeId, response: device().get(stranger.options.challenge) }, 401);
  const elsewhere = await ask('https://evil.example.test');
  await call(null, 'POST', '/auth/passkey', { challengeId: elsewhere.challengeId, response: phone.get(elsewhere.options.challenge) }, 401, 'https://evil.example.test');

  const off = await ask();
  await call(boss(), 'PATCH', `/users/${username}`, { is_active: false });
  await call(null, 'POST', '/auth/passkey', { challengeId: off.challengeId, response: phone.get(off.options.challenge) }, 403);
  await call(boss(), 'PATCH', `/users/${username}`, { is_active: true });
  assert.deepEqual(await call(token, 'DELETE', `/account/passkeys/${added.id}`), []);
});
