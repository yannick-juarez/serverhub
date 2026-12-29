import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createSecureContext, TLSSocket, type SecureContext } from 'node:tls';
import { createConnection, createServer, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { Server as SshServer, utils } from 'ssh2';
import type { DbConnectionInput, PublicDbConnection } from '../src/modules/connections/connections.service';
import type { EnvironmentAccess } from '../src/modules/environments/environments.service';

const originalCwd = process.cwd();
const directory = mkdtempSync(path.join(tmpdir(), 'serverhub-connections-'));
process.chdir(directory);
let http: HttpServer;
let pg: TcpServer;
let pgTls: TcpServer;
let my: TcpServer;
let myTls: TcpServer;
let ssh: SshServer;
let origin: string;
let secret: string;
let home: string;
let work: string;
let fingerprint: string;
let ca: string;
let userPrivateKey: string;
let closeDb: () => void;
const sockets = new Set<Socket>();
const queries: string[] = [];
const errors: unknown[] = [];

function track(socket: Socket): void {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.on('error', () => socket.destroy());
}
const port = (server: TcpServer | SshServer) => (server.address() as AddressInfo).port;
function pgMessage(type: string, payload: Buffer): Buffer {
  const size = Buffer.alloc(4); size.writeInt32BE(payload.length + 4);
  return Buffer.concat([Buffer.from(type), size, payload]);
}
function postgres(socket: Socket, tlsContext?: SecureContext): void {
  track(socket);
  let startup = true;
  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= (startup ? 4 : 5)) {
      const length = buffer.readInt32BE(startup ? 0 : 1);
      const full = length + (startup ? 0 : 1);
      if (buffer.length < full) return;
      const message = buffer.subarray(0, full);
      buffer = buffer.subarray(full);
      if (startup) {
        if (message.readInt32BE(4) === 80877103) {
          if (!tlsContext) { socket.write('N'); continue; }
          socket.removeAllListeners('data');
          socket.write('S');
          postgres(new TLSSocket(socket, { isServer: true, secureContext: tlsContext }));
          return;
        }
        startup = false;
        socket.write(Buffer.concat([
          pgMessage('R', Buffer.alloc(4)),
          pgMessage('S', Buffer.from('server_version\0' + '16.0\0')),
          pgMessage('Z', Buffer.from('I')),
        ]));
      } else if (message[0] === 88) socket.end();
      else if (message[0] === 81) {
        const sql = message.subarray(5, -1).toString();
        queries.push(sql);
        const column = Buffer.alloc(18);
        column.writeInt32BE(23, 6); column.writeInt16BE(4, 10); column.writeInt32BE(-1, 12);
        const row = Buffer.alloc(6); row.writeInt16BE(1); row.writeInt32BE(1, 2);
        socket.write(Buffer.concat([
          pgMessage('T', Buffer.concat([Buffer.from([0, 1]), Buffer.from('one\0'), column])),
          pgMessage('D', Buffer.concat([row, Buffer.from('1')])),
          pgMessage('C', Buffer.from('SELECT 1\0')), pgMessage('Z', Buffer.from('I')),
        ]));
      }
    }
  });
}

