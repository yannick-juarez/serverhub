import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { GraphDocument } from '../src/modules/graphs/graphs.store';
import type { Publication, PublicationState } from '../src/modules/publications/publications.service';

const originalCwd = process.cwd();
const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-publications-test-')));
process.chdir(directory);

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
/** Two environments without a member in common. */
const environments: Record<string, string> = {};

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  ({ closeDb } = await import('../src/modules/storage/db'));
  secret = (await import('../src/config/env')).config.jwt.secret;
  (await import('../src/modules/environments/environments.service')).getPrimaryEnvironmentId();
  const { createUser } = await import('../src/modules/users/users.service');
  for (const name of ['ann', 'cat', 'bob', 'reader']) await createUser(name, 'password', 'none');
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const create = async (owner: string, name: string) => {
    const groups = [{ name: 'Members', permissions: { defaultLevel: 'write', apps: {}, settings: [] } }, { name: 'Readers', permissions: { defaultLevel: 'read', apps: { notes: 'none' }, settings: [] } }];
    return (await call<{ id: string }>(owner, 'POST', '/environments', { name, groups }, 201)).id;
  };
  const first = await create('ann', 'First');
  const second = await create('bob', 'Second');
  Object.assign(environments, { ann: first, cat: first, bob: second, reader: second, admin: second });
  await call('ann', 'POST', `/environments/${first}/members`, { username: 'cat' }, 201);
  const readers = (await call<{ id: string; name: string }[]>('bob', 'GET', `/environments/${second}/groups`)).find((group) => group.name === 'Readers')!;
  await call('bob', 'POST', `/environments/${second}/members`, { username: 'reader', groupId: readers.id }, 201);
});

after(async () => {
  if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(directory, { recursive: true, force: true });
});

