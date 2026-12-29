import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { InterfaceFile } from '../src/modules/interfaces/interfaces.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-interfaces-'));
process.chdir(temporaryDirectory);
let server: Server;
let origin: string;
let token: string;
let outsiderToken: string;
let home: string;
let other: string;
let disabled: string;
let closeDb: () => void;

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  environments.getPrimaryEnvironmentId();
  await createUser('interface-owner', 'password', 'none');
  await createUser('interface-outsider', 'password', 'none');
  const user = { username: 'interface-owner', is_admin: false };
  const create = (name: string, apps: string[] | null) => environments.createEnvironment({ ...user, is_admin: true }, {
    name, apps, description: '', color: '#3b82f6', banner: null,
  }).id;
  home = create('home', ['sources']);
  other = create('other', null);
  disabled = create('disabled', []);
  token = jwt.sign(user, config.jwt.secret);
  outsiderToken = jwt.sign({ username: 'interface-outsider', is_admin: false }, config.jwt.secret);
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/interfaces/files`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function headers(environment: string, auth = token): Record<string, string> {
  return { 'X-Environment-Id': environment, ...(auth ? { Authorization: `Bearer ${auth}` } : {}) };
}

function form(destination: string, files: { name: string; content: string }[]): FormData {
  const body = new FormData();
  body.append('destination', destination);
  for (const file of files) body.append('files', new Blob([file.content]), file.name);
  return body;
}

test('CSV files are authenticated, isolated, persistent and downloadable', async () => {
  assert.equal((await fetch(origin, { headers: headers(home, '') })).status, 401);
  assert.equal((await fetch(origin, { headers: headers(home, outsiderToken) })).status, 403);
  assert.equal((await fetch(origin, { headers: headers(disabled) })).status, 200, 'Sources manages these files even without Table');
  const uploaded = await fetch(origin, { method: 'POST', headers: headers(home), body: form('/reports', [
    { name: 'données.csv', content: 'a,b\n1,2' }, { name: 'données.csv', content: 'a,b\n3,4' },
  ]) });
  assert.equal(uploaded.status, 201);
  const { data: files } = await uploaded.json() as { data: InterfaceFile[] };
  assert.deepEqual(files.map((file) => file.name), ['données.csv', 'données-1.csv']);
  assert.deepEqual(files.map((file) => file.destination), ['/reports', '/reports']);
  assert.equal((await fetch(`${origin}/${files[0].id}`, { headers: headers(other) })).status, 404);
  assert.deepEqual((await (await fetch(origin, { headers: headers(other) })).json()).data, []);
  closeDb();
  assert.equal((await (await fetch(`${origin}/${files[0].id}`, { headers: headers(home) })).text()), 'a,b\n1,2');
  assert.equal((await (await fetch(origin, { headers: headers(home) })).json()).data.length, 2);
});

test('invalid uploads are rejected without storing a partial batch', async () => {
  const send = (body: FormData) => fetch(origin, { method: 'POST', headers: headers(other), body });
  assert.equal((await send(form('/../escape', [{ name: 'ok.csv', content: 'x' }]))).status, 400);
  assert.equal((await send(form('/', [{ name: 'ok.csv', content: 'x' }, { name: 'bad.txt', content: 'x' }]))).status, 400);
  assert.equal((await send(form('/', []))).status, 400);
  assert.equal((await send(form('/', Array.from({ length: 6 }, (_, index) => ({ name: `${index}.csv`, content: 'x' }))))).status, 400);
  const tooLarge = new FormData();
  tooLarge.append('files', new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]), 'large.csv');
  assert.equal((await send(tooLarge)).status, 413);
  assert.deepEqual((await (await fetch(origin, { headers: headers(other) })).json()).data, []);
  const maximum = new FormData();
  maximum.append('files', new Blob([new Uint8Array(10 * 1024 * 1024)]), 'maximum.csv');
  assert.equal((await send(maximum)).status, 201);
  const { deleteEnvironment } = await import('../src/modules/environments/environments.service');
  deleteEnvironment({ username: 'interface-owner', is_admin: false }, other);
  const { getDb } = await import('../src/modules/storage/db');
  assert.equal((getDb().prepare('SELECT count(*) AS count FROM interface_files WHERE environment_id = ?').get(other) as { count: number }).count, 0);
});

test('spreadsheets are saved with revisions, renamed and deleted', async () => {
  const xlsx = 'PK\x03\x04workbook';
  assert.equal((await fetch(origin, { method: 'POST', headers: headers(home), body: form('/', [{ name: 'fake.xlsx', content: '<html>' }]) })).status, 400);
  const uploaded = await fetch(origin, { method: 'POST', headers: headers(home), body: form('/', [
    { name: 'book.xlsx', content: xlsx }, { name: 'book.xlsx', content: xlsx }, { name: 'data.tsv', content: 'a\tb' },
  ]) });
  assert.equal(uploaded.status, 201);
  const { data: files } = await uploaded.json() as { data: InterfaceFile[] };
  assert.deepEqual(files.map((file) => [file.name, file.revision]), [['book.xlsx', 1], ['book-1.xlsx', 1], ['data.tsv', 1]]);
  const put = (id: string, revision: number, content: string, environment = home) => {
    const body = new FormData();
    body.append('revision', String(revision));
    body.append('files', new Blob([content]), 'content');
    return fetch(`${origin}/${id}`, { method: 'PUT', headers: headers(environment), body });
  };
  const saved = await put(files[2].id, 1, 'a\tc');
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).data.revision, 2);
  assert.equal((await put(files[2].id, 1, 'stale')).status, 409);
  assert.equal((await put(files[0].id, 1, 'not a workbook')).status, 400);
  assert.equal(await (await fetch(`${origin}/${files[2].id}`, { headers: headers(home) })).text(), 'a\tc');
  const patch = (id: string, name: string) => fetch(`${origin}/${id}`, {
    method: 'PATCH', headers: { ...headers(home), 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  });
  assert.equal((await patch(files[1].id, 'book')).status, 409);
  assert.equal((await (await patch(files[1].id, 'budget')).json()).data.name, 'budget.xlsx');
  assert.equal((await fetch(`${origin}/${files[1].id}`, { method: 'DELETE', headers: headers(home) })).status, 200);
  assert.equal((await fetch(`${origin}/${files[1].id}`, { headers: headers(home) })).status, 404);
});

test('files of any size go to Assets in parts and stream back', async () => {
  const api = origin.replace(/\/files$/, '');
  const json = { ...headers(home), 'Content-Type': 'application/json' };
  const start = (body: object) => fetch(`${api}/uploads`, { method: 'POST', headers: json, body: JSON.stringify(body) });
  const part = (id: string, offset: number, body: string | Uint8Array, environment = home) => fetch(`${api}/uploads/${id}?offset=${offset}`, {
    method: 'PUT', headers: { ...headers(environment), 'Content-Type': 'application/octet-stream' }, body: body as BodyInit });
  const complete = (id: string) => fetch(`${api}/uploads/${id}/complete`, { method: 'POST', headers: headers(home) });
  const begin = async (body: object) => (await (await start(body)).json()).data.id as string;

  assert.equal((await start({ name: 'huge.csv', destination: '/', size: 2 ** 52 })).status, 507);
  for (const destination of ['/../out', '/.uploads']) assert.equal((await start({ name: 'a.csv', destination, size: 1 })).status, 400);
  assert.equal((await start({ name: 'a.exe', destination: '/', size: 1 })).status, 400);

  // Over the old 10 MB limit.
  const line = 'id,"a ""quoted"" cell",é\r\n';
  const content = Buffer.from(line.repeat(500_000));
  const id = await begin({ name: 'big.csv', destination: 'big/data', size: content.length });
  const half = 8 * 1024 * 1024 + 1;
  assert.equal((await part(id, 5, 'gap')).status, 409);
  assert.equal((await part(id, 0, content.subarray(0, half))).status, 200);
  assert.equal((await complete(id)).status, 409);
  assert.equal((await part(id, 0, content.subarray(0, half))).status, 200, 'a repeated part replaces itself');
  assert.equal((await part(id, half, Buffer.concat([content.subarray(half), Buffer.from('x')]))).status, 413);
  assert.equal((await part(id, half, content.subarray(half))).status, 200);
  const done = await complete(id);
  assert.equal(done.status, 201);
  const file = (await done.json()).data as InterfaceFile;
  assert.equal(file.destination, '/big/data');
  const onDisk = path.join(temporaryDirectory, 'storage/assets/big/data/big.csv');
  assert.ok(readFileSync(onDisk).equals(content));
  assert.ok(Buffer.from(await (await fetch(`${origin}/${file.id}`, { headers: headers(home) })).arrayBuffer()).equals(content));
  assert.equal((await fetch(new URL(file.url!, origin), { headers: { Range: 'bytes=0-1' } })).status, 206);
  assert.ok((await (await fetch(`${api}/folders`, { headers: headers(home) })).json()).data.includes('/big/data'));
  assert.ok(!(await (await fetch(`${api}/folders`, { headers: headers(home) })).json()).data.includes('/.uploads'));

  // Streaming gives the same rows as parsing the whole text, wherever the pieces are cut.
  const { readCsvFile, parseCsv } = await import('../src/modules/graphs/graphs.engine');
  assert.deepEqual(await readCsvFile(onDisk, 1_000_000), parseCsv(content.toString('utf8'), 1_000_000));
  assert.equal((await readCsvFile(onDisk, 10)).length, 10);

  // New content for an existing file keeps its place; a stale revision is refused.
  const saveId = await begin({ fileId: file.id, revision: 1, size: 3 });
  await part(saveId, 0, 'a,b');
  assert.equal((await (await complete(saveId)).json()).data.revision, 2);
  assert.equal(readFileSync(onDisk, 'utf8'), 'a,b');
  const staleId = await begin({ fileId: file.id, revision: 1, size: 3 });
  await part(staleId, 0, 'c,d');
  assert.equal((await complete(staleId)).status, 409);
  assert.equal(readFileSync(onDisk, 'utf8'), 'a,b');

  const cancelled = await begin({ name: 'no.csv', destination: '/', size: 3 });
  assert.equal((await fetch(`${api}/uploads/${cancelled}`, { method: 'DELETE', headers: headers(home) })).status, 200);
  assert.deepEqual(readdirSync(path.join(temporaryDirectory, 'storage/assets/.uploads')), []);
  assert.equal((await fetch(`${origin}/${file.id}`, { method: 'DELETE', headers: headers(home) })).status, 200);
  assert.ok(!existsSync(onDisk));
});