function mysqlProtocol(socket: Socket, tlsContext?: SecureContext): void {
  track(socket);
  const packet = (payload: Buffer, sequence: number) => {
    const header = Buffer.alloc(4); header.writeUIntLE(payload.length, 0, 3); header[3] = sequence;
    return Buffer.concat([header, payload]);
  };
  const details = Buffer.alloc(16);
  details.writeUInt16LE(tlsContext ? 0x8a09 : 0x8209); details[2] = 45; details.writeUInt16LE(2, 3);
  details.writeUInt16LE(8, 5); details[7] = 21;
  socket.write(packet(Buffer.concat([Buffer.from([10]), Buffer.from('8.0-test\0'),
    Buffer.from([1, 0, 0, 0]), Buffer.from('12345678\0'), details,
    Buffer.alloc(2), Buffer.from('123456789012\0'), Buffer.from('mysql_native_password\0')]), 0));
  let authentication = true;
  let buffer = Buffer.alloc(0);
  const receive = (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const length = buffer.readUIntLE(0, 3);
      if (buffer.length < length + 4) return;
      const sequence = buffer[3];
      const message = buffer.subarray(4, length + 4);
      buffer = buffer.subarray(length + 4);
      if (authentication) {
        if (tlsContext && message.length === 32 && (message.readUInt32LE() & 0x800)) {
          socket.pause();
          socket.removeListener('data', receive);
          if (buffer.length) socket.unshift(buffer);
          buffer = Buffer.alloc(0);
          socket = new TLSSocket(socket, { isServer: true, secureContext: tlsContext });
          track(socket); socket.on('data', receive);
          socket.resume();
          return;
        }
        authentication = false;
        socket.write(packet(Buffer.from([0, 0, 0, 2, 0, 0, 0]), sequence + 1));
      } else if (message[0] === 1) socket.end();
      else if (message[0] === 3) {
        queries.push(message.subarray(1).toString());
        const column = Buffer.concat([Buffer.from([3]), Buffer.from('def'),
          Buffer.from([0, 0, 0, 3]), Buffer.from('one'), Buffer.from([0, 12, 45, 0, 4, 0, 0, 0, 3, 0, 0, 0, 0, 0])]);
        const eof = Buffer.from([0xfe, 0, 0, 2, 0]);
        socket.write(Buffer.concat([packet(Buffer.from([1]), 1), packet(column, 2),
          packet(eof, 3), packet(Buffer.from([1, 49]), 4), packet(eof, 5)]));
      }
    }
  };
  socket.on('data', receive);
}

async function call<T>(route: string, options: { method?: string; body?: unknown; environment?: string; user?: string; status?: number } = {}): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Environment-Id': options.environment ?? home,
      Authorization: `Bearer ${jwt.sign({ username: options.user ?? 'owner', is_admin: false }, secret)}` },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json() as { success: boolean; data: T; error?: string };
  assert.equal(response.status, options.status ?? 200, JSON.stringify(envelope));
  assert.equal(envelope.success, response.status < 400);
  return envelope.data;
}
function config(engine: DbConnectionInput['engine'] = 'postgresql'): DbConnectionInput {
  return { name: 'Test database', engine, host: '127.0.0.1', port: port(engine === 'mysql' ? my : pg),
    username: 'reader', password: 'database-secret', default_database: 'analytics', tls: 'disabled', ssh: null };
}

before(async () => {
  const { router } = await import('../src/routes');
  const { config: env } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = env.jwt.secret;
  await createUser('owner', 'test-password', 'none');
  await createUser('member', 'test-password', 'none');
  const app = express(); app.use(express.json()); app.use('/api', router);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    errors.push(error);
    const status = error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) : 500;
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Error' });
  });
  await new Promise<void>((resolve) => { http = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
  home = (await call<EnvironmentAccess>('/environments', { method: 'POST', body: { name: 'Home' }, status: 201 })).id;
  work = (await call<EnvironmentAccess>('/environments', { method: 'POST', body: { name: 'Work' }, status: 201 })).id;
  // These servers listen on this machine.
  (await import('../src/modules/storage/db')).getDb().exec('UPDATE environments SET server_access = 1');
  await call(`/environments/${home}/members`, { method: 'POST', body: { username: 'member', role: 'member' }, status: 201 });
  pg = createServer((socket) => postgres(socket));
  my = createServer((socket) => mysqlProtocol(socket));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', path.join(directory, 'tls.key'), '-out', path.join(directory, 'tls.crt'),
    '-days', '1', '-subj', '/CN=db.test', '-addext', 'subjectAltName=DNS:db.test'], { stdio: 'ignore' });
  ca = readFileSync(path.join(directory, 'tls.crt'), 'utf8');
  const context = createSecureContext({ cert: ca, key: readFileSync(path.join(directory, 'tls.key')) });
  pgTls = createServer((socket) => postgres(socket, context));
  myTls = createServer((socket) => mysqlProtocol(socket, context));
  await Promise.all([pg, my, pgTls, myTls].map((server) => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))));
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs1' }).toString();
  const parsed = utils.parseKey(key);
  if (parsed instanceof Error || Array.isArray(parsed)) throw new Error('Cannot create test SSH host key.');
  fingerprint = `SHA256:${createHash('sha256').update(parsed.getPublicSSH()).digest('base64').replace(/=+$/, '')}`;
  userPrivateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs1' }).toString();
  const userKey = utils.parseKey(userPrivateKey);
  if (userKey instanceof Error || Array.isArray(userKey)) throw new Error('Cannot create test SSH user key.');
  ssh = new SshServer({ hostKeys: [key] }, (client) => {
    client.on('error', () => client.end());
    client.on('authentication', (context) => {
      if (context.method === 'password' && context.password === 'ssh-secret') context.accept();
      else if (context.method === 'publickey' && context.key.data.equals(userKey.getPublicSSH()) &&
        (!context.signature || userKey.verify(context.blob, context.signature, context.hashAlgo) === true)) context.accept();
      else context.reject();
    });
    client.on('ready', () => client.on('tcpip', (accept, _reject, info) => {
      const channel = accept();
      const socket = createConnection(info.destPort, ['db.test', 'wrong.test'].includes(info.destIP) ? '127.0.0.1' : info.destIP);
      track(socket);
      channel.on('error', () => socket.destroy());
      channel.on('close', () => socket.destroy());
      socket.on('close', () => channel.destroy());
      channel.pipe(socket).pipe(channel);
    }));
  });
  await new Promise<void>((resolve) => ssh.listen(0, '127.0.0.1', resolve));
});
after(async () => {
  for (const socket of sockets) socket.destroy();
  await Promise.all([http, pg, pgTls, my, myTls, ssh].map((server) => new Promise<void>((resolve) => server?.close(() => resolve()))));
  closeDb?.(); process.chdir(originalCwd); rmSync(directory, { recursive: true, force: true });
});

