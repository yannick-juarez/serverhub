import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ConnectionsGrid from '../src/apps/sources/ConnectionsGrid';
import { createDemoData, databaseDraft, databasePayload, filterConnections, getProvider, groupConnections, newConnection, operationalDatabaseEngine, validateConnection, type SourceCategory } from '../src/apps/sources/model';
import type { DatabaseConnection } from '../src/api/connections';
import { persistSource, persistSql, readPersistedSource, readPersistedSql } from '../src/apps/table/components/storage';
import { setActiveEnvironmentId } from '../src/core/environments/active';

const categoryOrder: SourceCategory[] = ['Files & Storage', 'Databases', 'Web Services', 'Productivity', 'Commerce', 'Infrastructure'];
const gridSources = {
  demos: [{ ...newConnection('prestashop'), id: 'store', name: 'Store', config: { store: 'https://store.example.test' } },
    { ...newConnection('google'), id: 'team', name: 'Team', config: { account: 'team@example.test' } }],
  databases: [{ db_id: 'warehouse', name: 'Warehouse', engine: 'mysql', host: 'db.example.test',
    port: 3306, username: 'reader', default_database: 'analytics' } satisfies DatabaseConnection],
  files: [{ id: 'csv', name: 'orders.csv', destination: '/exports', size: 100 }],
};

test('groups saved connections, demos and CSV files in catalogue order and searches their metadata', () => {
  const groups = groupConnections(categoryOrder, gridSources, '');
  assert.deepEqual(groups.map((group) => group.name), ['Files & Storage', 'Databases', 'Productivity', 'Commerce']);
  assert.deepEqual(groups[0].files, gridSources.files);
  assert.deepEqual(groups[1].databases, gridSources.databases);
  assert.equal(groups[3].demos[0].providerId, 'prestashop');
  assert.deepEqual(groupConnections(categoryOrder, gridSources, ' Commerce ').map((group) => group.name), ['Commerce']);
  for (const query of ['MariaDB', 'db.example.test', 'analytics']) {
    assert.deepEqual(groupConnections(categoryOrder, gridSources, query).map((group) => group.name), ['Databases']);
  }
  assert.deepEqual(groupConnections(categoryOrder, gridSources, 'exports').map((group) => group.name), ['Files & Storage']);
  assert.deepEqual(groupConnections(categoryOrder, gridSources, 'missing'), []);
});

test('renders category grids with direct edit actions while keeping SQL editing admin-only', () => {
  const edited: string[] = [];
  const props = {
    groups: groupConnections(categoryOrder, gridSources, ''), selectedId: null, canManage: true, pendingId: null,
    onSelectDemo: () => {}, onEditDemo: (connection: { id: string }) => { edited.push(connection.id); },
    onEditDatabase: (connection: DatabaseConnection) => { edited.push(connection.db_id ?? ''); },
    onTestDatabase: () => {}, onDeleteDatabase: () => {}, onDownloadFile: () => {},
  };
  const markup = renderToStaticMarkup(createElement(ConnectionsGrid, props));
  assert.match(markup, /grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3/);
  assert.match(markup, /aria-label="Commerce connections"/);
  assert.match(markup, /aria-label="Edit Store"/);
  assert.match(markup, /aria-label="Edit Warehouse"/);
  assert.match(markup, /Demo.*Temporary/);
  assert.match(markup, /Saved connection/);
  const editActions = new Map<string, () => void>();
  const visit = (node: ReactNode): void => {
    Children.forEach(node, (child) => {
      if (!isValidElement<{ children?: ReactNode; 'aria-label'?: string; onClick?: () => void }>(child)) return;
      const label = child.props['aria-label'];
      if (label?.startsWith('Edit ') && child.props.onClick) editActions.set(label, child.props.onClick);
      visit(child.props.children);
    });
  };
  visit(ConnectionsGrid(props));
  editActions.get('Edit Store')!();
  editActions.get('Edit Warehouse')!();
  assert.deepEqual(edited, ['store', 'warehouse']);
  const memberMarkup = renderToStaticMarkup(createElement(ConnectionsGrid, { ...props, canManage: false }));
  assert.doesNotMatch(memberMarkup, /aria-label="Edit Warehouse"/);
  assert.match(memberMarkup, /aria-label="Edit Store"/);
  assert.match(memberMarkup, /href="\/database\/warehouse"/);
});

