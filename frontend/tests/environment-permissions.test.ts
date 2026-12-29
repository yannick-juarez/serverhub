import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Permissions } from '../src/api/environments';
import { isAppEnabled, isAppVisible } from '../src/core/applications/preferences';
import { addEmails, parseEmails } from '../src/core/environments/invitationEmails';
import {
  appAccess, canSet, describePermissions, GROUP_TEMPLATES, inEnvironment, isWithin, levelOf, withAppLevel, withDefaultLevel,
} from '../src/core/environments/permissions';
import { setupHomePath, setupUninstalledApps } from '../src/core/environments/setupApps';

const permissions = (patch: Partial<Permissions> = {}): Permissions => ({ defaultLevel: 'write', apps: {}, settings: [], ...patch });
const environment = (patch = {}) => ({ apps: null as string[] | null, serverAccess: false, permissions: permissions(), ...patch });

test('an app is open when the environment has it and the group allows it', () => {
  assert.equal(appAccess(environment(), 'notes'), 'write');
  assert.equal(appAccess(environment({ apps: ['tasks'] }), 'notes'), 'none');
  assert.equal(appAccess(environment({ permissions: permissions({ apps: { graph: 'read' } }) }), 'graph'), 'read');
  assert.equal(appAccess(environment({ permissions: permissions({ apps: { graph: 'none' } }) }), 'graph'), 'none');
  // An id that is also a property of every object is not a level.
  assert.equal(levelOf(permissions(), 'constructor'), 'write');
});

test("the server's own apps need server access, and Copilot is never uninstalled", () => {
  assert.equal(inEnvironment({ apps: null, serverAccess: false }, 'monitoring'), false);
  assert.equal(inEnvironment({ apps: null, serverAccess: true }, 'monitoring'), true);
  assert.equal(inEnvironment({ apps: null, serverAccess: false }, 'folders'), true);
  assert.equal(inEnvironment({ apps: [], serverAccess: false }, 'copilot'), true);
});

test('settings areas are granted one by one', () => {
  assert.equal(canSet(environment({ permissions: permissions({ settings: ['banner'] }) }), 'banner'), true);
  assert.equal(canSet(environment({ permissions: permissions({ settings: ['banner'] }) }), 'members'), false);
  assert.equal(canSet(null, 'general'), false);
});

test('nobody hands out more than they have', () => {
  const reader = permissions({ defaultLevel: 'read' });
  assert.equal(isWithin(reader, permissions()), true);
  assert.equal(isWithin(permissions(), reader), false);
  assert.equal(isWithin(permissions({ defaultLevel: 'none', apps: { graph: 'write' } }), permissions({ apps: { graph: 'read' } })), false);
  assert.equal(isWithin(permissions({ settings: ['members'] }), permissions()), false);
});

test('only levels that differ from the default are kept', () => {
  const blocked = withAppLevel(permissions(), 'graph', 'none');
  assert.deepEqual(blocked.apps, { graph: 'none' });
  assert.deepEqual(withAppLevel(blocked, 'graph', 'write').apps, {});
  assert.deepEqual(withDefaultLevel(permissions({ apps: { graph: 'none', notes: 'read' } }), 'none'), permissions({ defaultLevel: 'none', apps: { notes: 'read' } }));
});

test('a group is described in words', () => {
  const ids = ['graph', 'notes', 'tasks'];
  assert.equal(describePermissions(permissions(), ids), 'Full access to every app');
  assert.equal(describePermissions(permissions({ defaultLevel: 'none' }), ids), 'No app');
  assert.equal(describePermissions(permissions({ apps: { graph: 'read' }, settings: ['banner'] }), ids), 'Full access to 2 apps, read only on 1 app. Can change: banner');
});

test('templates have distinct names, and the one for public environments closes Graph', () => {
  assert.equal(new Set(GROUP_TEMPLATES.map((group) => group.name.toLowerCase())).size, GROUP_TEMPLATES.length);
  assert.equal(levelOf(GROUP_TEMPLATES.find((group) => group.id === 'no-graphs')!.permissions, 'graph'), 'none');
});

test('pasted addresses are split, and those already listed keep their access', () => {
  assert.deepEqual(parseEmails('Jane <Jane@a.fr>, bob@b.fr; nope'), { emails: ['jane@a.fr', 'bob@b.fr'], rest: ['nope'] });
  const list = [{ email: 'jane@a.fr', role: 'admin' as const, groupId: null }];
  assert.deepEqual(addEmails(list, ['jane@a.fr', 'bob@b.fr'], { role: 'member', groupId: 'it' }), [...list, { email: 'bob@b.fr', role: 'member', groupId: 'it' }]);
});

test('a new environment starts with every app but the component catalogue', () => {
  const apps = [{ id: 'ui-library', to: '/ui-library', showInSideDock: true }, { id: 'stats', to: '/stats' }, { id: 'notes', to: '/notes', showInSideDock: true }];
  assert.deepEqual(setupUninstalledApps(apps), ['ui-library']);
  assert.equal(setupHomePath(apps), '/notes');
  assert.equal(setupHomePath(apps.slice(0, 2)), '/settings');
});

test('native apps are always installed and shown', () => {
  assert.equal(isAppEnabled('graph', { graph: false }), true);
  assert.equal(isAppVisible('graph', { graph: false }), true);
  assert.equal(isAppVisible('notes', { notes: false }), false);
});

test('whoever may change the connections can open Sources, others follow their group', () => {
  const environment = (settings: 'sources'[]) => ({ apps: null, serverAccess: false, permissions: { defaultLevel: 'none' as const, apps: {}, settings } });
  assert.equal(appAccess(environment(['sources']), 'sources'), 'write');
  assert.equal(appAccess(environment([]), 'sources'), 'none');
});
