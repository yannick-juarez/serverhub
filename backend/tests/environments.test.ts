import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { EnvironmentAccess, EnvironmentMember } from '../src/modules/environments/environments.service';
import type { StoredCalendar, StoredCalendarEvent, StoredCalendarTag, StoredTask } from '../src/modules/storage/storage.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-environments-test-'));
process.chdir(temporaryDirectory);
let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
const users = new Map<string, string>();

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  const { getPrimaryEnvironmentId } = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  getPrimaryEnvironmentId();
  for (const username of ['owner', 'family', 'outsider']) {
    users.set(username, (await createUser(username, 'password', 'none')).user_id);
  }
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

interface Options { method?: string; body?: unknown; environment?: string; expected?: number; code?: string; expectedError?: string; admin?: boolean }

async function call<T>(username: string, route: string, options: Options = {}): Promise<T> {
  const { method = 'GET', body, environment, expected = 200, code, expectedError, admin = false } = options;
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt.sign({ username: admin ? 'admin' : username, is_admin: admin }, secret)}`,
      ...(environment ? { 'X-Environment-Id': environment } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { success: boolean; data: T; error?: string; code?: string };
  assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(envelope)}`);
  if (code) assert.equal(envelope.code, code);
  if (expectedError) assert.equal(envelope.error, expectedError);
  return envelope.data;
}

const create = (username: string, name: string, apps: string[] | null = null) =>
  call<EnvironmentAccess>(username, '/environments', { method: 'POST', body: { name, apps }, expected: 201 });

test('starting a task via HTTP respects environment isolation and validates replacements', async () => {
  const home = await create('owner', 'Task start home');
  const work = await create('owner', 'Task start work');
  const homeTask = await call<StoredTask>('owner', '/calendar/tasks', {
    method: 'POST', body: { title: 'Start me', target_count: 3 }, environment: home.id, expected: 201,
  });
  const workTask = await call<StoredTask>('owner', '/calendar/tasks', {
    method: 'POST', body: { title: 'Other environment' }, environment: work.id, expected: 201,
  });
  const route = `/calendar/tasks/${homeTask.task_id}/start`;
  await call('outsider', route, { method: 'POST', body: {}, environment: home.id, expected: 403 });
  await call('owner', route, { method: 'POST', body: { replace_task_id: 3 }, environment: home.id, expected: 400 });
  await call('owner', route, { method: 'POST', body: {}, environment: work.id, expected: 404 });
  await call('owner', route, { method: 'POST', body: { replace_task_id: workTask.task_id }, environment: home.id, expected: 404 });
  const result = await call<{ started: StoredTask; completed: StoredTask | null }>('owner', route, {
    method: 'POST', body: {}, environment: home.id,
  });
  assert.equal(result.started.status, 'in_progress');
  assert.equal(result.started.current_count, 0);
  assert.equal(result.completed, null);
  await call('owner', route, { method: 'POST', body: {}, environment: home.id, expected: 409 });
  const replacement = await call<StoredTask>('owner', '/calendar/tasks', {
    method: 'POST', body: { title: 'Next task' }, environment: home.id, expected: 201,
  });
  const swapped = await call<{ started: StoredTask; completed: StoredTask | null }>(
    'owner', `/calendar/tasks/${replacement.task_id}/start`, {
      method: 'POST', body: { replace_task_id: homeTask.task_id }, environment: home.id,
    },
  );
  assert.equal(swapped.started.task_id, replacement.task_id);
  assert.equal(swapped.completed?.status, 'done');
  assert.equal(swapped.completed?.current_count, 3);
  closeDb();
  const saved = await call<StoredTask[]>('owner', '/calendar/tasks', { environment: home.id });
  assert.equal(saved.find((task) => task.task_id === replacement.task_id)?.status, 'in_progress');
  assert.equal(saved.find((task) => task.task_id === homeTask.task_id)?.status, 'done');
});