async function call<T>(username: string, method: string, route: string, body?: unknown, expected = 200): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ username, is_admin: username === 'admin' }, secret)}`, ...(environments[username] ? { 'X-Environment-Id': environments[username] } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { data: T };
  assert.equal(response.status, expected, `${username} ${method} ${route}: ${JSON.stringify(envelope).slice(0, 300)}`);
  return envelope.data;
}
const details = { title: 'CRM contacts', description: 'Contacts of a CRM', category: 'contacts' };
const document: GraphDocument = { nodes: [
  { id: 'db', kind: 'source.database', x: 0, y: 0, label: 'CRM', config: { connectionId: 'conn-1', database: 'prod' } },
  { id: 'sql', kind: 'query.sql', x: 300, y: 0, config: { sql: 'SELECT * FROM contacts', unknownSetting: 'internal' } },
  { id: 'out', kind: 'output.contacts', x: 600, y: 0, config: { mode: 'live', bookId: 'book-1' } },
], edges: [{ id: 'e1', from: 'db', fromPin: 'db', to: 'sql', toPin: 'db' }] };
const newGraph = (username: string, content: unknown = document) => call<{ id: string }>(username, 'POST', '/graphs', { name: 'CRM', document: content }, 201);
const gallery = (username: string, kind = 'graph') => call<Publication[]>(username, 'GET', `/publications?kind=${kind}`);
const state = (username: string, id: string) => call<PublicationState>(username, 'GET', `/shares/graph/${id}/publication`);

test('a graph published in one environment is found and used in another, without what belongs to the first', async () => {
  const graph = await newGraph('ann');
  assert.equal((await state('ann', graph.id)).publication, null);
  assert.deepEqual(await gallery('bob'), []);
  const published = await call<PublicationState>('ann', 'PUT', `/shares/graph/${graph.id}/publication`, details);
  assert.equal(published.outdated, false);
  assert.deepEqual(published.removed.map((item) => `${item.node}: ${item.setting}`), ['CRM: Connection', 'CRM: Database', 'Contacts output: Address book']);

  const [seen] = await gallery('bob');
  assert.deepEqual([seen.title, seen.category, seen.publisher.displayName, seen.mine, seen.outline.nodes], ['CRM contacts', 'contacts', 'ann', false, ['source.database', 'query.sql', 'output.contacts']]);
  assert.equal((await gallery('ann'))[0].mine, true);
  // The file itself stays closed.
  await call('bob', 'GET', `/graphs/${graph.id}`, undefined, 404);

  const { body } = await call<{ body: string }>('bob', 'POST', `/publications/${seen.id}/use`);
  assert.doesNotMatch(body, /conn-1|prod|book-1|internal/);
  assert.match(body, /SELECT \* FROM contacts/);
  await newGraph('bob', JSON.parse(body));
  await call('ann', 'POST', `/publications/${seen.id}/use`);
  assert.equal((await gallery('bob'))[0].uses, 1);
  await call('ann', 'DELETE', `/shares/graph/${graph.id}/publication`);
  assert.deepEqual(await gallery('bob'), []);
});

test('what is published only changes when its owner updates it, and goes with the file', async () => {
  const graph = await newGraph('ann');
  const route = `/shares/graph/${graph.id}/publication`;
  await call('ann', 'PUT', route, details);
  await call('ann', 'PUT', `/graphs/${graph.id}`, { document: { nodes: document.nodes.slice(0, 1), edges: [] } });
  assert.equal((await state('ann', graph.id)).outdated, true);
  assert.equal((await gallery('bob'))[0].outline.nodes?.length, 3);
  await call('ann', 'PUT', route, { ...details, title: 'Renamed' });
  const [updated] = await gallery('bob');
  assert.deepEqual([updated.title, updated.outline.nodes?.length], ['Renamed', 1]);
  await call('ann', 'DELETE', `/graphs/${graph.id}`);
  assert.deepEqual(await gallery('bob'), []);
});

test('only the owner publishes; readers browse without using; the platform can remove anything', async () => {
  const graph = await newGraph('ann');
  const route = `/shares/graph/${graph.id}/publication`;
  for (const other of ['cat', 'bob']) { await call(other, 'GET', route, undefined, 404); await call(other, 'PUT', route, details, 404); }
  const catId = (await call<{ candidates: { people: { username: string; userId: string }[] } }>('ann', 'GET', `/shares/graph/${graph.id}`)).candidates.people.find((person) => person.username === 'cat')!.userId;
  await call('ann', 'PUT', `/shares/graph/${graph.id}/grants`, { type: 'user', principalId: catId, role: 'editor' });
  await call('cat', 'PUT', route, details, 403);
  for (const wrong of [{ ...details, title: ' ' }, { ...details, description: '' }, { ...details, category: 'other' }, { ...details, title: 'x'.repeat(101) }]) await call('ann', 'PUT', route, wrong, 400);
  const empty = await newGraph('ann', { nodes: [], edges: [] });
  await call('ann', 'PUT', `/shares/graph/${empty.id}/publication`, details, 409);

  await call('ann', 'PUT', route, details);
  const [{ id }] = await gallery('reader');
  assert.deepEqual([(await gallery('bob'))[0].removable, (await gallery('admin'))[0].removable], [false, true]);
  await call('reader', 'POST', `/publications/${id}/use`, undefined, 403);
  await call('reader', 'GET', '/publications?kind=note', undefined, 403);
  await call('bob', 'DELETE', `/publications/${id}`, undefined, 403);
  await call('admin', 'DELETE', `/publications/${id}`);
  await call('bob', 'POST', `/publications/${id}/use`, undefined, 404);
});

test('documents of Notepad are published too, apart from graphs', async () => {
  const note = await call<{ id: string }>('ann', 'POST', '/notes', { kind: 'text', body: '# Checklist\n- one' }, 201);
  await call('ann', 'PUT', `/shares/note/${note.id}/publication`, { title: 'Checklist', description: 'A list' });
  assert.deepEqual(await gallery('bob'), []);
  const [seen] = await gallery('bob', 'note');
  assert.deepEqual([seen.category, seen.outline], [null, { noteKind: 'text' }]);
  assert.equal((await call<{ body: string }>('bob', 'POST', `/publications/${seen.id}/use`)).body, '# Checklist\n- one');
  await call('ann', 'DELETE', `/notes/${note.id}`);
  assert.deepEqual(await gallery('bob', 'note'), []);
});

test('secrets typed in a graph and what would start by itself are taken out', async () => {
  const { publicGraph } = await import('../src/modules/publications/publications.sanitize');
  const clean = (kind: string, config: Record<string, unknown>) => {
    const { document: result, removed } = publicGraph({ nodes: [{ id: 'n', kind, x: 0, y: 0, config }], edges: [] });
    return { config: result.nodes[0].config, removed: removed.map((item) => item.setting) };
  };
  assert.deepEqual(clean('source.http', { url: 'https://me:pw@api.test/v1?q=paris&api_key=abc&author=x#top', method: 'POST', headers: '{"Accept":"text/csv","X-Api-Key":"abc"}', body: '{"token":"abc"}' }), {
    config: { url: 'https://api.test/v1?q=paris&author=x#top', method: 'POST', headers: '{"Accept":"text/csv"}' }, removed: ['URL', 'Headers (JSON)', 'Request body'] });
  assert.deepEqual(clean('api.request', { path: '/v2/{kind}?access_token=abc', parameters: 'q={query}\nkey=abc\ntoken={token}' }), {
    config: { path: '/v2/{kind}', parameters: 'q={query}\ntoken={token}' }, removed: ['Path', 'Parameters'] });
  assert.deepEqual(clean('mail.send', { accountId: 'a', to: 'boss@example.com', cc: '{email}', subject: 'Hi' }), { config: { cc: '{email}', subject: 'Hi' }, removed: ['Send from', 'To'] });
  assert.deepEqual(clean('tasks.on-create', { active: true, boardId: 'b', example: 'Call Ann' }), { config: { active: false }, removed: ['Active', 'Board', 'Example'] });
  assert.deepEqual(clean('source.folder', { path: '/srv/private' }), { config: {}, removed: ['Path'] });
  assert.deepEqual(clean('bind.contact', { bindings: { photo: { mode: 'image', source: 'folder', folderId: 'f', prefix: '', column: 'photo' }, name: { mode: 'column', column: 'n' } } }), {
    config: { bindings: { photo: { mode: 'image', source: 'folder', folderId: '', prefix: '', column: 'photo' }, name: { mode: 'column', column: 'n' } } }, removed: ['Image folder'] });
});
