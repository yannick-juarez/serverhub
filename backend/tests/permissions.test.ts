import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { EnvironmentAccess, EnvironmentMember } from '../src/modules/environments/environments.service';
import type { PermissionGroup } from '../src/modules/environments/groups.service';
import type { Permissions } from '../src/modules/environments/permissions';

const originalCwd = process.cwd();
const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-permissions-test-')));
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
  const { createUser, updateUserRole } = await import('../src/modules/users/users.service');
  for (const name of ['boss', 'owner', 'intern', 'lead', 'guest']) ids.set(name, (await createUser(name, 'password', 'none')).user_id);
  await updateUserRole('boss', true, 'owner');
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  environment = await call('owner', 'POST', '/environments', { name: 'Team', visibility: 'public', groups: [
    { name: 'Visitors', permissions: { defaultLevel: 'read', apps: { graph: 'none' }, settings: [] } },
  ] }, 201);
});

after(async () => {
  if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(directory, { recursive: true, force: true });
});

let last: { code?: string } = {};
async function call<T>(username: string, method: string, route: string, body?: unknown, expected = 200, target = environment?.id): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ username }, secret)}`, ...(target ? { 'X-Environment-Id': target } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { data: T; code?: string };
  assert.equal(response.status, expected, `${username} ${method} ${route}: ${JSON.stringify(envelope).slice(0, 300)}`);
  last = envelope;
  return envelope.data;
}
const allow = (defaultLevel: Permissions['defaultLevel'], apps: Permissions['apps'] = {}, settings: Permissions['settings'] = []): Permissions => ({ defaultLevel, apps, settings });
const group = async (name: string, permissions: Permissions): Promise<PermissionGroup> =>
  (await call<PermissionGroup[]>('owner', 'POST', `/environments/${environment.id}/groups`, { name, permissions }, 201)).find((item) => item.name === name)!;
const join = (username: string, groupId: string | null) =>
  call('owner', 'POST', `/environments/${environment.id}/members`, { username, role: 'member', groupId }, 201);
const place = (username: string, groupId: string | null, role = 'member', by = 'owner', expected = 200) =>
  call<EnvironmentMember[]>(by, 'PATCH', `/environments/${environment.id}/members/${ids.get(username)}`, { role, groupId }, expected);

test('whoever joins a public environment gets its default group: read, write and refused apps', async () => {
  const access = await call<EnvironmentAccess>('guest', 'POST', `/public-environments/${environment.id}/join`, {}, 201, '');
  assert.deepEqual([access.canManage, access.group?.name, access.permissions.apps], [false, 'Visitors', { graph: 'none' }]);

  await call('guest', 'GET', '/notes');
  await call('guest', 'POST', '/notes', { title: 'x' }, 403);
  assert.equal(last.code, 'APP_READ_ONLY');
  await call('guest', 'GET', '/graphs', undefined, 403);
  assert.equal(last.code, 'APP_FORBIDDEN');
  // What graphs bring to an app is read with that app.
  assert.deepEqual(await call('guest', 'GET', '/graphs/contact-sources'), []);
  await call('guest', 'POST', '/graphs', { name: 'x' }, 403);
  await call('guest', 'POST', '/messages/workspaces/' + environment.id + '/channels', { name: 'x' }, 403);
  await call('owner', 'POST', '/graphs', { name: 'x' }, 201);
});

test('settings are changed area by area', async () => {
  const { id } = await group('Editors', allow('write', {}, ['general', 'banner']));
  await join('intern', id);
  const route = `/environments/${environment.id}`;
  await call('intern', 'PATCH', route, { description: 'New' });
  await call('intern', 'PATCH', route, { banner: null });
  await call('intern', 'PATCH', route, { description: 'New', apps: ['notes'] }, 403);
  assert.equal(last.code, 'ENVIRONMENT_PERMISSION');
  await call('intern', 'PATCH', '/preferences', { appEnabledById: { mail: false } }, 403);
  await call('intern', 'POST', '/connections/db/test', {}, 403);
  await call('intern', 'GET', `${route}/groups`, undefined, 403);
  await call('intern', 'GET', `${route}/invitations`, undefined, 403);
  await call('intern', 'DELETE', route, undefined, 403);
  // The order of the dock stays one's own, and cannot touch the others'.
  await call('intern', 'PATCH', '/preferences', { sideDockNavOrderByUser: { intern: ['notes'], owner: ['mail'] } });
  assert.deepEqual((await call<Record<string, unknown>>('owner', 'GET', '/preferences')).sideDockNavOrderByUser, { intern: ['notes'] });
});

test('nobody gives more access than they have', async () => {
  const lead = await group('Leads', allow('write', { graph: 'read' }, ['members']));
  const full = await group('IT', allow('write', {}, ['sources']));
  await join('lead', lead.id);
  const invitations = `/environments/${environment.id}/invitations`;
  await place('intern', full.id, 'member', 'lead', 403);
  await place('intern', null, 'admin', 'lead', 403);
  await place('lead', full.id, 'member', 'lead', 403);
  await call('lead', 'POST', invitations, { invitations: [{ email: 'a@example.test', groupId: full.id }] }, 403);
  await call('lead', 'POST', invitations, { invitations: [{ email: 'a@example.test', role: 'admin' }] }, 403);
  await call('lead', 'POST', invitations, { invitations: [{ email: 'a@example.test', groupId: lead.id }] }, 201);
  await call('lead', 'POST', `/environments/${environment.id}/groups`, { name: 'Mine', permissions: allow('write') }, 403);
  await call('lead', 'PATCH', `/environments/${environment.id}/groups/${lead.id}`, { permissions: allow('write', {}, ['sources']) }, 403);
  await call('lead', 'DELETE', `/environments/${environment.id}/members/${ids.get('owner')}`, undefined, 403);
  // The intern may change the general settings, the lead may not: out of reach.
  await call('lead', 'DELETE', `/environments/${environment.id}/members/${ids.get('intern')}`, undefined, 403);
  await place('intern', null);
  await place('intern', lead.id, 'member', 'lead');
});

test('groups are checked, and their members fall back to the default one', async () => {
  const route = `/environments/${environment.id}/groups`;
  for (const permissions of [null, {}, allow('admin' as 'write'), allow('read', { 'Bad id': 'read' }), allow('read', {}, ['root' as 'apps'])]) {
    await call('owner', 'POST', route, { name: 'Wrong', permissions }, 400);
  }
  await call('owner', 'POST', route, { name: 'visitors', permissions: allow('read') }, 409);
  const { id } = await group('Short-lived', allow('write'));
  await place('intern', id);
  await call('intern', 'POST', '/graphs', { name: 'mine' }, 201);
  const list = await call<PermissionGroup[]>('owner', 'DELETE', `${route}/${id}`);
  assert.equal(list.find((item) => item.isDefault)!.memberCount, 2);
  await call('intern', 'GET', '/graphs', undefined, 403);
  await call('owner', 'DELETE', `${route}/${list.find((item) => item.isDefault)!.id}`, undefined, 409);
  const other = await call<EnvironmentAccess>('owner', 'POST', '/environments', { name: 'Other' }, 201);
  const [foreign] = await call<PermissionGroup[]>('owner', 'GET', `/environments/${other.id}/groups`);
  await place('intern', foreign.id, 'member', 'owner', 404);
});

test('a graph never does what its editor could not', async () => {
  const { id } = await group('Graph makers', allow('none', { graph: 'write' }));
  await place('intern', id);
  const document = { nodes: [{ id: 'in', kind: 'contacts.list', x: 0, y: 0, config: {} }], edges: [] };
  const { definitionsByKind } = await import('../src/modules/graphs/graphs.catalog');
  const { appScope } = await import('../src/modules/environments/permissions');
  const store = await import('../src/modules/graphs/graphs.store');
  assert.deepEqual(appScope({ apps: null, permissions: allow('none', { graph: 'write', notes: 'read' }) }), { apps: ['graph', 'notes'], writableApps: ['graph'] });
  if (!definitionsByKind.has('contacts.list')) document.nodes = [];
  const graph = await call<{ id: string }>('intern', 'POST', '/graphs', { name: 'Mine', document }, 201);
  assert.deepEqual(store.graphScope(environment.id, graph.id), { apps: ['graph'], writableApps: ['graph'] });
  assert.ok(!('run_scope' in graph));
  await call('owner', 'PUT', `/graphs/${graph.id}`, { document });
  assert.ok(store.graphScope(environment.id, graph.id).apps!.includes('contacts'), 'saved by an administrator, it does what they can');

  await place('intern', (await group('Graph readers', allow('none', { graph: 'read' }))).id);
  await call('intern', 'PUT', `/graphs/${graph.id}`, { document }, 403);
  await call('intern', 'POST', `/graphs/${graph.id}/execute`, {}, 403);
  // Another document than the saved one could read any source.
  await call('intern', 'POST', '/graphs/run', { document }, 403);
  await call('intern', 'POST', '/graphs/run', { document, graphId: graph.id });
});

test('the server itself is opened to an environment by platform administrators only', async () => {
  assert.equal(environment.serverAccess, false);
  for (const route of ['/services', '/logs', '/monitoring/stats']) {
    await call('owner', 'GET', route, undefined, 403);
    assert.equal(last.code, 'APP_DISABLED', route);
  }
  // Files opens on the environment's own Assets, never on the server.
  assert.deepEqual(await call('owner', 'GET', '/files/root'), { root: '/assets', assets: '/assets', sources: [] });
  for (const target of ['/', '/etc', '/var/www', '~', '~/.ssh', '..', '/assets/..', '/assets/../..', process.cwd()]) {
    if (target === '/') assert.deepEqual(await call('owner', 'GET', '/files?path=/'), []);
    else await call('owner', 'GET', `/files?${new URLSearchParams({ path: target })}`, undefined, target === '~' || target.startsWith('~/') ? 404 : 403);
  }
  assert.deepEqual(await call('owner', 'GET', '/assets'), { assets: [], truncated: false });
  await call('owner', 'POST', '/assets/bindings', {}, 403);
  assert.deepEqual(await call('owner', 'GET', '/interfaces/folders'), [`/environments/${environment.id}`]);
  await call('owner', 'PATCH', `/environments/${environment.id}`, { serverAccess: true }, 403);
  // Even with it, whoever manages the environment only looks: what acts on the whole server is for the platform.
  const { getDb } = await import('../src/modules/storage/db');
  const access = (value: number) => getDb().prepare('UPDATE environments SET server_access = ? WHERE id = ?').run(value, environment.id);
  access(1);
  await call('owner', 'POST', '/services/not-a-real-service/control', { action: 'status' }, 403);
  assert.match(String((last as { error?: string }).error), /admin/i);
  await call('owner', 'POST', '/monitoring/drop-caches', {}, 403);
  assert.match(String((last as { error?: string }).error), /admin/i);
  access(0);
  await call('boss', 'PATCH', `/environments/${environment.id}`, { serverAccess: true });
  await call('owner', 'GET', '/files/root');
  const { environmentApps } = await import('../src/modules/environments/environments.service');
  await call('boss', 'PATCH', `/environments/${environment.id}`, { serverAccess: false });
  assert.ok(!environmentApps(environment.id)!.includes('monitoring'), 'graphs neither');
});

test('platform preferences belong to its administrators', async () => {
  await call('boss', 'PATCH', '/preferences', { userDisplayNames: { guest: 'The Guest' }, filesPreviewMaxMb: 12 });
  await call('owner', 'PATCH', '/preferences', { displaySettings: {} }, 403);
  await call('owner', 'PATCH', '/preferences', { [`messages.returnToSend.${ids.get('guest')}.x`]: true }, 403);
  await call('owner', 'PATCH', '/preferences', { [`messages.returnToSend.${ids.get('owner')}.x`]: true });
  const seen = await call<Record<string, unknown>>('guest', 'GET', '/preferences');
  assert.ok(!Object.keys(seen).some((key) => key.startsWith('messages.') || key === 'filesRoot'));
  assert.deepEqual(seen.userDisplayNames, { guest: 'The Guest' });
  await call('owner', 'POST', `/messages/workspaces/${environment.id}/users`, { username: 'made', password: 'password' }, 403);
});