test('contact avatar settings are persistent, environment-scoped and managed by administrators', async () => {
  const home = await create('owner', 'Contact settings home');
  const work = await create('owner', 'Contact settings work');
  const settings = '/contacts/settings';
  await call('owner', `/environments/${home.id}/members`, {
    method: 'POST', body: { username: 'family', role: 'member' }, expected: 201,
  });
  assert.deepEqual(await call('owner', settings, { environment: home.id }), { avatarShape: 'square' });
  assert.deepEqual(await call('owner', settings, { method: 'PUT', body: { avatarShape: 'round' }, environment: home.id }), { avatarShape: 'round' });
  assert.deepEqual(await call('family', settings, { environment: home.id }), { avatarShape: 'round' });
  assert.deepEqual(await call('owner', settings, { environment: work.id }), { avatarShape: 'square' });
  await call('family', settings, { method: 'PUT', body: { avatarShape: 'square' }, environment: home.id, expected: 403 });
  await call('outsider', settings, { environment: home.id, expected: 403, code: 'ENVIRONMENT_FORBIDDEN' });
  await call('owner', settings, { method: 'PUT', body: { avatarShape: 'triangle' }, environment: home.id, expected: 400 });
  closeDb();
  assert.deepEqual(await call('owner', settings, { environment: home.id }), { avatarShape: 'round' });
  assert.deepEqual(await call('owner', settings, { method: 'PUT', body: { avatarShape: 'square' }, environment: home.id }), { avatarShape: 'square' });
  await call('owner', `/environments/${home.id}`, { method: 'DELETE' });
  const { getDb } = await import('../src/modules/storage/db');
  const row = getDb().prepare('SELECT COUNT(*) AS count FROM contact_settings WHERE environment_id = ?').get(home.id) as { count: number };
  assert.equal(row.count, 0);
});

test('creators administer their environments and members only see theirs', async () => {
  const famille = await create('owner', 'Famille');
  assert.equal(famille.role, 'admin');
  assert.equal(famille.canManage, true);
  assert.deepEqual((await call<EnvironmentAccess[]>('outsider', '/environments')).map((env) => env.id), []);
  await call('outsider', `/environments/${famille.id}`, { expected: 403, code: 'ENVIRONMENT_FORBIDDEN', expectedError: 'You do not have access to this environment.' });

  const members = await call<EnvironmentMember[]>('owner', `/environments/${famille.id}/members`, {
    method: 'POST', body: { username: 'family', role: 'member' }, expected: 201,
  });
  assert.equal(members.length, 2);
  const access = await call<EnvironmentAccess>('family', `/environments/${famille.id}`);
  assert.equal(access.canManage, false);
  await call('family', `/environments/${famille.id}`, { method: 'PATCH', body: { name: 'Pirate' }, expected: 403 });
  await call('owner', `/environments/${famille.id}/members/${users.get('owner')}`, { method: 'DELETE', expected: 409, expectedError: 'The environment must retain at least one administrator.' });
  await call('family', `/environments/${famille.id}/members/${users.get('family')}`, { method: 'DELETE' });
  await call('family', `/environments/${famille.id}`, { expected: 403 });
  assert.ok((await call<EnvironmentAccess[]>('outsider', '/environments', { admin: true })).some((env) => env.id === famille.id),
    'platform admins see every environment');
});

test('calendar and contacts data are isolated per environment', async () => {
  const home = await create('owner', 'Maison');
  const shop = await create('owner', 'Shopify');
  const contact = {
    kind: 'person', name: 'Client', givenName: '', familyName: '', jobTitle: '', birthday: '', notes: '', favorite: false,
    relations: [], tags: [], emails: [], phones: [], socials: [], addresses: [],
  };
  await call('owner', '/contacts', { method: 'POST', body: contact, environment: shop.id, expected: 201 });
  await call('owner', '/calendar/calendars', { method: 'POST', body: { name: 'Livraison', color: '#ff0000' }, environment: shop.id, expected: 201 });

  assert.equal((await call<unknown[]>('owner', '/contacts', { environment: shop.id })).length, 1);
  assert.equal((await call<unknown[]>('owner', '/contacts', { environment: home.id })).length, 0);
  const homeCalendars = await call<Array<{ name: string }>>('owner', '/calendar/calendars', { environment: home.id });
  const shopCalendars = await call<Array<{ name: string }>>('owner', '/calendar/calendars', { environment: shop.id });
  assert.ok(shopCalendars.some((calendar) => calendar.name === 'Livraison'));
  assert.ok(!homeCalendars.some((calendar) => calendar.name === 'Livraison'));

  await call('outsider', '/contacts', { environment: shop.id, expected: 403, code: 'ENVIRONMENT_FORBIDDEN' });
  await call('owner', '/contacts', { environment: 'missing', expected: 404, code: 'ENVIRONMENT_NOT_FOUND' });

  await call('owner', `/environments/${shop.id}`, { method: 'DELETE' });
  await call('owner', '/contacts', { environment: shop.id, expected: 404 });
});