test('migrates global connections and their IDs only into the primary environment', async () => {
  const { readStorage } = await import('../src/modules/storage/storage.service');
  const { getPrimaryEnvironmentId } = await import('../src/modules/environments/environments.service');
  const { listConnections } = await import('../src/modules/connections/connections.service');
  const { getDb } = await import('../src/modules/storage/db');
  const legacy = await readStorage();
  const migrated = await listConnections(getPrimaryEnvironmentId());
  assert.deepEqual(migrated.db.map((item) => item.db_id).sort(), legacy.connections.db.map((item) => item.db_id).sort());
  assert.ok(migrated.db.every((item) => item.tls === 'disabled' && !('password' in item)));
  assert.deepEqual((await readStorage()).requests, legacy.requests);
  assert.equal((getDb().prepare('SELECT count(*) AS count FROM db_connections').get() as { count: number }).count, 0);
  assert.equal((await listConnections(home)).db.length, 0);
});

test('persists encrypted credentials, redacts API secrets, preserves passwords on edit and scopes all access', async () => {
  const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: config(), status: 201 });
  assert.equal(saved.hasPassword, true);
  assert.equal('password' in saved, false);
  assert.equal(saved.environment_id, home);
  const updated = await call<PublicDbConnection>(`/connections/db/${saved.db_id}`, { method: 'PATCH', body: { name: 'Renamed' } });
  assert.equal(updated.hasPassword, true);
  const { getDbConnectionById } = await import('../src/modules/connections/connections.service');
  assert.equal((await getDbConnectionById(saved.db_id, home))?.password, 'database-secret');
  const { getDb } = await import('../src/modules/storage/db');
  const row = getDb().prepare('SELECT config FROM environment_db_connections WHERE db_id = ?').get(saved.db_id) as { config: string };
  assert.ok(!row.config.includes('database-secret'));
  assert.equal(statSync(path.join(directory, 'storage/db-credentials.key')).mode & 0o077, 0);
  assert.equal(readFileSync(path.join(directory, 'storage/db-credentials.key')).length, 32);
  closeDb();
  const visible = await call<{ db: PublicDbConnection[] }>('/connections');
  assert.equal(visible.db.find((item) => item.db_id === saved.db_id)?.name, 'Renamed');
  assert.equal((await call<{ db: PublicDbConnection[] }>('/connections', { environment: work })).db.length, 0);
  for (const route of [`/connections/db/${saved.db_id}/test`, `/db/sources/${saved.db_id}/query`]) {
    await call(route, { method: 'POST', body: route.endsWith('/query') ? { sql: 'SELECT 1' } : {}, environment: work, status: 404 });
  }
  await call(`/connections/db/${saved.db_id}`, { method: 'PATCH', body: { name: 'Hijack' }, environment: work, status: 404 });
  await call(`/connections/db/${saved.db_id}`, { method: 'DELETE', environment: work, status: 404 });
  await call('/connections/db', { method: 'POST', body: config(), user: 'member', status: 403 });
  await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: {}, user: 'member', status: 403 });
  await call(`/connections/db/${saved.db_id}`, { method: 'PATCH', body: { password: '' } });
  assert.equal((await getDbConnectionById(saved.db_id, home))?.password, '');
});