test('Database selections and SQL drafts do not leak across environment switches', () => {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() { return values.size; },
    clear: () => values.clear(), key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null, removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: storage } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    setActiveEnvironmentId('home');
    persistSource({ db_id: 'home-db', name: 'Home', engine: 'postgresql', host: 'db.test', port: 5432, username: 'reader', default_database: 'home' });
    persistSql('SELECT private_home_data;');
    setActiveEnvironmentId('work');
    assert.equal(readPersistedSource(), null);
    assert.equal(readPersistedSql(), 'SELECT 1;');
    persistSql('SELECT work_data;');
    setActiveEnvironmentId('home');
    assert.equal(readPersistedSource()?.id, 'home-db');
    assert.equal(readPersistedSql(), 'SELECT private_home_data;');
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('SQL catalogue entries use real engines while other providers remain demos', () => {
  assert.equal(operationalDatabaseEngine('postgres'), 'postgresql');
  assert.equal(operationalDatabaseEngine('mysql'), 'mysql');
  assert.equal(operationalDatabaseEngine('s3'), null);
});

test('real database editor preserves omitted credentials and explicitly clears replaced SSH authentication', () => {
  const draft = databaseDraft('postgresql', {
    db_id: 'saved', name: 'Warehouse', engine: 'postgresql', host: 'db.test', port: 5432,
    username: 'reader', default_database: 'analytics', hasPassword: true,
    ssh: { host: 'bastion.test', port: 22, username: 'tunnel', hostFingerprint: 'SHA256:hash',
      hasPassword: false, hasPrivateKey: true, hasPassphrase: true },
  });
  assert.equal(draft.password, '');
  assert.equal(draft.privateKey, '');
  const preserved = databasePayload(draft, 'postgresql', true);
  assert.equal('password' in preserved, false);
  assert.equal('privateKey' in preserved.ssh!, false);
  assert.equal('passphrase' in preserved.ssh!, false);
  const cleared = databasePayload({ ...draft, clearPassword: true, clearPassphrase: true }, 'postgresql', true);
  assert.equal(cleared.password, '');
  assert.equal(cleared.ssh?.passphrase, '');
  const changed = databasePayload({ ...draft, auth: 'password', sshPassword: 'new-secret' }, 'postgresql', true);
  assert.equal(changed.ssh?.password, 'new-secret');
  assert.equal(changed.ssh?.privateKey, '');
  assert.equal(changed.ssh?.passphrase, '');
  assert.equal(databasePayload({ ...draft, useSsh: false }, 'postgresql', true).ssh, null);
});

test('combines connector search, category and status, including provider and host searches', () => {
  const { connections } = createDemoData();
  assert.deepEqual(filterConnections(connections, ' GOOGLE ', 'Productivity', 'attention').map((item) => item.id), ['demo-google-expired']);
  assert.deepEqual(filterConnections(connections, 'warehouse.internal', 'Databases', 'connected').map((item) => item.id), ['demo-postgres']);
  assert.deepEqual(filterConnections(connections, 'google', 'Databases', 'all'), []);
  assert.deepEqual(filterConnections(connections, '', 'all', 'paused').map((item) => item.id), ['demo-webhook']);
});

test('database configuration validates port bounds and required SSH settings', () => {
  const connection = {
    ...newConnection('postgres'), name: 'Warehouse',
    config: { host: 'db.example.test', port: '5432', database: 'analytics', username: 'reader' },
  };
  assert.equal(validateConnection(connection), null);
  for (const port of ['0', '65536', '2.5', '-1', 'abc']) {
    assert.match(validateConnection({ ...connection, config: { ...connection.config, port } }) ?? '', /Port/);
  }
  for (const port of ['1', '65535']) {
    assert.equal(validateConnection({ ...connection, config: { ...connection.config, port } }), null);
  }
  assert.match(validateConnection({ ...connection, ssh: true }) ?? '', /SSH host/);
  const tunnel = { ...connection, ssh: true, sshHost: 'bastion.example.test', sshUser: 'tunnel', sshKey: 'demo-key' };
  assert.equal(validateConnection(tunnel), null);
  assert.match(validateConnection({ ...tunnel, sshPort: '65536' }) ?? '', /SSH port/);
});

test('requires intended access and validates provider-specific configuration', () => {
  const google = { ...newConnection('google'), name: 'Workspace', config: { account: 'demo@example.test' } };
  assert.equal(validateConnection(google), null);
  assert.match(validateConnection({ ...google, name: ' ' }) ?? '', /name/);
  assert.match(validateConnection({ ...google, config: { account: 'not-an-email' } }) ?? '', /email/);
  assert.match(validateConnection({ ...google, scopes: [] }) ?? '', /at least one/);
  assert.match(validateConnection({ ...google, scopes: ['Write records'] }) ?? '', /supported/);
  assert.match(validateConnection({ ...google, ssh: true }) ?? '', /only for databases/);
  const shopify = { ...newConnection('shopify'), name: 'Store', config: { store: 'demo.myshopify.com' } };
  assert.equal(validateConnection(shopify), null);
  assert.match(validateConnection({ ...shopify, config: { store: 'https://demo.myshopify.com/path' } }) ?? '', /store domain/);
  const webhook = { ...newConnection('webhook'), name: 'Events', config: { url: 'https://example.test/events' } };
  assert.equal(validateConnection(webhook), null);
  for (const url of ['invalid-url', 'javascript:alert(1)', 'file:///tmp/demo']) {
    assert.ok(validateConnection({ ...webhook, config: { url } }));
  }
});

test('PrestaShop supports the Commerce demo flow with a store URL and no real SQL connection', () => {
  const connection = { ...newConnection('prestashop'), name: 'Demo store', config: { store: 'https://store.example.test/shop' } };
  assert.equal(getProvider('prestashop').category, 'Commerce');
  assert.equal(operationalDatabaseEngine('prestashop'), null);
  assert.equal(validateConnection(connection), null);
  assert.deepEqual(filterConnections([connection], 'prestashop', 'Commerce', 'all'), [connection]);
  assert.deepEqual(filterConnections([connection], 'prestashop', 'Databases', 'all'), []);
  for (const store of ['', 'not-a-url', 'file:///tmp/shop', 'javascript:alert(1)']) {
    assert.ok(validateConnection({ ...connection, config: { store } }));
  }
});

test('Git and file-transfer configurations support the demo creation flow', () => {
  const git = { ...newConnection('git-source'), name: 'Repository', config: { repository: 'git@example.test:team/repo.git', branch: 'main' } };
  assert.equal(validateConnection(git), null);
  assert.match(validateConnection({ ...git, config: { ...git.config, branch: '' } }) ?? '', /Branch/);

  for (const [provider, port] of [['ftp', '21'], ['sftp', '22'], ['ftps', '21']] as const) {
    const connection = { ...newConnection(provider), name: 'Files', config: { ...newConnection(provider).config, host: 'files.example.test', username: 'reader', path: '/exports' } };
    assert.equal(connection.config.port, port);
    assert.equal(validateConnection(connection), null);
    assert.match(validateConnection({ ...connection, config: { ...connection.config, port: '65536' } }) ?? '', /Port/);
    assert.match(validateConnection({ ...connection, config: { ...connection.config, host: '' } }) ?? '', /Host/);
  }
});

test('saved PrestaShop stores are listed under Commerce and found by name, address or shop name', () => {
  const store = { id: 'ps', name: 'Boutique', mode: 'database' as const, url: 'https://boutique.example.test', hasApiKey: false, dbConnectionId: 'warehouse', database: '', prefix: 'ps_',
    languageId: 0, shopId: 0, siteRoot: '', shopInfo: { name: 'Ma Boutique', version: '8.1.7', currency: 'EUR', languageId: 1, orders: 12 }, lastCheck: null, created_at: '', updated_at: '' };
  const groups = groupConnections(categoryOrder, { ...gridSources, demos: [], prestashop: [store] }, '');
  assert.deepEqual(groups.find((group) => group.name === 'Commerce')?.prestashop, [store]);
  for (const query of ['prestashop', 'boutique.example', 'Ma Boutique']) {
    assert.deepEqual(groupConnections(categoryOrder, { ...gridSources, prestashop: [store] }, query).find((group) => group.name === 'Commerce')?.prestashop, [store]);
  }
  assert.equal(getProvider('prestashop').category, 'Commerce');
});