test('applications disabled in an environment are rejected by the API', async () => {
  const family = await create('owner', 'Famille sans admin', ['calendar', 'messages']);
  await call('owner', '/calendar/calendars', { environment: family.id });
  await call('owner', '/contacts', { environment: family.id, expected: 403, code: 'APP_DISABLED' });
  await call('owner', '/cron', { environment: family.id, expected: 403, code: 'APP_DISABLED', admin: true });
  await call('owner', `/messages/workspaces/${family.id}/state`);
  await call('outsider', `/messages/workspaces/${family.id}/state`, { expected: 403 });

  await call('owner', `/environments/${family.id}`, { method: 'PATCH', body: { apps: ['calendar'] } });
  await call('owner', `/messages/workspaces/${family.id}/state`, { expected: 403, code: 'APP_DISABLED' });
  await call('owner', `/environments/${family.id}`, { method: 'PATCH', body: { apps: null } });
  await call('owner', '/contacts', { environment: family.id });
});

test('Graph, Files and Sources come with every environment, Monitoring only with server access', async () => {
  const small = await create('owner', 'Petit', ['calendar']);
  assert.deepEqual(small.apps, ['calendar', 'graph', 'folders', 'sources']);
  await call('owner', '/graphs', { environment: small.id });
  const { isAppEnabled } = await import('../src/modules/environments/permissions');
  assert.equal(isAppEnabled({ apps: small.apps, serverAccess: false }, 'folders'), true);
  assert.equal(isAppEnabled({ apps: null, serverAccess: false }, 'monitoring'), false);
  assert.equal(isAppEnabled({ apps: ['calendar'] }, 'graph'), false, 'the narrower scope of a graph is not widened');
});

test('planning tags support multiple assignments, validated edits and environment isolation', async () => {
  const home = await create('owner', 'Tag home');
  const work = await create('owner', 'Tag work');
  const homeOptions = { environment: home.id };
  const workOptions = { environment: work.id };
  const tagsRoute = '/calendar/tags';
  const first = await call<StoredCalendarTag>('owner', tagsRoute, {
    ...homeOptions, method: 'POST', body: { name: 'Urgent', color: '#ef4444' }, expected: 201,
  });
  const second = await call<StoredCalendarTag>('owner', tagsRoute, {
    ...homeOptions, method: 'POST', body: { name: 'Work', color: '#3b82f6' }, expected: 201,
  });
  assert.deepEqual(await call('owner', tagsRoute, workOptions), []);
  await call('outsider', tagsRoute, { ...homeOptions, expected: 403 });
  for (const body of [{ name: ' ', color: '#ef4444' }, { name: 'Bad', color: 'red' }, { name: 7, color: '#ef4444' }]) {
    await call('owner', tagsRoute, { ...homeOptions, method: 'POST', body, expected: 400 });
  }
  await call('owner', `${tagsRoute}/${first.tag_id}`, {
    ...workOptions, method: 'PATCH', body: { name: 'Forbidden' }, expected: 404,
  });
  await call('owner', `${tagsRoute}/${first.tag_id}`, { ...workOptions, method: 'DELETE', expected: 404 });
  const renamed = await call<StoredCalendarTag>('owner', `${tagsRoute}/${first.tag_id}`, {
    ...homeOptions, method: 'PATCH', body: { name: 'Renamed' },
  });
  assert.equal(renamed.name, 'Renamed');
  assert.equal(renamed.color, '#ef4444');
  await call('owner', `${tagsRoute}/${first.tag_id}`, {
    ...homeOptions, method: 'PATCH', body: { color: null }, expected: 400,
  });

  const homeCalendar = (await call<StoredCalendar[]>('owner', '/calendar/calendars', homeOptions))[0];
  const workCalendar = (await call<StoredCalendar[]>('owner', '/calendar/calendars', workOptions))[0];
  const eventBody = {
    calendar_id: homeCalendar.calendar_id, title: 'Tagged event',
    start_at: '2026-12-09T09:00:00Z', end_at: '2026-12-09T10:00:00Z',
    tag_ids: [first.tag_id, second.tag_id, first.tag_id],
  };
  const event = await call<StoredCalendarEvent>('owner', '/calendar/events', {
    ...homeOptions, method: 'POST', body: eventBody, expected: 201,
  });
  assert.deepEqual(event.tag_ids, [first.tag_id, second.tag_id]);
  const eventRoute = `/calendar/events/${event.event_id}`;
  const updated = await call<StoredCalendarEvent>('owner', eventRoute, {
    ...homeOptions, method: 'PATCH', body: { title: 'Changed title' },
  });
  assert.deepEqual(updated.tag_ids, event.tag_ids, 'unrelated updates preserve tags');
  for (const [tag_ids, expected] of [['bad', 400], [null, 400], [[42], 400], [['missing'], 404]] as const) {
    await call('owner', eventRoute, { ...homeOptions, method: 'PATCH', body: { tag_ids }, expected });
  }
  await call('owner', '/calendar/events', {
    ...workOptions, method: 'POST', body: { ...eventBody, calendar_id: workCalendar.calendar_id }, expected: 404,
  });
  await call('owner', eventRoute, { ...workOptions, method: 'PATCH', body: { tag_ids: [] }, expected: 404 });
  closeDb();
  assert.deepEqual((await call<StoredCalendarEvent[]>('owner', '/calendar/events', homeOptions))[0].tag_ids, event.tag_ids);
  await call('owner', `${tagsRoute}/${first.tag_id}`, { ...homeOptions, method: 'DELETE' });
  const remaining = await call<StoredCalendarEvent[]>('owner', '/calendar/events', homeOptions);
  assert.equal(remaining.length, 1, 'deleting tags preserves events');
  assert.deepEqual(remaining[0].tag_ids, [second.tag_id]);
  const cleared = await call<StoredCalendarEvent>('owner', eventRoute, {
    ...homeOptions, method: 'PATCH', body: { tag_ids: [] },
  });
  assert.deepEqual(cleared.tag_ids, []);
  await call('owner', `/environments/${home.id}`, { method: 'DELETE' });
  const { getDb } = await import('../src/modules/storage/db');
  assert.equal((getDb().prepare('SELECT count(*) AS count FROM calendar_tags WHERE environment_id = ?').get(home.id) as { count: number }).count, 0);
});

