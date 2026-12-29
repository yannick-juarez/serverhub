import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { EnvironmentAccess } from '../src/modules/environments/environments.service';
import type { PermissionGroup } from '../src/modules/environments/groups.service';
import type { FileSharing } from '../src/modules/shares/shares.service';

const originalCwd = process.cwd();
const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-shares-test-')));
process.chdir(directory);

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
let environment: EnvironmentAccess;
const ids = new Map<string, string>();

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  ({ closeDb } = await import('../src/modules/storage/db'));
  secret = (await import('../src/config/env')).config.jwt.secret;
  (await import('../src/modules/environments/environments.service')).getPrimaryEnvironmentId();
  const { createUser } = await import('../src/modules/users/users.service');
  for (const name of ['admin1', 'ann', 'bob', 'cat', 'reader', 'outsider']) ids.set(name, (await createUser(name, 'password', 'none')).user_id);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  environment = await call('admin1', 'POST', '/environments', { name: 'Team', groups: [
    { name: 'Members', permissions: { defaultLevel: 'write', apps: {}, settings: [] } },
    { name: 'Readers', permissions: { defaultLevel: 'read', apps: { notes: 'none' }, settings: [] } },
  ] }, 201);
  const readers = (await call<PermissionGroup[]>('admin1', 'GET', `/environments/${environment.id}/groups`)).find((group) => group.name === 'Readers')!;
  ids.set('Readers', readers.id);
  for (const name of ['ann', 'bob', 'cat']) await call('admin1', 'POST', `/environments/${environment.id}/members`, { username: name }, 201);
  await call('admin1', 'POST', `/environments/${environment.id}/members`, { username: 'reader', groupId: readers.id }, 201);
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
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ username }, secret)}`, ...(environment ? { 'X-Environment-Id': environment.id } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { data: T };
  assert.equal(response.status, expected, `${username} ${method} ${route}: ${JSON.stringify(envelope).slice(0, 300)}`);
  return envelope.data;
}
type SharedNote = { id: string; body: string; access: string; shared: boolean; ownerName: string | null; pinned: boolean; updatedAt: string };
const notesOf = async (username: string): Promise<SharedNote[]> => (await call<{ notes: SharedNote[] }>(username, 'GET', '/notes')).notes;
const newNote = (username: string, body: string) => call<SharedNote>(username, 'POST', '/notes', { body }, 201);
const grant = (by: string, file: string, name: string, role: string, type = 'user', expected = 200) =>
  call<FileSharing>(by, 'PUT', `/shares/${file}/grants`, { type, principalId: ids.get(name) ?? name, role }, expected);
const newGraph = (username: string, name: string) => call<{ id: string }>(username, 'POST', '/graphs', { name, document: { nodes: [
  { id: 'out', kind: 'output.contacts', x: 0, y: 0, config: { mode: 'live' } }], edges: [] } }, 201);

test('a note is private until it is shared, then opens with the role given', async () => {
  const note = await newNote('ann', 'Plan');
  await call('ann', 'PATCH', `/notes/${note.id}`, { pinned: true });
  for (const other of ['bob', 'admin1']) {
    assert.deepEqual(await notesOf(other), []);
    await call(other, 'GET', `/notes/${note.id}`, undefined, 404);
    await call(other, 'GET', `/shares/note/${note.id}`, undefined, 404);
    await grant(other, `note/${note.id}`, 'bob', 'editor', 'user', 404);
  }
  await grant('ann', `note/${note.id}`, 'bob', 'viewer');
  const [seen] = await notesOf('bob');
  assert.deepEqual([seen.id, seen.access, seen.ownerName, seen.pinned, seen.shared], [note.id, 'viewer', 'ann', false, true]);
  await call('bob', 'PATCH', `/notes/${note.id}`, { body: 'No' }, 403);
  await grant('bob', `note/${note.id}`, 'cat', 'viewer', 'user', 403);
  await grant('ann', `note/${note.id}`, 'bob', 'editor');
  assert.equal((await call<SharedNote>('bob', 'PATCH', `/notes/${note.id}`, { body: 'Plan B', expectedUpdatedAt: seen.updatedAt })).body, 'Plan B');
  await call('ann', 'PATCH', `/notes/${note.id}`, { body: 'Stale', expectedUpdatedAt: seen.updatedAt }, 409);
  await call('bob', 'PATCH', `/notes/${note.id}`, { pinned: true }, 403);
  await call('bob', 'DELETE', `/notes/${note.id}`, undefined, 403);
  assert.deepEqual(await notesOf('cat'), []);
  // Bob gives it up himself.
  assert.equal(await call('bob', 'DELETE', `/shares/note/${note.id}/grants/user/${ids.get('bob')}`), null);
  await call('bob', 'GET', `/notes/${note.id}`, undefined, 404);
});

test('everyone in the environment, groups, and the limit of the app', async () => {
  const note = await newNote('ann', 'For all');
  const sharing = await call<FileSharing>('ann', 'PUT', `/shares/note/${note.id}/general`, { access: 'viewer' });
  const person = (name: string) => sharing.people.find((item) => item.username === name);
  assert.deepEqual([person('ann')?.role, person('bob')?.role, person('bob')?.via], ['owner', 'viewer', 'environment']);
  // Readers have no access to Notepad: sharing does not open it to them.
  assert.equal(person('reader'), undefined);
  await call('reader', 'GET', `/notes/${note.id}`, undefined, 403);
  await call('reader', 'GET', `/shares/note/${note.id}`, undefined, 403);
  assert.equal((await notesOf('cat')).find((item) => item.id === note.id)?.access, 'viewer');
  await call('ann', 'PUT', `/shares/note/${note.id}/general`, { access: 'everybody' }, 400);
  await call('ann', 'PUT', `/shares/note/${note.id}/general`, { access: 'restricted' });
  await call('cat', 'GET', `/notes/${note.id}`, undefined, 404);
  // Only who may see the groups of the environment shares with one.
  await grant('ann', `note/${note.id}`, 'Readers', 'viewer', 'group', 403);
  await call('ann', 'GET', '/shares/calendar/x', undefined, 404);
});

test('a graph is private by default, with what it shows elsewhere, and opens as it is shared', async () => {
  const graph = await newGraph('ann', 'Sales');
  const listed = async (name: string) => (await call<{ id: string }[]>(name, 'GET', '/graphs')).some((item) => item.id === graph.id);
  const book = async (name: string) => (await call<{ graphId: string }[]>(name, 'GET', '/graphs/contact-sources')).some((item) => item.graphId === graph.id);
  assert.deepEqual([await listed('ann'), await listed('bob'), await book('bob')], [true, false, false]);
  await call('bob', 'GET', `/graphs/${graph.id}`, undefined, 404);
  await call('ann', 'PUT', `/shares/graph/${graph.id}/general`, { access: 'editor' });
  assert.deepEqual([await listed('bob'), await book('bob')], [true, true]);
  await call('bob', 'PUT', `/graphs/${graph.id}`, { name: 'Sales 2' });
  await call('bob', 'DELETE', `/graphs/${graph.id}`, undefined, 403);

  await call('ann', 'PUT', `/shares/graph/${graph.id}/general`, { access: 'viewer' });
  await call('bob', 'GET', `/graphs/${graph.id}`);
  await call('bob', 'PUT', `/graphs/${graph.id}`, { name: 'Sales 3' }, 403);
  await call('bob', 'POST', `/graphs/${graph.id}/execute`, {}, 403);

  await call('ann', 'PUT', `/shares/graph/${graph.id}/general`, { access: 'restricted' });
  assert.deepEqual([await listed('bob'), await book('bob')], [false, false]);
  await call('bob', 'GET', `/graphs/${graph.id}`, undefined, 404);
  await call('bob', 'GET', `/graphs/${graph.id}/outputs/out/rows`, undefined, 404);
  for (const route of ['run', 'export', 'agent-test']) await call('bob', 'POST', `/graphs/${route}`, { document: { nodes: [], edges: [] }, graphId: graph.id, nodeId: 'out' }, 404);

  // A group: administrators see them all, and manage every graph.
  assert.equal(await listed('admin1'), true);
  const shared = await grant('admin1', `graph/${graph.id}`, 'Readers', 'editor', 'group');
  const reader = shared.people.find((item) => item.username === 'reader')!;
  assert.deepEqual([reader.role, reader.via, reader.appLevel], ['viewer', 'group', 'read']);
  await call('reader', 'GET', `/graphs/${graph.id}`);
  await call('reader', 'PUT', `/graphs/${graph.id}`, { name: 'x' }, 403);
  await call('reader', 'PUT', `/shares/graph/${graph.id}/general`, { access: 'editor' }, 403);
});

test('ownership is handed over, and removed members lose what was shared by name', async () => {
  const note = await newNote('ann', 'Mine');
  await call('ann', 'PUT', `/shares/note/${note.id}/owner`, { userId: ids.get('reader') }, 409);
  const after = await call<FileSharing>('ann', 'PUT', `/shares/note/${note.id}/owner`, { userId: ids.get('cat') });
  assert.deepEqual([after.role, after.canManage], ['editor', false]);
  assert.equal((await notesOf('cat')).find((item) => item.id === note.id)?.access, 'owner');
  await call('admin1', 'DELETE', `/environments/${environment.id}/members/${ids.get('ann')}`);
  await call('admin1', 'POST', `/environments/${environment.id}/members`, { username: 'ann' }, 201);
  await call('ann', 'GET', `/notes/${note.id}`, undefined, 404);
  await call('cat', 'DELETE', `/notes/${note.id}`);
});

test('someone invited by email finds the file once they join', async () => {
  const graph = await newGraph('admin1', 'Invited');
  await call('admin1', 'PUT', `/shares/graph/${graph.id}/general`, { access: 'restricted' });
  const invite = (by: string, email: string, role: string, expected = 200) =>
    call<FileSharing & { sent: { token: string }[] }>(by, 'POST', `/shares/graph/${graph.id}/invitations`, { email, role }, expected);
  await invite('admin1', 'nope', 'viewer', 400);
  const first = await invite('admin1', 'Out@Example.com', 'viewer');
  assert.deepEqual(first.invitations, [{ email: 'out@example.com', role: 'viewer' }]);
  assert.equal(first.sent.length, 1);
  // A second time: the link already sent stays the good one.
  assert.equal((await invite('admin1', 'out@example.com', 'editor')).sent.length, 0);
  await call('outsider', 'POST', `/invitations/${first.sent[0].token}/accept`, {});
  assert.equal((await call<{ access: string }>('outsider', 'GET', `/graphs/${graph.id}`)).access, 'editor');
  assert.deepEqual((await call<FileSharing>('admin1', 'GET', `/shares/graph/${graph.id}`)).invitations, []);
  // Withdrawing an invitation withdraws the files with it.
  await invite('admin1', 'late@example.com', 'viewer');
  const [pending] = await call<{ id: string }[]>('admin1', 'GET', `/environments/${environment.id}/invitations`);
  await call('admin1', 'DELETE', `/environments/${environment.id}/invitations/${pending.id}`);
  assert.deepEqual((await call<FileSharing>('admin1', 'GET', `/shares/graph/${graph.id}`)).invitations, []);
  // Ann owns a note but is not trusted with members.
  const note = await newNote('ann', 'x');
  await call('ann', 'POST', `/shares/note/${note.id}/invitations`, { email: 'new@example.com', role: 'viewer' }, 403);
});

/** Same as `call`, from another environment. */
async function from<T>(target: EnvironmentAccess, username: string, method: string, route: string, body?: unknown, expected = 200): Promise<T> {
  const home = environment;
  environment = target;
  try { return await call<T>(username, method, route, body, expected); } finally { environment = home; }
}

test('a graph shown in another environment is viewed there with what it computes, and nothing else of its own', async () => {
  const other = await call<EnvironmentAccess>('ann', 'POST', '/environments', { name: 'Second' }, 201);
  await from(other, 'ann', 'POST', `/environments/${other.id}/members`, { username: 'outsider' }, 201);
  const foreign = await call<EnvironmentAccess>('outsider', 'POST', '/environments', { name: 'Not hers' }, 201);
  const graph = await newGraph('ann', 'Travels');
  const hidden = await newGraph('ann', 'Hidden');
  const file = `graph/${graph.id}`;
  const listed = async (name: string) => (await from<{ id: string; access: string; from?: { name: string; openable: boolean } }[]>(other, name, 'GET', '/graphs'));

  // Only the environments she belongs to are offered, and only to look at.
  const before = await call<FileSharing>('ann', 'GET', `/shares/${file}`);
  assert.deepEqual(before.candidates.environments.map((item) => item.id), [other.id]);
  await grant('ann', file, foreign.id, 'viewer', 'environment', 403);
  await grant('ann', file, environment.id, 'viewer', 'environment', 403);
  await grant('ann', file, other.id, 'editor', 'environment', 409);
  await grant('bob', file, other.id, 'viewer', 'environment', 404);
  await from(other, 'outsider', 'GET', `/graphs/${graph.id}`, undefined, 404);
  assert.deepEqual((await grant('ann', file, other.id, 'viewer', 'environment')).environments.map((item) => item.name), ['Second']);

  assert.deepEqual((await listed('outsider')).map((item) => [item.id, item.access, item.from?.name, item.from?.openable]), [[graph.id, 'viewer', 'Team', false]]);
  assert.equal((await listed('ann'))[0].from?.openable, true);
  assert.equal((await from<{ access: string }>(other, 'outsider', 'GET', `/graphs/${graph.id}`)).access, 'viewer');
  // Even its owner changes it from its own environment only.
  for (const name of ['ann', 'outsider']) {
    await from(other, name, 'PUT', `/graphs/${graph.id}`, { name: 'Taken' }, 403);
    await from(other, name, 'DELETE', `/graphs/${graph.id}`, undefined, 403);
    await from(other, name, 'POST', `/graphs/${graph.id}/execute`, {}, 403);
    await from(other, name, 'PUT', `/graphs/${graph.id}/outputs/out/records/a`, { contact: {} }, 403);
    await from(other, name, 'POST', '/graphs/agent-test', { graphId: graph.id, nodeId: 'out', document: { nodes: [], edges: [] } }, 403);
    await from(other, name, 'GET', `/graphs/${hidden.id}`, undefined, 404);
  }
  // Whatever document is sent, the saved one runs.
  const ran = await from<{ nodes: Record<string, unknown> }>(other, 'outsider', 'POST', '/graphs/run', { graphId: graph.id, document: { nodes: [{ id: 'evil', kind: 'source.contacts', x: 0, y: 0, config: {} }], edges: [] } });
  assert.deepEqual(Object.keys(ran.nodes), ['out']);
  assert.deepEqual((await from<{ graphId: string; readOnly: boolean }[]>(other, 'outsider', 'GET', '/graphs/contact-sources')).map((item) => [item.graphId, item.readOnly]), [[graph.id, true]]);

  // The panel over there tells where it comes from, not who has access.
  const panel = await from<FileSharing>(other, 'outsider', 'GET', `/shares/${file}`);
  assert.deepEqual([panel.from?.name, panel.canManage, panel.people.map((item) => item.username), panel.environments.map((item) => item.id)], ['Team', false, ['ann'], [other.id]]);
  await from(other, 'outsider', 'PUT', `/shares/${file}/general`, { access: 'editor' }, 404);
  await from(other, 'outsider', 'DELETE', `/shares/${file}/grants/environment/${other.id}`, undefined, 403);
  // Its administrators can take it out of there.
  assert.equal(await from(other, 'ann', 'DELETE', `/shares/${file}/grants/environment/${other.id}`), null);
  await from(other, 'outsider', 'GET', `/graphs/${graph.id}`, undefined, 404);
  assert.deepEqual(await listed('outsider'), []);
  await grant('ann', file, other.id, 'viewer', 'environment');
  await call('ann', 'DELETE', `/graphs/${graph.id}`);
  assert.deepEqual(await listed('outsider'), []);

  // Documents hold nothing but themselves: they can be changed from there.
  const note = await newNote('ann', 'Minutes');
  await grant('ann', `note/${note.id}`, other.id, 'viewer', 'environment');
  await from(other, 'outsider', 'PATCH', `/notes/${note.id}`, { body: 'No' }, 403);
  await grant('ann', `note/${note.id}`, other.id, 'editor', 'environment');
  assert.equal((await from<SharedNote>(other, 'outsider', 'PATCH', `/notes/${note.id}`, { body: 'Minutes, read' })).ownerName, 'ann');
  assert.equal((await call<SharedNote>('ann', 'GET', `/notes/${note.id}`)).body, 'Minutes, read');
  await from(other, 'outsider', 'DELETE', `/notes/${note.id}`, undefined, 403);
  assert.deepEqual((await from<{ notes: { id: string }[] }>(other, 'outsider', 'GET', '/notes')).notes.map((item) => item.id), [note.id]);
  // Gone with the environment it was shown in.
  await from(other, 'ann', 'DELETE', `/environments/${other.id}`);
  assert.deepEqual((await call<FileSharing>('ann', 'GET', `/shares/note/${note.id}`)).environments, []);
});

type Logged = { action: string; detail: { from?: string; to?: string; target?: string; access?: string; role?: string }; since: string; at: string; actor: { username: string } | null };
const logOf = (by: string, file: string, expected = 200) => call<Logged[]>(by, 'GET', `/history/${file}`, undefined, expected);
const told = (events: Logged[]) => [...events].reverse().map((event) => `${event.actor?.username ?? '?'} ${event.action}`);

test('a file tells who did what, one line for work done in a row', async () => {
  const graph = await newGraph('ann', 'Stock');
  const file = `graph/${graph.id}`;
  const draw = (by: string, x: number) => call(by, 'PUT', `/graphs/${graph.id}`, { document: { nodes: [{ id: 'out', kind: 'output.contacts', x, y: 0, config: { mode: 'live' } }], edges: [] } });
  for (const x of [1, 2, 3]) await draw('ann', x);
  await draw('ann', 3); // Nothing changed.
  await logOf('bob', file, 404);
  await grant('ann', file, 'bob', 'editor');
  await grant('ann', file, 'new@example.test', 'viewer', 'email', 404);
  await draw('bob', 4);
  await call('bob', 'PUT', `/graphs/${graph.id}`, { name: 'Stock A' });
  await call('bob', 'PUT', `/graphs/${graph.id}`, { name: 'Stock B' });
  await draw('ann', 5);
  await call('ann', 'PUT', `/shares/${file}/general`, { access: 'viewer' });
  const events = await logOf('ann', file);
  assert.deepEqual(told(events), ['ann created', 'ann edited', 'ann shared', 'bob edited', 'bob renamed', 'ann edited', 'ann access']);
  const find = (action: string) => events.find((event) => event.action === action)!;
  assert.deepEqual(find('renamed').detail, { from: 'Stock', to: 'Stock B' });
  assert.deepEqual([find('shared').detail.target, find('shared').detail.role, find('access').detail.access], ['bob', 'editor', 'viewer']);
  const first = events.filter((event) => event.action === 'edited').at(-1)!;
  assert.ok(first.at > first.since);
  // A name put back is not a renaming.
  await call('bob', 'PUT', `/graphs/${graph.id}`, { name: 'Stock C' });
  await call('bob', 'PUT', `/graphs/${graph.id}`, { name: 'Stock B' });
  assert.equal((await logOf('cat', file)).filter((event) => event.action === 'renamed').length, 1);
  await call('ann', 'GET', '/history/calendar/x', undefined, 404);
  // Set up by the first event there is, it lists that file once.
  (await import('../src/modules/storage/db')).getDb().exec('DROP TABLE file_events');
  closeDb();
  const next = await newGraph('ann', 'First recorded');
  assert.deepEqual(told(await logOf('ann', `graph/${next.id}`)), ['ann created']);
  assert.deepEqual(told(await logOf('ann', file)), ['ann created']);
  await call('ann', 'DELETE', `/graphs/${graph.id}`);
  await logOf('ann', file, 404);
});

test('what is not for everyone stays out of the history they see', async () => {
  const note = await newNote('ann', '');
  const file = `note/${note.id}`;
  // Typing the first line of a new note is not renaming it.
  for (const body of ['Pl', 'Plan', 'Plan\nMore']) await call('ann', 'PATCH', `/notes/${note.id}`, { body });
  await call('ann', 'PATCH', `/notes/${note.id}`, { pinned: true });
  await grant('ann', file, 'bob', 'editor');
  const other = await call<EnvironmentAccess>('ann', 'POST', '/environments', { name: 'Elsewhere' }, 201);
  await from(other, 'ann', 'POST', `/environments/${other.id}/members`, { username: 'outsider' }, 201);
  await grant('ann', file, other.id, 'editor', 'environment');
  await call('bob', 'PATCH', `/notes/${note.id}`, { body: 'Plan B\nMore' });
  await from(other, 'outsider', 'PATCH', `/notes/${note.id}`, { body: 'Plan B\nMore, again' });
  assert.deepEqual(told(await logOf('ann', file)), ['ann created', 'ann edited', 'ann shared', 'ann shared', 'bob renamed', 'outsider edited']);
  // Other members are not told about the other environments.
  assert.deepEqual(told(await logOf('bob', file)), ['ann created', 'ann edited', 'ann shared', 'bob renamed', 'outsider edited']);
  // Over there, nothing about sharing, and nobody they do not know but the owner.
  assert.deepEqual(told(await from<Logged[]>(other, 'outsider', 'GET', `/history/${file}`)), ['ann created', 'ann edited', '? renamed', 'outsider edited']);
  await call('reader', 'GET', `/history/${file}`, undefined, 403);
});

test('table files have a history too', async () => {
  const add = async (name: string, content: string, extra: object = {}) => {
    const { id } = await call<{ id: string }>('ann', 'POST', '/interfaces/uploads', { name, destination: '/', size: content.length, ...extra }, 201);
    const sent = await fetch(`${origin}/interfaces/uploads/${id}?offset=0`, { method: 'PUT', body: content,
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${jwt.sign({ username: 'ann' }, secret)}`, 'X-Environment-Id': environment.id } });
    assert.equal(sent.status, 200);
    return call<{ id: string; revision: number }>('ann', 'POST', `/interfaces/uploads/${id}/complete`, undefined, 201);
  };
  const file = await add('prices.csv', 'a,b\n');
  await add('prices.csv', 'a,b\n1,2\n', { fileId: file.id, revision: file.revision });
  await call('bob', 'PATCH', `/interfaces/files/${file.id}`, { name: 'prices 2027' });
  const events = await logOf('cat', `table/${file.id}`);
  assert.deepEqual(told(events), ['ann created', 'ann edited', 'bob renamed']);
  assert.equal(events[0].detail.to, 'prices 2027.csv');
  await logOf('cat', 'table/nothing', 404);
});
