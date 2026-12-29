import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { EnvironmentAccess, EnvironmentMember, PublicEnvironment } from '../src/modules/environments/environments.service';
import type { AvailableSender, Invitation, InvitationPreview, SentInvitation } from '../src/modules/environments/invitations.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-invitations-test-'));
process.chdir(temporaryDirectory);
let server: Server;
let smtp: NetServer;
let origin: string;
let secret: string;
let closeDb: () => void;
let getDb: typeof import('../src/modules/storage/db').getDb;
/** Messages the fake SMTP server received. */
const mails: { to: string; data: string }[] = [];

/** Just enough SMTP for one message per connection; refuses recipients at refused.test. */
function fakeSmtp(): NetServer {
  return createServer((socket) => {
    let buffer = '', data: string | null = null, to = '';
    socket.on('error', () => undefined);
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line === '.') { mails.push({ to, data }); data = null; socket.write('250 ok\r\n'); } else data += `${line}\n`;
        } else if (/^EHLO/i.test(line)) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
        else if (/^RCPT/i.test(line)) { to = /<(.+)>/.exec(line)?.[1] ?? ''; socket.write(to.endsWith('@refused.test') ? '550 no such user\r\n' : '250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { data = ''; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
}

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const users = await import('../src/modules/users/users.service');
  ({ closeDb, getDb } = await import('../src/modules/storage/db'));
  secret = config.jwt.secret;
  (await import('../src/modules/environments/environments.service')).getPrimaryEnvironmentId();
  for (const username of ['owner', 'boss', 'guest', 'outsider']) await users.createUser(username, 'password', 'none');
  await users.updateUserRole('boss', true, 'admin');
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  smtp = fakeSmtp();
  await new Promise<void>((resolve) => { smtp.listen(0, '127.0.0.1', resolve); });
});