test('rejects unsupported fields, invalid engines, ports, TLS and incomplete SSH configuration', async () => {
  for (const patch of [{ engine: 'sqlite' }, { port: '5432' }, { port: 0 }, { port: 65536 }, { port: 2.5 },
    { tls: 'insecure' }, { host: '' }, { environment_id: work }, { ssh: { host: 'host' } }]) {
    await call('/connections/db', { method: 'POST', body: { ...config(), ...patch }, status: 400 });
  }
  const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: config(), status: 201 });
  await call(`/connections/db/${saved.db_id}`, { method: 'PATCH', body: { db_id: 'changed' }, status: 400 });
  await call('/connections/db/test', { method: 'POST', body: [], status: 400 });
  await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: [], status: 400 });
});

test('real driver handshakes and SELECT 1 work for PostgreSQL and MySQL, including Database browsing', async () => {
  for (const engine of ['postgresql', 'mysql'] as const) {
    const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: config(engine), status: 201 });
    const checked = await call<{ reachable: boolean; durationMs: number }>(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: {} });
    assert.equal(checked.reachable, true);
    assert.ok(checked.durationMs >= 0);
    const result = await call<{ rows: Array<{ one: number }> }>(`/db/sources/${saved.db_id}/query`, { method: 'POST', body: { sql: 'SELECT 1' }, user: 'member' });
    assert.equal(result.rows[0].one, 1);
    assert.ok((await call<{ db: PublicDbConnection[] }>('/connections')).db.find((item) => item.db_id === saved.db_id)?.lastCheck?.success);
    await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: { tls: 'verify' }, status: 502 });
    assert.equal((await call<{ db: PublicDbConnection[] }>('/connections')).db.find((item) => item.db_id === saved.db_id)?.lastCheck?.success, true);
    await call(`/connections/db/${saved.db_id}`, { method: 'PATCH', body: { tls: 'verify' } });
    await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: {}, status: 502 });
    const failed = (await call<{ db: PublicDbConnection[] }>('/connections')).db.find((item) => item.db_id === saved.db_id);
    assert.equal(failed?.lastCheck?.success, false);
    assert.ok(failed?.lastCheck?.error);
  }
  assert.ok(queries.filter((sql) => sql === 'SELECT 1').length >= 4);
});

test('SSH forwarding is operational, credentials stay private, and changed host keys fail closed', async () => {
  const input = { ...config(), ssh: { host: '127.0.0.1', port: port(ssh), username: 'tunnel',
    password: 'ssh-secret', hostFingerprint: fingerprint } };
  const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: input, status: 201 });
  assert.equal(saved.ssh?.hasPassword, true);
  assert.equal('password' in saved.ssh!, false);
  await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: {} });
  const result = await call<{ rows: Array<{ one: number }> }>(`/db/sources/${saved.db_id}/query`, { method: 'POST', body: { sql: 'SELECT 1' } });
  assert.equal(result.rows[0].one, 1);
  await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: { ssh: { hostFingerprint: `SHA256:${Buffer.alloc(32).toString('base64')}` } }, status: 502 });
  assert.ok(errors.some((error) => error instanceof Error && /verification failed/i.test(error.message)));
  assert.ok(!errors.some((error) => error instanceof Error && /ssh-secret|database-secret/.test(error.message)));
});

