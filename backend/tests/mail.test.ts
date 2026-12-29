import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

// Accounts, graph mailboxes and their state run everywhere. Reading and sending need a disposable mail server:
// MAIL_TEST_IMAP=host:port and MAIL_TEST_SMTP=host:port, in clear text, with the user support@example.test / secret
// and an INBOX holding at least one message (the test sends one message to itself, to support@example.test).
const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-mail-test-')));
process.chdir(temporaryDirectory);
const IMAP = process.env.MAIL_TEST_IMAP ?? '';
const SMTP = process.env.MAIL_TEST_SMTP ?? '';

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
let environmentId: string;
let csvId: string;
const errors: unknown[] = [];

const CSV = [
  'id,email,name,subject,message,created_at,status',
  '1,jane@example.test,Jane Roe,Broken link,"The download link in my order email is broken.",2026-12-20T09:00:00Z,open',
  '2,joe@example.test,,Invoice,Where can I find my invoice?,2026-12-21T10:30:00Z,urgent',
  '3,,Nobody,No sender,This row has no address.,2026-12-19T08:00:00Z,open',
].join('\n');

before(async () => {
  const { graphsRouter } = await import('../src/modules/graphs/graphs.routes');
  const { connectionsRouter } = await import('../src/modules/connections/connections.routes');
  const { mailRouter } = await import('../src/modules/mail/mail.routes');
  const { config } = await import('../src/config/env');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  await createUser('Alice', 'password', 'none');
  environmentId = environments.createEnvironment({ username: 'Alice', is_admin: true }, {
    name: 'Support', description: '', color: '#3b82f6', banner: null, apps: null,
  }).id;
  csvId = interfaces.upload(environmentId, '/', [{ originalname: 'support.csv', size: CSV.length, buffer: Buffer.from(CSV) } as Express.Multer.File])[0].id;

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/graphs', requireAuth, requireEnvironment, graphsRouter);
  app.use('/api/connections', connectionsRouter);
  app.use('/api/mail', requireAuth, requireEnvironment, mailRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 500) errors.push(error);
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  (await import('../src/modules/mail/mail.imap')).closeAllMailConnections();
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
  assert.deepEqual(errors, []);
});