after(async () => {
  smtp?.close();
  if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function call<T>(username: string | null, method: string, route: string, body?: unknown, expected = 200, environment?: string): Promise<T> {
  const response = await fetch(`${origin}/api${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json', Origin: 'https://hub.example.test',
      ...(username ? { Authorization: `Bearer ${jwt.sign({ username }, secret)}` } : {}),
      ...(environment ? { 'X-Environment-Id': environment } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { data: T };
  assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(envelope)}`);
  return envelope.data;
}
const create = (username: string, body: Record<string, unknown>) => call<EnvironmentAccess>(username, 'POST', '/environments', body, 201);
const invite = (username: string, id: string, email: string, role = 'member') =>
  call<SentInvitation[]>(username, 'POST', `/environments/${id}/invitations`, { invitations: [{ email, role }] }, 201).then(([sent]) => sent);

const PNG = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a00000000', 'hex').toString('base64')}`;
const ICON = /^\/api\/environment-icons\/[\w-]{22}$/;

test('an environment is created with its look, visibility and apps', async () => {
  const environment = await create('owner', { name: 'Studio', color: '#22c55e', icon: PNG, visibility: 'public', uninstalledApps: ['mail'], hiddenApps: ['notes'] });
  assert.match(environment.icon!, ICON);
  const image = await fetch(`${origin}${environment.icon}`);
  assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png'], 'its image loads without a session');
  const renamed = await call<EnvironmentAccess>('owner', 'PATCH', `/environments/${environment.id}`, { description: 'x' });
  assert.equal(renamed.icon, environment.icon, 'another change keeps it');
  assert.equal(environment.visibility, 'public');
  assert.equal(environment.apps, null);
  const preferences = await call<Record<string, unknown>>('owner', 'GET', '/preferences', undefined, 200, environment.id);
  assert.deepEqual(preferences.appEnabledById, { mail: false });
  assert.deepEqual(preferences.appVisibilityById, { notes: false });
  const plain = await create('owner', { name: 'Plain' });
  assert.equal(plain.icon, null);
  assert.equal(plain.visibility, 'private');
  for (const wrong of [{ icon: '<svg>' }, { icon: 'rocket' }, { icon: 'data:image/png;base64,PHN2Zz4=' }, { visibility: 'secret' }, { hiddenApps: ['Not an id'] }]) {
    await call('owner', 'POST', '/environments', { name: 'Wrong', ...wrong }, 400);
  }
  const edited = await call<EnvironmentAccess>('owner', 'PATCH', `/environments/${environment.id}`, { icon: null, visibility: 'private' });
  assert.equal(edited.icon, null);
  assert.equal((await fetch(`${origin}${environment.icon}`)).status, 404, 'a removed image is gone');
  assert.equal(edited.visibility, 'private');
  assert.equal(edited.color, '#22c55e');
});

test('any account can find and join a public environment, never a private one', async () => {
  const open = await create('owner', { name: 'Open', description: 'For all', visibility: 'public' });
  const closed = await create('owner', { name: 'Closed' });
  const found = await call<PublicEnvironment[]>('outsider', 'GET', '/public-environments');
  assert.deepEqual(found, [{ id: open.id, name: 'Open', description: 'For all', color: open.color, icon: null, memberCount: 1 }]);
  await call('outsider', 'GET', `/environments/${open.id}`, undefined, 403);
  await call('outsider', 'POST', `/public-environments/${closed.id}/join`, {}, 404);
  await call(null, 'GET', '/public-environments', undefined, 401);
  const joined = await call<EnvironmentAccess>('outsider', 'POST', `/public-environments/${open.id}/join`, {}, 201);
  assert.equal(joined.role, 'member');
  assert.equal(joined.canManage, false);
  assert.deepEqual(await call('outsider', 'GET', '/public-environments'), []);
  await call('owner', 'POST', `/public-environments/${open.id}/join`, {}, 201);
  assert.equal((await call<EnvironmentAccess>('owner', 'GET', `/environments/${open.id}`)).role, 'admin', 'joining again keeps the role');
});

test('an invitation link adds an existing account once, with its role', async () => {
  const environment = await create('owner', { name: 'Team', color: '#a855f7', icon: PNG });
  const sent = await invite('owner', environment.id, 'Guest@Example.test', 'admin');
  assert.equal(sent.email, 'guest@example.test');
  assert.equal(sent.emailed, false);
  assert.ok(!JSON.stringify(getDb().prepare('SELECT * FROM environment_invitations').all()).includes(sent.token), 'only a hash is stored');
  const pending = await call<Invitation[]>('owner', 'GET', `/environments/${environment.id}/invitations`);
  assert.equal(pending.length, 1);
  assert.ok(!('token' in pending[0]));

  const preview = await call<InvitationPreview>(null, 'GET', `/invitations/${sent.token}`);
  assert.deepEqual(preview.environment, { name: 'Team', description: '', color: '#a855f7', icon: environment.icon });
  assert.equal(preview.invitedBy, 'owner');
  assert.deepEqual([preview.email, preview.canSignUp], ['guest@example.test', true]);
  await call(null, 'POST', `/invitations/${sent.token}/accept`, {}, 401);

  const access = await call<EnvironmentAccess>('guest', 'POST', `/invitations/${sent.token}/accept`, {});
  assert.equal(access.id, environment.id);
  assert.equal(access.role, 'admin');
  await call('outsider', 'POST', `/invitations/${sent.token}/accept`, {}, 404);
  assert.deepEqual(await call('owner', 'GET', `/environments/${environment.id}/invitations`), []);
});

test('invitations are managed by administrators, renewed, revoked and expire', async () => {
  const environment = await create('owner', { name: 'Managed' });
  const route = `/environments/${environment.id}/invitations`;
  await call('outsider', 'POST', route, { invitations: [{ email: 'a@example.test' }] }, 403);
  await call('outsider', 'GET', route, undefined, 403);
  for (const invitations of [[], [{ email: 'nope' }], [{ email: 'a@example.test, b@example.test' }], [{ email: 'a@example.test', role: 'root' }], Array(21).fill({ email: 'a@example.test' })]) {
    await call('owner', 'POST', route, { invitations }, 400);
  }
  const first = await invite('owner', environment.id, 'a@example.test');
  const again = await invite('owner', environment.id, 'a@example.test');
  await call(null, 'GET', `/invitations/${first.token}`, undefined, 404);
  const renewed = await call<SentInvitation>('owner', 'POST', `${route}/${again.id}/renew`, {});
  await call(null, 'GET', `/invitations/${again.token}`, undefined, 404);
  await call(null, 'GET', `/invitations/${renewed.token}`);
  getDb().prepare('UPDATE environment_invitations SET expires_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', renewed.id);
  await call('guest', 'POST', `/invitations/${renewed.token}/accept`, {}, 404);
  assert.equal((await call<Invitation[]>('owner', 'GET', route))[0].expired, true);
  await call('owner', 'DELETE', `${route}/${renewed.id}`);
  await call('owner', 'DELETE', `${route}/${renewed.id}`, undefined, 404);
});

test('an invitation opens one account, even when sign-up is closed', async () => {
  const environment = await create('owner', { name: 'Newcomers' });
  const { token } = await invite('owner', environment.id, 'new@example.test');
  const form = { fullName: 'Zoé Martin', email: 'new@example.test', password: 'long enough' };
  ((await import('../src/config/env')).config as { signUp: string }).signUp = 'invitation';
  await call(null, 'POST', '/auth/signup', form, 403);
  await call(null, 'POST', '/auth/signup', { ...form, invitation: 'x'.repeat(43) }, 404);
  await call(null, 'POST', '/auth/signup', { ...form, invitation: token, password: 'short' }, 400);
  const session = await call<{ username: string }>(null, 'POST', '/auth/signup', { ...form, invitation: token }, 201);
  assert.equal(session.username, 'zoe.martin');
  await call(null, 'POST', '/auth/signup', { ...form, email: 'other@example.test', invitation: token }, 409);
  assert.equal((await call<InvitationPreview>(null, 'GET', `/invitations/${token}`)).canSignUp, false);
  // Joining is a choice of its own, made once signed in.
  assert.deepEqual(await call('zoe.martin', 'GET', '/environments'), []);
  await call('zoe.martin', 'POST', `/invitations/${token}/accept`, {});
  const members = await call<EnvironmentMember[]>('owner', 'GET', `/environments/${environment.id}/members`);
  assert.deepEqual(members.map((member) => [member.username, member.displayName, member.role]), [['owner', 'owner', 'admin'], ['zoe.martin', 'Zoé Martin', 'member']]);
});

test('invitations go out through a mail account the inviter manages', async () => {
  const source = await create('owner', { name: 'Mail source' });
  const target = await create('owner', { name: '<b>Bold</b>' });
  const foreign = await create('guest', { name: 'Not yours' });
  const { port } = smtp.address() as AddressInfo;
  getDb().exec('UPDATE environments SET server_access = 1');
  const settings = {
    name: 'Team mail', email: 'team@example.test', imap: { host: '127.0.0.1', port: 1, security: 'none', password: 'x' },
    smtp: { host: '127.0.0.1', port, security: 'none' },
  };
  const account = await call<{ id: string }>('owner', 'POST', '/connections/mail', settings, 201, source.id);
  const hidden = await call<{ id: string }>('guest', 'POST', '/connections/mail', settings, 201, foreign.id);
  const senders = await call<{ platform: string | null; accounts: AvailableSender[] }>('owner', 'GET', '/invitations/senders');
  assert.equal(senders.platform, null);
  assert.deepEqual(senders.accounts, [{ environmentId: source.id, environmentName: 'Mail source', accountId: account.id, name: 'Team mail', email: 'team@example.test' }]);

  const route = `/environments/${target.id}/invitations`;
  await call('owner', 'POST', route, { invitations: [{ email: 'x@example.test' }], sender: { environmentId: foreign.id, accountId: hidden.id } }, 403);
  assert.deepEqual(await call('owner', 'GET', route), [], 'nothing is kept when the sender is refused');

  const sent = await call<SentInvitation[]>('owner', 'POST', route, {
    invitations: [{ email: 'ok@example.test' }, { email: 'bad@refused.test' }], sender: { environmentId: source.id, accountId: account.id },
  }, 201);
  assert.equal(sent[0].emailed, true);
  assert.equal(sent[1].emailed, false);
  assert.ok(sent[1].emailError);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'ok@example.test');
  const body = mails[0].data.replace(/=\n/g, '').replace(/=3D/g, '=');
  assert.ok(body.includes(`https://hub.example.test/invite/${sent[0].token}`));
  assert.ok(!/<h1[^>]*>Join <b>/.test(body), 'the environment name is escaped');
});

test('with Resend, the platform sends every invitation and account email itself', async (context) => {
  const { config } = await import('../src/config/env');
  const settings = config.mail as { resendApiKey: string; from: string; appUrl: string };
  const previous = { ...settings };
  const realFetch = globalThis.fetch;
  context.after(() => { Object.assign(settings, previous); globalThis.fetch = realFetch; });
  Object.assign(settings, { resendApiKey: 're_test', from: '', appUrl: 'https://real.example.test/' });

  const requests: { to: string[]; from: string; subject: string; html: string; text: string }[] = [];
  let limited = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input) !== 'https://api.resend.com/emails') return realFetch(input, init);
    const headers = new Headers(init?.headers);
    assert.deepEqual([headers.get('authorization'), Boolean(headers.get('user-agent'))], ['Bearer re_test', true]);
    const message = JSON.parse(String(init?.body)) as (typeof requests)[number];
    if (message.to[0].startsWith('slow') && !limited++) return Response.json({ name: 'rate_limit_exceeded', message: 'Too many requests' }, { status: 429 });
    if (message.to[0].endsWith('@refused.test')) return Response.json({ name: 'validation_error', message: 'The domain is not verified' }, { status: 403 });
    requests.push(message);
    return Response.json({ id: 'x' });
  };

  const environment = await create('guest', { name: 'No mailbox' });
  const route = `/environments/${environment.id}/invitations`;
  assert.equal((await call<{ platform: string }>('guest', 'GET', '/invitations/senders')).platform, 'Polarstar <no-reply@real.example.test>');
  const sent = await call<SentInvitation[]>('guest', 'POST', route, { invitations: ['new@example.test', 'slow@example.test', 'bad@refused.test'].map((email) => ({ email })) }, 201);
  assert.deepEqual(sent.map((item) => item.emailed), [true, true, false]);
  assert.match(sent[2].emailError!, /domain is not verified/);
  assert.deepEqual(requests.map((item) => item.to), [['new@example.test'], ['slow@example.test']]);
  assert.equal(requests[0].from, 'Polarstar <no-reply@real.example.test>');
  // Not the address of the request (hub.example.test), which whoever invites could forge.
  assert.ok(requests[0].text.includes(`https://real.example.test/invite/${sent[0].token}`));

  assert.ok(requests[0].html.includes(`href="https://real.example.test/invite/${sent[0].token}"`));
  const logo = await realFetch(`${origin}/api/email-logo.png`);
  assert.deepEqual([logo.status, logo.headers.get('content-type')], [200, 'image/png'], 'the logo loads without a session');

  const batch = (from: number) => ({ invitations: Array.from({ length: 20 }, (_, index) => ({ email: `p${from + index}@example.test` })) });
  await call('guest', 'POST', route, batch(0), 201);
  await call('guest', 'POST', route, batch(20), 201);
  await call('guest', 'POST', route, batch(40), 429);
  assert.equal((await call<Invitation[]>('guest', 'GET', route)).length, 43, 'nothing is kept past the daily limit');

  requests.length = 0;
  assert.equal((await call<{ passwordReset: boolean }>(null, 'GET', '/auth/options')).passwordReset, true);
  await call(null, 'POST', '/auth/password/forgot', { email: 'new@example.test' });
  for (let index = 0; index < 50 && !requests.length; index++) await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.match(requests[0].text, /https:\/\/real\.example\.test\/reset\//);
});