test('private-key SSH authentication and verified TLS work together and reject unknown CAs or wrong hostnames', async () => {
  for (const engine of ['postgresql', 'mysql'] as const) {
    const input = { ...config(engine), host: 'db.test', port: port(engine === 'mysql' ? myTls : pgTls), tls: 'verify', ca,
      ssh: { host: '127.0.0.1', port: port(ssh), username: 'tunnel', privateKey: userPrivateKey, hostFingerprint: fingerprint } };
    const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: input, status: 201 });
    assert.equal(saved.ssh?.hasPrivateKey, true);
    assert.equal('privateKey' in saved.ssh!, false);
    await call(`/connections/db/${saved.db_id}`, { method: 'PATCH', body: { name: 'TLS source' } });
    await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: {} });
    await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: { ca: '' }, status: 502 });
    await call(`/connections/db/${saved.db_id}/test`, { method: 'POST', body: { host: 'wrong.test' }, status: 502 });
    const result = await call<{ rows: Array<{ one: number }> }>(`/db/sources/${saved.db_id}/query`, { method: 'POST', body: { sql: 'SELECT 1' } });
    assert.equal(result.rows[0].one, 1);
  }
});

test('encrypted credentials are authenticated against their connection and environment', async () => {
  const { encryptCredentials, decryptCredentials } = await import('../src/modules/connections/credentials');
  const encrypted = encryptCredentials({ password: 'test-value' }, `${home}:connection`);
  assert.deepEqual(decryptCredentials(encrypted, `${home}:connection`), { password: 'test-value' });
  assert.throws(() => decryptCredentials(encrypted, `${work}:connection`));
  const parts = encrypted.split('.');
  const tampered = Buffer.from(parts[2], 'base64'); tampered[0] ^= 1;
  parts[2] = tampered.toString('base64');
  assert.throws(() => decryptCredentials(parts.join('.'), `${home}:connection`));
});

test('an old connection check cannot overwrite the status of a newly saved configuration', async () => {
  const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: config(), status: 201 });
  const { requireDbConnection, recordConnectionCheck } = await import('../src/modules/connections/connections.service');
  const previous = await requireDbConnection(saved.db_id, home);
  await call(`/connections/db/${saved.db_id}`, { method: 'PATCH', body: { name: 'Changed' } });
  const { getDb } = await import('../src/modules/storage/db');
  getDb().prepare('UPDATE environment_db_connections SET updated_at = ? WHERE db_id = ?').run(previous.updated_at, saved.db_id);
  recordConnectionCheck(previous, true, null);
  assert.equal((await requireDbConnection(saved.db_id, home)).lastCheck, null);
  assert.equal('configRevision' in saved, false);
});

test('saved SQL requests cannot cross environments and deleting a connection leaves the external server intact', async () => {
  const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: config(), status: 201 });
  const folder = await call<{ request_folder_id: string }>('/requests/folders', {
    method: 'POST', body: { db_id: saved.db_id, folder_name: 'Queries' }, status: 201,
  });
  await call(`/requests?db_id=${saved.db_id}`, { environment: work, status: 404 });
  await call(`/requests/folders/${folder.request_folder_id}`, { method: 'PATCH', body: { folder_name: 'Attack' }, environment: work, status: 404 });
  await call(`/requests/folders/${folder.request_folder_id}`, { method: 'DELETE', environment: work, status: 404 });
  await call(`/connections/db/${saved.db_id}`, { method: 'DELETE' });
  await call(`/requests/folders/${folder.request_folder_id}`, { method: 'DELETE', status: 404 });
  await call('/connections/db/test', { method: 'POST', body: config() });
});

test('deleting an environment also removes its SQL connections and saved request library', async () => {
  const saved = await call<PublicDbConnection>('/connections/db', { method: 'POST', body: config(), environment: work, status: 201 });
  await call('/requests/sql', { method: 'POST', environment: work,
    body: { db_id: saved.db_id, request_name: 'Check', sql_text: 'SELECT 1' }, status: 201 });
  await call(`/environments/${work}`, { method: 'DELETE' });
  const { getDb } = await import('../src/modules/storage/db');
  for (const table of ['environment_db_connections', 'sql_requests']) {
    const row = getDb().prepare(`SELECT count(*) AS count FROM ${table} WHERE db_id = ?`).get(saved.db_id) as { count: number };
    assert.equal(row.count, 0);
  }
});

test('sources are always there, but reach local servers only with server access', async () => {
  const disabled = await call<EnvironmentAccess>('/environments', { method: 'POST', body: { name: 'Disabled', apps: [] }, status: 201 });
  await call('/connections', { environment: disabled.id });
  await call('/connections/db/test', { method: 'POST', body: config(), environment: disabled.id, status: 403 });
  await call(`/environments/${disabled.id}`, { method: 'PATCH', body: { serverAccess: true }, status: 403 });
});