test('app and dock preferences belong to one environment, platform preferences to all', async () => {
  type Preferences = Record<string, unknown>;
  const first = await create('owner', 'Dock A');
  const second = await create('owner', 'Dock B');
  const patch = (environment: string, body: Preferences) =>
    call<Preferences>('owner', '/preferences', { method: 'PATCH', environment, body });
  const read = (environment: string) => call<Preferences>('owner', '/preferences', { environment });

  const order = { owner: ['notes', 'files'] };
  const saved = await patch(first.id, { appEnabledById: { mail: false }, sideDockNavOrderByUser: { ...order, family: ['mail'] } });
  await call('owner', '/preferences', { method: 'PATCH', environment: first.id, body: { dockTestShared: 1 }, expected: 403 });
  await call('owner', '/preferences', { method: 'PATCH', environment: first.id, body: { dockTestShared: 1 }, admin: true });
  assert.deepEqual(saved.appEnabledById, { mail: false });
  await patch(second.id, { appVisibilityById: { notes: false } });

  const [a, b] = [await read(first.id), await read(second.id)];
  assert.deepEqual([a.appEnabledById, a.appVisibilityById, a.sideDockNavOrderByUser], [{ mail: false }, undefined, order]);
  assert.deepEqual([b.appEnabledById, b.appVisibilityById, b.sideDockNavOrderByUser], [undefined, { notes: false }, undefined]);
  assert.deepEqual([a.dockTestShared, b.dockTestShared], [1, 1]);

  await call('outsider', '/preferences', { method: 'PATCH', environment: first.id, body: { appEnabledById: {} }, expected: 403, code: 'ENVIRONMENT_FORBIDDEN' });
  assert.equal((await call<Preferences>('outsider', '/preferences', { environment: first.id })).appEnabledById, undefined);
});

test('existing environments start from the app preferences once shared by all of them', async () => {
  const { closeDb: close, getDb } = await import('../src/modules/storage/db');
  const { listEnvironments, readEnvironmentPreferences } = await import('../src/modules/environments/environments.service');
  const environments = listEnvironments({ username: 'admin', is_admin: true });
  getDb().exec(`DELETE FROM schema_migrations WHERE name = 'environment-preferences-v1';
    DELETE FROM environment_preferences;
    INSERT OR REPLACE INTO preferences (key, value) VALUES ('appEnabledById', '{"mail":false}');`);
  close();
  assert.ok(environments.length > 1);
  for (const { id } of environments) assert.deepEqual(readEnvironmentPreferences(id), { appEnabledById: { mail: false } });
});
