import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Note, NoteFolder } from '../src/modules/notes/notes.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-notes-test-'));
process.chdir(temporaryDirectory);
let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
const errors: unknown[] = [];
before(async () => {
  const { notesRouter } = await import('../src/modules/notes/notes.routes');
  const { config } = await import('../src/config/env');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  for (const username of ['Alice', 'Bob']) {
    await createUser(username, 'password', 'none');
    environments.createEnvironment({ username, is_admin: false }, {
      name: `Env ${username}`, description: '', color: '#3b82f6', banner: null, apps: null,
    });
  }
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/notes', requireAuth, requireEnvironment, notesRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 500) errors.push(error);
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/notes`;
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
type Listing = { notes: Note[]; folders: NoteFolder[] };

test('notes endpoints require authentication', async () => {
  for (const [route, method] of [['', 'GET'], ['', 'POST'], ['/x', 'PATCH'], ['/x', 'DELETE'], ['/folders', 'POST']]) {
    await request(null, route, method, method === 'GET' || method === 'DELETE' ? undefined : {}, 401);
  }
});

test('notes are created, edited, pinned and deleted, and stay private to their owner', async () => {
  const created = await request<Note>('Alice', '', 'POST', { body: '# Groceries\n- [ ] Milk' }, 201);
  assert.equal(created.body, '# Groceries\n- [ ] Milk');
  assert.equal(created.pinned, false);
  assert.equal(created.folderId, null);

  const edited = await request<Note>('Alice', `/${created.id}`, 'PATCH', { body: '# Groceries\n- [x] Milk', expectedUpdatedAt: created.updatedAt });
  assert.equal(edited.body, '# Groceries\n- [x] Milk');
  assert.ok(edited.updatedAt > created.updatedAt);

  // Pinning is not an edit: the note keeps its date.
  const pinned = await request<Note>('Alice', `/${created.id}`, 'PATCH', { pinned: true });
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.updatedAt, edited.updatedAt);

  // A stale version is refused instead of overwriting the newer text.
  await request('Alice', `/${created.id}`, 'PATCH', { body: 'stale', expectedUpdatedAt: created.updatedAt }, 409);

  // Other users never see or reach it.
  assert.deepEqual((await request<Listing>('Bob')).notes, []);
  await request('Bob', `/${created.id}`, 'GET', undefined, 404);
  await request('Bob', `/${created.id}`, 'PATCH', { body: 'hijack' }, 404);
  await request('Bob', `/${created.id}`, 'DELETE', undefined, 404);

  const listing = await request<Listing>('Alice');
  assert.deepEqual(listing.notes.map((note) => note.id), [created.id]);

  await request('Alice', `/${created.id}`, 'DELETE');
  assert.deepEqual((await request<Listing>('Alice')).notes, []);
});

test('invalid note input is rejected', async () => {
  await request('Alice', '', 'POST', { body: 42 }, 400);
  await request('Alice', '', 'POST', { body: 'x'.repeat(200_001) }, 400);
  await request('Alice', '', 'POST', { pinned: 'yes' }, 400);
  await request('Alice', '', 'POST', { folderId: 'missing' }, 404);
  await request('Alice', '', 'POST', [], 400);
});

test('folders group notes; deleting one keeps or deletes its notes', async () => {
  const work = await request<NoteFolder>('Alice', '/folders', 'POST', { name: ' Work ' }, 201);
  assert.equal(work.name, 'Work');
  await request('Alice', '/folders', 'POST', { name: 'work' }, 409);
  await request('Alice', '/folders', 'POST', { name: '' }, 400);
  // Folder names are per user.
  const bobWork = await request<NoteFolder>('Bob', '/folders', 'POST', { name: 'Work' }, 201);
  await request('Alice', '', 'POST', { folderId: bobWork.id }, 404);

  const renamed = await request<NoteFolder>('Alice', `/folders/${work.id}`, 'PATCH', { name: 'Projects' });
  assert.equal(renamed.name, 'Projects');

  const first = await request<Note>('Alice', '', 'POST', { body: 'One', folderId: work.id }, 201);
  const second = await request<Note>('Alice', '', 'POST', { body: 'Two' }, 201);
  const moved = await request<Note>('Alice', `/${second.id}`, 'PATCH', { folderId: work.id });
  assert.equal(moved.folderId, work.id);
  const out = await request<Note>('Alice', `/${second.id}`, 'PATCH', { folderId: null });
  assert.equal(out.folderId, null);
  await request<Note>('Alice', `/${second.id}`, 'PATCH', { folderId: work.id });

  const kept = await request<{ movedNotes: number; deletedNotes: number }>('Alice', `/folders/${work.id}?keepNotes=true`, 'DELETE');
  assert.deepEqual(kept, { movedNotes: 2, deletedNotes: 0 });
  let listing = await request<Listing>('Alice');
  assert.deepEqual(listing.folders, []);
  assert.ok(listing.notes.every((note) => note.folderId === null));

  const archive = await request<NoteFolder>('Alice', '/folders', 'POST', { name: 'Archive' }, 201);
  await request<Note>('Alice', `/${first.id}`, 'PATCH', { folderId: archive.id });
  const dropped = await request<{ movedNotes: number; deletedNotes: number }>('Alice', `/folders/${archive.id}`, 'DELETE');
  assert.deepEqual(dropped, { movedNotes: 0, deletedNotes: 1 });
  listing = await request<Listing>('Alice');
  assert.deepEqual(listing.notes.map((note) => note.id), [second.id]);
  await request('Bob', `/folders/${archive.id}`, 'DELETE', undefined, 404);
});

test('diagram notes keep their type and must hold a diagram', async () => {
  const body = JSON.stringify({ version: 1, title: 'Plan', nodes: [{ id: 'a' }], edges: [] });
  const diagram = await request<Note>('Alice', '', 'POST', { kind: 'diagram', body }, 201);
  assert.equal(diagram.kind, 'diagram');
  assert.equal(diagram.body, body);
  // An empty diagram note may be created and filled later.
  assert.equal((await request<Note>('Alice', '', 'POST', { kind: 'diagram' }, 201)).body, '');
  await request('Alice', '', 'POST', { kind: 'diagram', body: 'not json' }, 400);
  await request('Alice', '', 'POST', { kind: 'diagram', body: '{"nodes":[]}' }, 400);
  await request('Alice', `/${diagram.id}`, 'PATCH', { body: '[1]' }, 400);
  await request('Alice', `/${diagram.id}`, 'PATCH', { kind: 'text' }, 400);
  await request('Alice', '', 'POST', { kind: 'sketch' }, 400);
  // Text notes accept any text, JSON-looking or not.
  assert.equal((await request<Note>('Alice', '', 'POST', { body: '[1]' }, 201)).kind, 'text');
});

test('documents keep a content tree and may be longer than text notes', async () => {
  const document = (text: string) => JSON.stringify({ version: 1, title: 'Report', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } });
  const created = await request<Note>('Alice', '', 'POST', { kind: 'document', body: document('Hello') }, 201);
  assert.equal(created.kind, 'document');
  const long = document('x'.repeat(300_000));
  assert.equal((await request<Note>('Alice', `/${created.id}`, 'PATCH', { body: long })).body, long);
  await request('Alice', `/${created.id}`, 'PATCH', { body: 'plain text' }, 400);
  await request('Alice', `/${created.id}`, 'PATCH', { body: '{"content":{"type":"page"}}' }, 400);
  await request('Alice', '', 'POST', { kind: 'document', body: '[]' }, 400);
  await request('Alice', `/${created.id}`, 'DELETE');
});