async function call<T>(route: string, method = 'GET', body?: unknown, expected = 200): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Authorization: `Bearer ${jwt.sign({ username: 'alice', is_admin: false }, secret)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as { data: T; error?: string };
  assert.equal(response.status, expected, payload.error);
  return (payload.data ?? payload) as T;
}
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, config });
const wire = (from: string, fromPin: string, to: string, toPin: string) => ({ id: `${from}-${to}`, from, fromPin, to, toPin });
type Account = { id: string; name: string; email: string; imap: { host: string; port: number; security: string; user: string; hasPassword: boolean }; smtp: { host: string; hasPassword: boolean }; mailboxes: string[] };
type RunResult = { nodes: Record<string, { status: string; error?: string; warnings?: string[]; output?: { type: string; columns: string[]; rows: Record<string, unknown>[]; total: number } }> };

const mailServer = (address: string) => ({ host: address.split(':')[0] || '127.0.0.1', port: Number(address.split(':')[1]) || 1, security: 'none' });

test('mail accounts are validated, encrypted and never return their passwords', async () => {
  const error = await call<{ error: string }>('/connections/mail', 'POST', { email: 'not an address', imap: { host: 'imap.example.test', password: 'x' }, smtp: { host: 'smtp.example.test' } }, 400);
  assert.match(error.error, /address/);
  const missing = await call<{ error: string }>('/connections/mail', 'POST', { email: 'support@example.test', imap: { host: 'imap.example.test' }, smtp: { host: 'smtp.example.test' } }, 400);
  assert.match(missing.error, /IMAP password/);
  await call('/connections/mail', 'POST', { email: 'support@example.test', imap: { host: 'bad host!', password: 'x' }, smtp: { host: 'smtp.example.test' } }, 400);

  // SMTP without a password of its own uses the IMAP one; ports follow the security.
  const created = await call<Account>('/connections/mail', 'POST', {
    name: 'Support', email: 'Support@Example.test', displayName: 'Support team',
    imap: { host: 'IMAP.example.test', security: 'tls', password: 'imap-secret' }, smtp: { host: 'smtp.example.test', security: 'starttls' },
  }, 201);
  assert.equal(created.email, 'support@example.test');
  assert.equal(created.imap.host, 'imap.example.test');
  assert.equal(created.imap.port, 993);
  assert.equal(created.imap.user, 'support@example.test');
  assert.equal(created.imap.hasPassword, true);
  assert.equal(created.smtp.hasPassword, true);
  const listed = await call<{ accounts: Account[] }>('/connections/mail');
  assert.equal(listed.accounts.length, 1);
  assert.doesNotMatch(JSON.stringify(listed), /imap-secret/);

  // An edit without a password keeps the saved one; mailboxes are kept as chosen.
  const updated = await call<Account>(`/connections/mail/${created.id}`, 'PATCH', { email: 'support@example.test', imap: { host: 'imap.example.test' }, smtp: { host: 'smtp.example.test' }, mailboxes: ['Support', 'Support'] });
  assert.equal(updated.imap.hasPassword, true);
  assert.deepEqual(updated.mailboxes, ['Support']);
  assert.equal((await call<Account[]>('/mail/accounts'))[0].id, created.id);

  // Unreachable servers are reported, and recorded as the account's last check.
  const failed = await call<{ error: string }>(`/connections/mail/${created.id}/test`, 'POST', undefined, 502);
  assert.match(failed.error, /IMAP server/);
  const checked = (await call<{ accounts: (Account & { lastCheck: { success: boolean; error: string } | null })[] }>('/connections/mail')).accounts[0];
  assert.equal(checked.lastCheck?.success, false);
  assert.match(checked.lastCheck?.error ?? '', /IMAP server/);
  await call(`/connections/mail/${created.id}`, 'DELETE');
  assert.equal((await call<{ accounts: Account[] }>('/connections/mail')).accounts.length, 0);
});

test('a support table becomes a live mailbox, with state kept by Mail', async () => {
  const document = {
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('bind', 'bind.mail'), node('out', 'output.mail', { name: 'Support requests' })],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'mails', 'out', 'mails')],
  };
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  const bound = run.nodes.bind;
  assert.equal(bound.status, 'ok', bound.error);
  assert.equal(bound.output?.type, 'mails');
  assert.equal(bound.output?.total, 2, 'the row without an address is left out');
  assert.match(bound.warnings?.join(' ') ?? '', /missing from/i);
  const jane = bound.output!.rows.find((row) => row.from === 'jane@example.test')!;
  assert.equal(jane.fromName, 'Jane Roe');
  assert.equal(jane.subject, 'Broken link');
  assert.equal(jane.text, 'The download link in my order email is broken.');
  assert.equal(jane.date, '2026-12-20T09:00:00.000Z');
  assert.equal(jane.key, '1');
  assert.deepEqual(jane.tags, ['open']);
  assert.equal(run.nodes.out.status, 'ok');

  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Support desk', description: '', document }, 201);
  const sources = await call<{ graphId: string; nodeId: string; name: string; replyAccountId: string | null }[]>('/graphs/mail-sources');
  assert.deepEqual(sources.map((item) => [item.graphId, item.nodeId, item.name, item.replyAccountId]), [[graph.id, 'out', 'Support requests', null]]);
  const rows = await call<{ type: string; rows: Record<string, unknown>[] }>(`/graphs/${graph.id}/outputs/out/rows`);
  assert.equal(rows.type, 'mails');
  assert.equal(rows.rows.length, 2);

  await call('/mail/graph-state', 'POST', { graphId: graph.id, nodeId: 'out', keys: ['1'], seen: true });
  await call('/mail/graph-state', 'POST', { graphId: graph.id, nodeId: 'out', keys: ['1', '2'], flagged: true });
  await call('/mail/graph-state', 'POST', { graphId: graph.id, nodeId: 'out', keys: ['2'], flagged: false });
  const state = await call<Record<string, { seen?: boolean; flagged?: boolean; repliedAt: string | null }>>(`/mail/graph-state?graphId=${graph.id}&nodeId=out`);
  assert.deepEqual(state['1'], { seen: true, flagged: true, repliedAt: null });
  assert.deepEqual(state['2'], { flagged: false, repliedAt: null });
  await call('/mail/graph-state', 'POST', { graphId: graph.id, nodeId: 'out', keys: [] }, 400);
});

test('mail messages report an unreachable account, and sending checks the message first', async () => {
  const account = await call<Account>('/connections/mail', 'POST', { email: 'down@example.test', imap: { host: '127.0.0.1', port: 1, security: 'none', password: 'x' }, smtp: { host: '127.0.0.1', port: 1, security: 'none' } }, 201);
  const run = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('account', 'source.mail', { accountId: account.id }), node('messages', 'mail.messages', { cacheTtl: 0 })],
    edges: [wire('account', 'account', 'messages', 'account')],
  } });
  assert.equal(run.nodes.account.status, 'ok');
  assert.equal(run.nodes.messages.status, 'error');
  assert.match(run.nodes.messages.error ?? '', /refused the connection|could not be reached/);

  assert.match((await call<{ error: string }>(`/mail/accounts/${account.id}/send`, 'POST', { to: [], subject: 'x', text: 'y' }, 400)).error, /recipient/);
  assert.match((await call<{ error: string }>(`/mail/accounts/${account.id}/send`, 'POST', { to: ['nope'], text: 'y' }, 400)).error, /not a valid address/);
  assert.match((await call<{ error: string }>(`/mail/accounts/${account.id}/send`, 'POST', { to: ['a@example.test'], text: 'y', inReplyTo: 'bad' }, 400)).error, /inReplyTo/);
  await call(`/connections/mail/${account.id}`, 'DELETE');
});

test('reads, flags, sends and files messages on a real server', { skip: !IMAP || !SMTP ? 'set MAIL_TEST_IMAP and MAIL_TEST_SMTP' : false }, async () => {
  const account = await call<Account>('/connections/mail', 'POST', {
    name: 'Live', email: 'support@example.test', displayName: 'Support', imap: { ...mailServer(IMAP), password: "secret" }, smtp: mailServer(SMTP),
  }, 201);
  const check = await call<{ folders: { path: string; specialUse: string | null }[] }>(`/connections/mail/${account.id}/test`, 'POST');
  assert.ok(check.folders.some((folder) => folder.specialUse === '\\Inbox'));

  const page = await call<{ total: number; messages: { uid: number; subject: string; seen: boolean }[] }>(`/mail/accounts/${account.id}/messages?folder=INBOX&limit=10`);
  assert.ok(page.total > 0);
  const first = page.messages[0];
  const message = await call<{ uid: number; seen: boolean; from: unknown[] }>(`/mail/accounts/${account.id}/message?folder=INBOX&uid=${first.uid}`);
  assert.equal(message.seen, true, 'opening marks it read');
  await call(`/mail/accounts/${account.id}/flags`, 'POST', { folder: 'INBOX', uids: [first.uid], seen: false, flagged: true });
  const flagged = await call<{ messages: { uid: number; seen: boolean }[] }>(`/mail/accounts/${account.id}/messages?folder=INBOX&filter=flagged`);
  assert.ok(flagged.messages.some((item) => item.uid === first.uid && !item.seen));

  const sent = await call<{ accepted: string[] }>(`/mail/accounts/${account.id}/send`, 'POST', {
    to: ['Support <support@example.test>'], subject: 'ServerHub mail test', html: '<p>Hello</p>', text: 'Hello', original: { folder: 'INBOX', uid: first.uid },
  });
  assert.deepEqual(sent.accepted, ['support@example.test']);
  const answered = await call<{ messages: { uid: number; answered: boolean }[] }>(`/mail/accounts/${account.id}/messages?folder=INBOX`);
  assert.ok(answered.messages.find((item) => item.uid === first.uid)?.answered);

  const run = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('account', 'source.mail', { accountId: account.id }), node('messages', 'mail.messages', { filter: 'flagged', days: 0, cacheTtl: 0 }), node('out', 'output.mail')],
    edges: [wire('account', 'account', 'messages', 'account'), wire('messages', 'ready', 'out', 'mails')],
  } });
  assert.equal(run.nodes.messages.status, 'ok', run.nodes.messages.error);
  const ready = run.nodes.out.output!.rows;
  assert.ok(ready.some((row) => row.uid === first.uid && row.accountId === account.id && row.folder === 'INBOX' && row.flagged === true));
  await call(`/connections/mail/${account.id}`, 'DELETE');
});
