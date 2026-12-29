import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Contact, ContactInput } from '../src/modules/contacts/contacts.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-contacts-test-'));
process.chdir(temporaryDirectory);
let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
const errors: unknown[] = [];
before(async () => {
  const { contactsRouter } = await import('../src/modules/contacts/contacts.routes');
  const { config } = await import('../src/config/env');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  // Each test user owns a private environment, which is their default active environment.
  for (const username of ['Alice', 'Bob', 'Importer', 'BatchRollback', 'Books']) {
    await createUser(username, 'password', 'none');
    environments.createEnvironment({ username, is_admin: false }, {
      name: `Env ${username}`, description: '', color: '#3b82f6', banner: null, apps: null,
    });
  }
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/contacts', requireAuth, requireEnvironment, contactsRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 500) errors.push(error);
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/contacts`;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
  assert.deepEqual(errors, []);
});
async function request<T>(owner: string | null, route = '', method = 'GET', body?: unknown, expected = 200): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method, headers: {
      'Content-Type': 'application/json',
      ...(owner ? { Authorization: `Bearer ${jwt.sign({ username: owner, is_admin: false }, secret)}` } : {}),
    }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { success: boolean; data: T; error?: string };
  assert.equal(response.status, expected, JSON.stringify(envelope));
  assert.equal(envelope.success, expected < 400);
  if (expected >= 400) assert.equal(typeof envelope.error, 'string');
  return envelope.data;
}
function input(overrides: Partial<ContactInput> = {}): ContactInput {
  return {
    kind: 'person', name: 'Profil test', givenName: 'Profil', familyName: 'Test', jobTitle: '',
    birthday: '2000-02-29', emails: [{ label: 'Travail', value: 'test@example.com' }],
    phones: [{ label: 'Mobile', value: '+33612345678' }],
    socials: [{ label: 'Site', value: 'https://example.com' }],
    addresses: [{ label: 'Travail', street: 'Rue de test', postalCode: '75001', city: 'Paris', country: 'France' }],
    relations: [], tags: ['Test'], notes: 'Notes de test', favorite: false, ...overrides,
  };
}
test('all contact endpoints require authentication', async () => {
  for (const [route, method] of [['', 'GET'], ['', 'POST'], ['/import', 'POST'], ['/merge', 'POST'], ['/bulk-delete', 'POST'], ['/unknown', 'GET'], ['/unknown', 'PUT'], ['/unknown', 'DELETE']]) {
    await request(null, route, method, method === 'GET' ? undefined : input(), 401);
  }
});
test('bulk merging preserves the chosen identity, combines and redirects relationships atomically', async () => {
  const linked = await request<Contact>('Alice', '', 'POST', input({ name: 'Linked' }), 201);
  const source = await request<Contact>('Alice', '', 'POST', input({ name: 'Source', relations: [{ contactId: linked.id, label: 'Friend' }] }), 201);
  const primary = await request<Contact>('Alice', '', 'POST', input({ name: 'Primary', favorite: true,
    relations: [{ contactId: source.id, label: 'Duplicate' }] }), 201);
  const incoming = await request<Contact>('Alice', '', 'POST', input({ name: 'Incoming', relations: [
    { contactId: source.id, label: 'Colleague' }, { contactId: primary.id, label: 'Existing label' },
  ] }), 201);
  const result = await request<{ contacts: Contact[]; removedIds: string[] }>('Alice', '/merge', 'POST', {
    targetId: primary.id, members: [source, primary].map((contact) => ({ id: contact.id, expectedUpdatedAt: contact.updatedAt })),
    contact: input({ name: 'Chosen name' }),
  });
  assert.deepEqual(result.removedIds, [source.id]);
  const merged = await request<Contact>('Alice', `/${primary.id}`);
  assert.equal(merged.name, 'Chosen name');
  assert.equal(merged.createdAt, primary.createdAt);
  assert.equal(merged.favorite, true);
  assert.deepEqual(merged.relations, [{ contactId: linked.id, label: 'Friend' }]);
  const redirected = await request<Contact>('Alice', `/${incoming.id}`);
  assert.deepEqual(redirected.relations, [{ contactId: primary.id, label: 'Existing label' }]);
  assert.ok(redirected.updatedAt > incoming.updatedAt);
  assert.deepEqual(result.contacts, [merged, redirected]);
  await request('Alice', `/${source.id}`, 'GET', undefined, 404);
  closeDb();
  assert.deepEqual(await request('Alice', `/${primary.id}`), merged);
  for (const contact of [merged, redirected, linked]) await request('Alice', `/${contact.id}`, 'DELETE');
});
test('bulk deletion and merges reject stale, foreign, duplicate and invalid selections without partial changes', async () => {
  const first = await request<Contact>('Alice', '', 'POST', input({ name: 'First' }), 201);
  const second = await request<Contact>('Alice', '', 'POST', input({ name: 'Second' }), 201);
  const foreign = await request<Contact>('Bob', '', 'POST', input({ name: 'Foreign' }), 201);
  const current = await request<Contact>('Alice', `/${second.id}`, 'PUT', input({ name: 'Changed' }));
  const version = (contact: Contact) => ({ id: contact.id, expectedUpdatedAt: contact.updatedAt });
  for (const [members, status] of [
    [[version(first), version(second)], 409], [[version(first), version(foreign)], 404],
    [[version(first), version(first)], 400], [[], 400],
  ] as const) {
    await request('Alice', '/bulk-delete', 'POST', { members }, status);
    await request('Alice', '/merge', 'POST', { members, targetId: first.id, contact: input() }, status);
    assert.deepEqual(await request('Alice', `/${first.id}`), first);
    assert.deepEqual(await request('Alice', `/${current.id}`), current);
  }
  await request('Alice', '/merge', 'POST', {
    members: [version(first), version(current)], targetId: foreign.id, contact: input(),
  }, 400);
  const inbound = await request<Contact>('Alice', '', 'POST', input({ relations: [
    { contactId: first.id, label: 'One' }, { contactId: current.id, label: 'Two' },
  ] }), 201);
  const deleted = await request<{ contacts: Contact[]; removedIds: string[] }>('Alice', '/bulk-delete', 'POST', {
    members: [version(first), version(current)],
  });
  assert.deepEqual(deleted.removedIds, [first.id, current.id]);
  assert.deepEqual(deleted.contacts[0].relations, []);
  assert.ok(deleted.contacts[0].updatedAt > inbound.updatedAt);
  await request('Alice', `/${first.id}`, 'GET', undefined, 404);
  await request('Alice', `/${current.id}`, 'GET', undefined, 404);
  await request('Alice', `/${inbound.id}`, 'DELETE');
  await request('Bob', `/${foreign.id}`, 'DELETE');
});
test('persists embedded avatars, preserves them in merges and rejects external, SVG, oversized and invalid photo data', async () => {
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=';
  const created = await request<Contact>('Alice', '', 'POST', input({ photo }), 201);
  assert.equal((await request<Contact>('Alice', `/${created.id}`)).photo, photo);
  const merged = await request<Contact[]>('Alice', '/import', 'POST', {
    contacts: [], merges: [{ id: created.id, expectedUpdatedAt: created.updatedAt, contact: input({ photo }) }],
  }, 201);
  assert.equal(merged[0].photo, photo);
  for (const invalid of ['https://example.com/photo.png', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,ZGVtbw==', photo + 'a'.repeat(8192)]) {
    await request('Alice', '', 'POST', input({ photo: invalid }), 400);
  }
  await request('Alice', `/${created.id}`, 'DELETE');
});
test('roundtrips rich profiles, updates and persists after reopening SQLite', async () => {
  const created = await request<Contact>('Alice', '', 'POST', input(), 201);
  assert.deepEqual(await request('Alice', `/${created.id}`), created);
  const updated = await request<Contact>('Alice', `/${created.id}`, 'PUT', input({ name: 'Updated', favorite: true }));
  assert.equal(updated.createdAt, created.createdAt);
  assert.equal(updated.name, 'Updated');
  assert.equal(updated.favorite, true);
  closeDb();
  assert.deepEqual(await request('Alice', `/${created.id}`), updated);
  assert.equal('profile' in updated, false, 'internal JSON storage is not exposed');
  await request('Alice', `/${created.id}`, 'DELETE');
  await request('Alice', `/${created.id}`, 'GET', undefined, 404);
});
test('persists optional display names and aliases through edits and imports', async () => {
  const created = await request<Contact>('Alice', '', 'POST', input({ displayName: '', aliases: [' Countess ', 'Enchantress', 'Countess'] }), 201);
  assert.equal(created.displayName, '');
  assert.deepEqual(created.aliases, ['Countess', 'Enchantress']);
  closeDb();
  assert.deepEqual(await request('Alice', `/${created.id}`), created);
  const batch = await request<Contact[]>('Alice', '/import', 'POST', { contacts: [], merges: [{
    id: created.id, expectedUpdatedAt: created.updatedAt, contact: input({ displayName: 'Countess', name: 'Countess', aliases: ['Enchantress'] }),
  }] }, 201);
  assert.equal(batch[0].displayName, 'Countess');
  assert.deepEqual(batch[0].aliases, ['Enchantress']);
  const cleared = await request<Contact>('Alice', `/${created.id}`, 'PUT', input({ displayName: '', aliases: [] }));
  assert.equal(cleared.displayName, '');
  assert.deepEqual(cleared.aliases, []);
  for (const overrides of [{ aliases: [''] }, { aliases: 'Alias' }, { aliases: [2] }, { aliases: ['a'.repeat(201)] },
    { aliases: Array(51).fill('Alias') }, { displayName: 2 }, { displayName: 'a'.repeat(201) }]) {
    await request('Alice', `/${created.id}`, 'PUT', { ...input(), ...overrides }, 400);
  }
  await request('Alice', `/${created.id}`, 'DELETE');
});
test('locations preserve legacy addresses and general places through edits and imports', async () => {
  const locations: ContactInput['addresses'] = [
    { label: 'Work', street: '1 Main Street', postalCode: '75001', city: 'Paris', country: 'France', coordinates: { lat: 48.85, lng: 2.35 } },
    { type: 'area', label: 'Lives here', name: 'Alps', region: 'Auvergne-Rhône-Alpes', description: 'Frequently travels here.',
      street: '', postalCode: '', city: '', country: 'France' },
    { type: 'area', label: 'Visits', name: 'Mountain cabin', street: '', postalCode: '', city: '', country: '' },
  ];
  const created = await request<Contact>('Alice', '', 'POST', input({ addresses: locations }), 201);
  assert.deepEqual(created.addresses, locations);
  closeDb();
  assert.deepEqual((await request<Contact>('Alice', `/${created.id}`)).addresses, locations);
  const updated = await request<Contact>('Alice', `/${created.id}`, 'PUT', input({ addresses: locations }));
  const imported = await request<Contact[]>('Alice', '/import', 'POST', { contacts: [], merges: [
    { id: updated.id, expectedUpdatedAt: updated.updatedAt, contact: input({ addresses: locations }) },
  ] }, 201);
  assert.deepEqual(imported[0].addresses, locations);
  const blank = { label: '', street: '', postalCode: '', city: '', country: '' };
  for (const address of [
    { ...blank, type: 'area', label: 'Work', description: 'No place' },
    { ...blank, type: 'unknown', city: 'Paris' },
    { ...blank, type: 'area', name: 'a'.repeat(201) },
    { ...blank, type: 'area', region: 'a'.repeat(201) },
    { ...blank, type: 'area', name: 'Place', description: 'a'.repeat(2001) },
    { ...blank, city: 'Paris', coordinates: { lat: 91, lng: 2 } },
    { ...blank, city: 'Paris', coordinates: { lat: 48, lng: -181 } },
    { ...blank, city: 'Paris', coordinates: { lat: '48', lng: 2 } },
    { ...blank, city: 'Paris', coordinates: { lat: 48 } },
    { ...blank, city: 'Paris', coordinates: null },
  ]) await request('Alice', `/${created.id}`, 'PUT', { ...input(), addresses: [address] }, 400);
  assert.deepEqual((await request<Contact>('Alice', `/${created.id}`)).addresses, locations);
  await request('Alice', `/${created.id}`, 'DELETE');
});
test('environment isolation and relationship integrity, including rollback and cascade deletion', async () => {
  const company = await request<Contact>('Alice', '', 'POST', input({ kind: 'company', name: 'Entreprise test', birthday: '' }), 201);
  const person = await request<Contact>('Alice', '', 'POST', input({ relations: [{ contactId: company.id, label: 'Employe de' }] }), 201);
  const foreign = await request<Contact>('Bob', '', 'POST', input(), 201);
  assert.deepEqual(await request('Bob'), [foreign]);
  await request('Bob', `/${person.id}`, 'GET', undefined, 404);
  await request('Bob', `/${person.id}`, 'PUT', input(), 404);
  await request('Bob', `/${person.id}`, 'DELETE', undefined, 404);
  for (const contactId of [foreign.id, 'missing']) {
    await request('Alice', `/${person.id}`, 'PUT', input({ name: 'Not saved', relations: [{ contactId, label: 'Link' }] }), 404);
  }
  await request('Alice', `/${person.id}`, 'PUT', input({ relations: [{ contactId: person.id, label: 'Self' }] }), 400);
  await request('Alice', `/${person.id}`, 'PUT', input({ relations: [
    { contactId: company.id, label: 'One' }, { contactId: company.id, label: 'Two' },
  ] }), 400);
  assert.deepEqual(await request('Alice', `/${person.id}`), person, 'invalid updates leave existing profile and relationships unchanged');
  await request('Alice', `/${company.id}`, 'DELETE');
  assert.deepEqual((await request<Contact>('Alice', `/${person.id}`)).relations, []);
  await request('Alice', `/${person.id}`, 'DELETE');
  assert.deepEqual(await request('Alice'), []);
});
test('rejects invalid dates, unsafe social URLs, malformed coordinates and oversized lists', async () => {
  for (const overrides of [
    { name: ' ' }, { birthday: '2001-02-29' }, { birthday: '2999-01-01' }, { birthday: '0099-01-01' },
    { kind: 'company', birthday: '2000-01-01' }, { favorite: 'yes' },
    { emails: [{ label: '', value: 'invalid' }] }, { phones: [{ label: '', value: 'abc123' }] },
    { socials: [{ label: '', value: 'javascript:alert(1)' }] },
    { socials: [{ label: '', value: 'https://user:password@example.com' }] },
    { addresses: [{ label: '', street: '', postalCode: '', city: '', country: '' }] },
    { tags: Array.from({ length: 51 }, () => 'Tag') }, { relations: [{ contactId: '', label: '' }] },
    { notes: 'a'.repeat(20001) },
  ]) await request('Alice', '', 'POST', { ...input(), ...overrides }, 400);
  assert.deepEqual(await request('Alice'), []);
});
test('imports validated batches into the active environment and persists them without replacing existing contacts', async () => {
  const existing = await request<Contact>('Importer', '', 'POST', input(), 201);
  const batch = await request<Contact[]>('Importer', '/import', 'POST', { contacts: [
    input({ name: 'Imported Person' }), input({ kind: 'company', name: 'Imported Company', birthday: '' }),
  ] }, 201);
  assert.equal(batch.length, 2);
  assert.equal(new Set([existing.id, ...batch.map((contact) => contact.id)]).size, 3);
  closeDb();
  const contacts = await request<Contact[]>('Importer');
  assert.equal(contacts.length, 3);
  assert.deepEqual(await request('Importer', `/${existing.id}`), existing);
  assert.ok((await request<Contact[]>('Bob')).every((contact) => !batch.some((item) => item.id === contact.id)));
});
test('invalid batches and failed relationship writes roll back the entire import', async () => {
  for (const contacts of [[], [input(), input({ name: '' })], Array.from({ length: 1001 }, () => input()), 'invalid']) {
    await request('BatchRollback', '/import', 'POST', { contacts }, 400);
    assert.deepEqual(await request('BatchRollback'), []);
  }
  await request('BatchRollback', '/import', 'POST', { contacts: [
    input(), input({ relations: [{ contactId: 'missing', label: 'Link' }] }),
  ] }, 404);
  assert.deepEqual(await request('BatchRollback'), [], 'failed second insert also removes the first');
});
test('mixed imports preserve merged identity, creation date, favorites and relationships', async () => {
  const company = await request<Contact>('Alice', '', 'POST', input({ kind: 'company', birthday: '', name: 'Merge company' }), 201);
  const existing = await request<Contact>('Alice', '', 'POST', input({
    favorite: true, relations: [{ contactId: company.id, label: 'Employee' }],
  }), 201);
  const result = await request<Contact[]>('Alice', '/import', 'POST', {
    contacts: [input({ name: 'New during merge' })],
    merges: [{ id: existing.id, expectedUpdatedAt: existing.updatedAt, contact: input({ name: 'Merged name', notes: 'Chosen notes' }) }],
  }, 201);
  assert.equal(result.length, 2);
  const merged = await request<Contact>('Alice', `/${existing.id}`);
  assert.equal(merged.id, existing.id);
  assert.equal(merged.createdAt, existing.createdAt);
  assert.ok(merged.updatedAt > existing.updatedAt);
  assert.equal(merged.name, 'Merged name');
  assert.equal(merged.notes, 'Chosen notes');
  assert.equal(merged.favorite, true);
  assert.deepEqual(merged.relations, existing.relations);
  closeDb();
  assert.deepEqual(await request('Alice', `/${existing.id}`), merged);
});
test('stale, duplicate and foreign merge targets abort creates and all other merges', async () => {
  const target = await request<Contact>('BatchRollback', '', 'POST', input(), 201);
  const current = await request<Contact>('BatchRollback', `/${target.id}`, 'PUT', input({ name: 'Edited after preview' }));
  const foreign = (await request<Contact[]>('Bob'))[0];
  for (const [merges, expected] of [
    [[{ id: target.id, expectedUpdatedAt: target.updatedAt, contact: input() }], 409],
    [[{ id: foreign.id, expectedUpdatedAt: foreign.updatedAt, contact: input() }], 404],
    [[
      { id: target.id, expectedUpdatedAt: current.updatedAt, contact: input() },
      { id: target.id, expectedUpdatedAt: current.updatedAt, contact: input() },
    ], 400],
  ] as const) {
    await request('BatchRollback', '/import', 'POST', { contacts: [input({ name: 'Must rollback' })], merges }, expected);
    assert.deepEqual(await request('BatchRollback'), [current]);
  }
  await request('BatchRollback', '/import', 'POST', {
    contacts: [], merges: [{ id: target.id, expectedUpdatedAt: current.updatedAt, contact: input({ name: 'Merge only' }) }],
  }, 201);
  assert.equal((await request<Contact>('BatchRollback', `/${target.id}`)).name, 'Merge only');
});

test('address books: default book, legacy migration, moves, imports, deletion and isolation', async () => {
  type Book = { id: string; name: string; color: string; description: string; isDefault: boolean; count: number };
  const [personal] = await request<Book[]>('Books', '/books');
  assert.equal(personal.isDefault, true);
  assert.equal(personal.name, 'Personal');
  const first = await request<Contact>('Books', '', 'POST', input({ name: 'Default one' }), 201);
  assert.equal(first.bookId, personal.id, 'contacts land in the default book');

  // Contacts stored before books existed are moved into the default book, recreated if needed.
  const { getDb } = await import('../src/modules/storage/db');
  getDb().prepare('UPDATE contacts SET bookId = NULL WHERE id = ?').run(first.id);
  getDb().prepare('DELETE FROM contact_books WHERE id = ?').run(personal.id);
  const [recreated] = await request<Book[]>('Books', '/books');
  assert.equal(recreated.isDefault, true);
  assert.equal(recreated.count, 1);
  assert.equal((await request<Contact>('Books', `/${first.id}`)).bookId, recreated.id);

  const users = await request<Book>('Books', '/books', 'POST', { name: 'App users', color: '#10B981', description: 'Users of my app' }, 201);
  assert.equal(users.color, '#10b981');
  await request('Books', '/books', 'POST', { name: '', color: '#10b981' }, 400);
  await request('Books', '/books', 'POST', { name: 'Bad', color: 'green' }, 400);
  const user = await request<Contact>('Books', '', 'POST', input({ name: 'App user', bookId: users.id }), 201);
  assert.equal(user.bookId, users.id);
  await request('Books', '', 'POST', input({ bookId: 'missing' }), 404);
  const edited = await request<Contact>('Books', `/${user.id}`, 'PUT', input({ name: 'App user 2' }));
  assert.equal(edited.bookId, users.id, 'an update without bookId keeps the book');
  const moved = await request<Contact>('Books', `/${user.id}`, 'PUT', input({ name: 'App user 2', bookId: recreated.id }));
  assert.equal(moved.bookId, recreated.id);
  await request<Contact>('Books', `/${user.id}`, 'PUT', input({ name: 'App user 2', bookId: users.id }));
  const imported = await request<Contact[]>('Books', '/import', 'POST', { contacts: [input({ name: 'Imported' })], bookId: users.id }, 201);
  assert.equal(imported[0].bookId, users.id);
  assert.deepEqual((await request<Contact[]>('Books', `?bookId=${users.id}`)).map((contact) => contact.name).sort(), ['App user 2', 'Imported']);

  const renamed = await request<Book>('Books', `/books/${users.id}`, 'PATCH', { name: 'Users' });
  assert.deepEqual([renamed.name, renamed.color, renamed.count], ['Users', '#10b981', 2]);
  await request('Bob', `/books/${users.id}`, 'PATCH', { name: 'Stolen' }, 404);
  await request('Bob', '', 'POST', input({ bookId: users.id }), 404);
  assert.equal((await request<Book[]>('Bob', '/books')).length, 1, 'books are per environment');
  await request('Books', `/books/${recreated.id}`, 'DELETE', undefined, 400);

  // Deleting moves the contacts, or deletes them with their relationships.
  const crm = await request<Book>('Books', '/books', 'POST', { name: 'CRM', color: '#f59e0b' }, 201);
  const lead = await request<Contact>('Books', '', 'POST', input({ name: 'Lead', bookId: crm.id }), 201);
  const linked = await request<Contact>('Books', '', 'POST', input({ name: 'Linked', relations: [{ contactId: lead.id, label: 'Knows' }] }), 201);
  assert.deepEqual(await request('Books', `/books/${users.id}?moveTo=${recreated.id}`, 'DELETE'), { moved: 2, deleted: 0 });
  assert.equal((await request<Contact>('Books', `/${imported[0].id}`)).bookId, recreated.id);
  assert.deepEqual(await request('Books', `/books/${crm.id}`, 'DELETE'), { moved: 0, deleted: 1 });
  await request('Books', `/${lead.id}`, 'GET', undefined, 404);
  assert.deepEqual((await request<Contact>('Books', `/${linked.id}`)).relations, []);
  const books = await request<Book[]>('Books', '/books');
  assert.deepEqual(books.map((book) => [book.name, book.count]), [['Personal', 4]]);
});
