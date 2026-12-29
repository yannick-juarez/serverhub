import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, connect, type AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';

/**
 * FTP, FTPS (explicit and implicit) and SFTP sources, against a real server: one ProFTPD serving the same folder over the
 * four protocols, for a virtual user. Needs proftpd with mod_tls and mod_sftp, and root to run it; skipped otherwise.
 */
const available = process.getuid?.() === 0 && ['/usr/sbin/proftpd', '/usr/sbin/ftpasswd', '/usr/lib/proftpd/mod_sftp.so', '/usr/lib/proftpd/mod_tls.so'].every((file) => existsSync(file));

const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-file-sources-test-')));
chmodSync(temporaryDirectory, 0o755);
process.chdir(temporaryDirectory);
const home = path.join(temporaryDirectory, 'home');
const NOBODY = 65534;
const PASSWORD = 'p@ss: w0rd é';

let server: Server;
let daemon: ChildProcess;
let origin: string;
let secret: string;
let closeDb: () => void;
let common: string;
let customer: string;
let certificate: string;
let fingerprint: string;
const ports: Record<string, number> = {};
let closeSessions: (id: string) => void;

const freePort = () => new Promise<number>((resolve) => { const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)); }); });
const reachable = (port: number) => new Promise<boolean>((resolve) => { const socket = connect(port, '127.0.0.1', () => { socket.destroy(); resolve(true); }); socket.on('error', () => resolve(false)); });
function own(file: string, content?: string | Buffer) {
  if (content === undefined) mkdirSync(file, { recursive: true }); else writeFileSync(file, content);
  chownSync(file, NOBODY, NOBODY);
}

before(async () => {
  if (!available) return;
  own(home);
  const file = (name: string) => path.join(temporaryDirectory, name);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', file('tls.key'), '-out', file('tls.crt')], { stdio: 'ignore' });
  certificate = readFileSync(file('tls.crt'), 'utf8');
  execFileSync('ssh-keygen', ['-q', '-t', 'rsa', '-b', '2048', '-m', 'PEM', '-N', '', '-f', file('host_key')]);
  execFileSync('ssh-keygen', ['-q', '-t', 'rsa', '-b', '2048', '-m', 'PEM', '-N', 'phrase', '-f', file('user_key')]);
  fingerprint = execFileSync('ssh-keygen', ['-lf', file('host_key.pub')], { encoding: 'utf8' }).split(' ')[1];
  mkdirSync(file('keys'));
  writeFileSync(file('keys/reader'), execFileSync('ssh-keygen', ['-e', '-f', file('user_key.pub')]));
  execFileSync('ftpasswd', ['--passwd', '--name=reader', `--uid=${NOBODY}`, `--gid=${NOBODY}`, `--home=${home}`, '--shell=/bin/false', `--file=${file('users')}`, '--stdin', '--sha512'], { input: PASSWORD, stdio: ['pipe', 'ignore', 'ignore'] });
  for (const name of ['ftp', 'ftps', 'implicit', 'sftp']) ports[name] = await freePort();
  const tls = `TLSEngine on\nTLSRSACertificateFile ${file('tls.crt')}\nTLSRSACertificateKeyFile ${file('tls.key')}\nTLSRequired on`;
  const common_ = `AuthUserFile ${file('users')}\nAuthOrder mod_auth_file.c\nRequireValidShell off\nAllowOverwrite on\nUseEncoding on\nDefaultRoot ~`;
  writeFileSync(file('proftpd.conf'), `
ModulePath /usr/lib/proftpd
LoadModule mod_tls.c
LoadModule mod_sftp.c
ServerType standalone
ServerName test
DefaultAddress 127.0.0.1
SocketBindTight on
UseIPv6 off
UseReverseDNS off
User nobody
Group nogroup
PidFile ${file('proftpd.pid')}
ScoreboardFile ${file('scoreboard')}
DelayEngine off
WtmpLog off
SystemLog ${file('proftpd.log')}
TransferLog none
Port ${ports.ftp}
${common_}
<VirtualHost 127.0.0.1>
Port ${ports.ftps}
${common_}
${tls}
TLSProtocol TLSv1.3
</VirtualHost>
<VirtualHost 127.0.0.1>
Port ${ports.implicit}
${common_}
${tls}
TLSProtocol TLSv1.2
TLSOptions UseImplicitSSL
</VirtualHost>
<VirtualHost 127.0.0.1>
Port ${ports.sftp}
${common_}
SFTPEngine on
SFTPHostKey ${file('host_key')}
SFTPAuthorizedUserKeys file:${file('keys')}/%u
</VirtualHost>
`);
  daemon = spawn('/usr/sbin/proftpd', ['-n', '-c', file('proftpd.conf')], { stdio: 'ignore' });
  for (let attempt = 0; attempt < 100 && !(await Promise.all(Object.values(ports).map(reachable))).every(Boolean); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));

  const { filesRouter } = await import('../src/modules/files/files.routes');
  const { connectionsRouter } = await import('../src/modules/connections/connections.routes');
  const { mediaFilesTicketRouter, mediaFilesEditRouter, mediaStreamRouter } = await import('../src/modules/media/media.routes');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const environments = await import('../src/modules/environments/environments.service');
  const { getDb } = await import('../src/modules/storage/db');
  closeSessions = (await import('../src/modules/connections/file-sessions')).closeFileSessions;
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  common = environments.getPrimaryEnvironmentId();
  customer = environments.createEnvironment({ username: 'admin', is_admin: true }, { name: 'Customer', description: '', color: '#3b82f6', banner: null, apps: null }).id;
  getDb().prepare('UPDATE environments SET server_access = 0 WHERE id = ?').run(customer);
  const app = express();
  app.use(express.json());
  app.use('/files', filesRouter);
  app.use('/connections', connectionsRouter);
  app.use('/ticket', requireAuth, requireEnvironment, mediaFilesTicketRouter);
  app.use('/edit', requireAuth, requireEnvironment, mediaFilesEditRouter);
  app.use('/stream', mediaStreamRouter);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  console.error = () => undefined;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  for (const id of sourceIds) closeSessions?.(id);
  daemon?.kill('SIGTERM');
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

const sourceIds: string[] = [];
const headers = (environment = common) => ({ Authorization: `Bearer ${jwt.sign({ username: 'admin', is_admin: true }, secret)}`, 'X-Environment-Id': environment });
async function call<T = Record<string, unknown>>(method: string, route: string, body?: unknown, environment = common) {
  const response = await fetch(`${origin}${route}`, { method, headers: { ...headers(environment), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json() as { data: T; error?: string };
  return { status: response.status, data: payload.data, error: payload.error ?? '' };
}
const query = (target: string) => new URLSearchParams({ path: target }).toString();
const settings = (kind: string) => ({
  name: `Test ${kind}`, protocol: kind === 'implicit' ? 'ftps' : kind, host: kind === 'ftps' || kind === 'implicit' ? 'localhost' : '127.0.0.1', port: ports[kind], username: 'reader', password: PASSWORD,
  ...(kind === 'ftps' || kind === 'implicit' ? { ca: certificate, implicit: kind === 'implicit' } : {}), ...(kind === 'sftp' ? { hostFingerprint: fingerprint } : {}),
});
type Entry = { name: string; path: string; isDirectory: boolean; size: number; modified: string; permissions: string };

for (const kind of ['ftp', 'ftps', 'implicit', 'sftp']) {
  describe(kind, { skip: !available }, () => {
    let root = '';
    const disk = path.join(home, kind);
    const list = async (target = root) => (await call<Entry[]>('GET', `/files?${query(target)}`)).data;

    test('is tested, saved without showing its secrets, and offered in Files', async () => {
      own(disk);
      own(path.join(disk, 'docs'));
      own(path.join(disk, 'docs', 'read me é.txt'), 'bonjour');
      own(path.join(disk, 'big.bin'), Buffer.alloc(3 * 1024 * 1024, 7));
      const input = { ...settings(kind), path: `/${kind}` };
      const tested = await call<{ folder: string; entries: number }>('POST', '/connections/files/test', input);
      assert.equal(tested.status, 200, tested.error);
      assert.deepEqual([tested.data.folder, tested.data.entries], [`/${kind}`, 2]);
      const saved = await call<{ id: string; hasPassword: boolean }>('POST', '/connections/files', input);
      assert.equal(saved.status, 201, saved.error);
      assert.equal(saved.data.hasPassword, true);
      assert.ok(!JSON.stringify(saved.data).includes('w0rd'));
      sourceIds.push(saved.data.id);
      root = `/sources/${saved.data.id}`;
      assert.equal((await call('POST', `/connections/files/${saved.data.id}/test`)).status, 200);
      const { sources } = (await call<{ sources: { id: string }[] }>('GET', '/files/root')).data;
      assert.deepEqual(sources.find((source) => source.id === saved.data.id), { id: saved.data.id, name: `Test ${kind}`, protocol: input.protocol, path: root });
    });

    test('a wrong password, and saved ones sent to another server, are refused', async () => {
      const wrong = await call('POST', '/connections/files/test', { ...settings(kind), password: 'nope-secret' });
      assert.equal(wrong.status, 502);
      assert.match(wrong.error, /refused the username/);
      const id = root.split('/')[2];
      const moved = await call('PATCH', `/connections/files/${id}`, { host: 'evil.example' });
      assert.deepEqual([moved.status, /enter its password/.test(moved.error)], [400, true]);
      assert.equal((await call('POST', `/connections/files/${id}/test`, { host: 'evil.example' })).status, 400);
    });

    test('lists, reads and downloads', async () => {
      const entries = await list();
      assert.deepEqual(entries.map((entry) => [entry.name, entry.isDirectory, entry.path]), [['docs', true, `${root}/docs`], ['big.bin', false, `${root}/big.bin`]]);
      assert.equal(entries[1].size, 3 * 1024 * 1024);
      assert.ok(Math.abs(Date.parse(entries[1].modified) - Date.now()) < 120_000, entries[1].modified);
      assert.equal((await call<{ content: string }>('GET', `/files/read?${query(`${root}/docs/read me é.txt`)}`)).data.content, 'bonjour');
      assert.equal((await call('GET', `/files/read?${query(`${root}/big.bin`)}&maxBytes=1000`)).status, 413);
      const response = await fetch(`${origin}/files/download?${query(`${root}/big.bin`)}`, { headers: headers() });
      assert.match(response.headers.get('content-disposition') ?? '', /big\.bin/);
      assert.equal(response.headers.get('content-length'), String(3 * 1024 * 1024));
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.ok(bytes.equals(Buffer.alloc(3 * 1024 * 1024, 7)));
      const missing = await fetch(`${origin}/files/download?${query(`${root}/nope.bin`)}`, { headers: headers() });
      assert.deepEqual([missing.status, missing.headers.get('content-disposition')], [404, null]);
      assert.equal((await call('GET', `/files?${query(`${root}/nope`)}`)).status, 404);
    });

    test('uploads without overwriting, writes, creates folders, renames, changes permissions', async () => {
      const form = new FormData();
      form.append('files', new Blob(['one']), 'été.txt');
      form.append('files', new Blob(['']), 'empty.txt');
      const send = () => fetch(`${origin}/files/upload?${query(`${root}/docs`)}`, { method: 'POST', headers: headers(), body: form }).then((response) => response.json()) as Promise<{ data: { paths: string[] }; error?: string }>;
      const first = await send();
      assert.deepEqual(first.data?.paths, [`${root}/docs/été.txt`, `${root}/docs/empty.txt`], first.error);
      assert.deepEqual((await send()).data.paths, [`${root}/docs/été-2.txt`, `${root}/docs/empty-2.txt`]);
      assert.equal(readFileSync(path.join(disk, 'docs', 'été.txt'), 'utf8'), 'one');
      // Empty files end the data connection at once, which must not cut its TLS handshake.
      for (let round = 0; round < 15; round++) {
        const empty = await call('PUT', '/files/write', { path: `${root}/docs/empty-2.txt`, content: round % 2 ? 'x' : '' });
        assert.equal(empty.status, 200, empty.error);
      }

      const written = await call('PUT', '/files/write', { path: `${root}/docs/été.txt`, content: 'réécrit' });
      assert.equal(written.status, 200, written.error);
      assert.equal(readFileSync(path.join(disk, 'docs', 'été.txt'), 'utf8'), 'réécrit');
      assert.equal((await call('POST', '/files/mkdir', { path: `${root}/new folder/inner` })).status, 200);
      assert.ok(statSync(path.join(disk, 'new folder', 'inner')).isDirectory());
      assert.equal((await call('PATCH', '/files/rename', { path: `${root}/docs/empty.txt`, newName: 'été.txt' })).status, 409);
      assert.equal((await call('PATCH', '/files/rename', { path: `${root}/docs/empty.txt`, newName: '../up.txt' })).status, 400);
      assert.equal((await call('PATCH', '/files/rename', { path: `${root}/docs/empty.txt`, newName: '-dash.txt' })).status, 200);
      assert.ok(existsSync(path.join(disk, 'docs', '-dash.txt')));
      const mode = await call('PATCH', '/files/permissions', { path: `${root}/docs/-dash.txt`, permissions: '600' });
      assert.equal(mode.status, 200, mode.error);
      assert.equal(statSync(path.join(disk, 'docs', '-dash.txt')).mode & 0o777, 0o600);
    });

    test('duplicates and archives', async () => {
      const copy = await call<{ path: string }>('POST', '/files/duplicate', { path: `${root}/docs` });
      assert.equal(copy.data?.path, `${root}/docs copy`, copy.error);
      assert.deepEqual(readdirSync(path.join(disk, 'docs copy')).sort(), readdirSync(path.join(disk, 'docs')).sort());
      const packed = await call<{ archivePath: string }>('POST', '/files/compress', { paths: [`${root}/docs`, `${root}/big.bin`], archiveName: 'pack' });
      assert.equal(packed.data?.archivePath, `${root}/pack.tar.gz`, packed.error);
      const names = execFileSync('tar', ['-tzf', path.join(disk, 'pack.tar.gz')], { encoding: 'utf8' });
      assert.match(names, /big\.bin/);
      assert.match(names, /docs\/-dash\.txt/);
      const folder = await fetch(`${origin}/files/download?${query(`${root}/docs`)}`, { headers: headers() });
      assert.match(folder.headers.get('content-disposition') ?? '', /docs\.tar\.gz/);
      assert.ok((await folder.arrayBuffer()).byteLength > 100);
    });

    test('media open from a local copy that seeks, and edits go back to the server', async () => {
      const { default: sharp } = await import('sharp');
      own(path.join(disk, 'pic.png'), await sharp({ create: { width: 40, height: 20, channels: 3, background: '#f00' } }).png().toBuffer());
      const ticket = await call<{ ticket: string; name: string; kind: string }>('POST', '/ticket', { path: `${root}/pic.png` });
      assert.deepEqual([ticket.data?.name, ticket.data?.kind], ['pic.png', 'image'], ticket.error);
      const part = await fetch(`${origin}/stream?ticket=${ticket.data.ticket}`, { headers: { Range: 'bytes=1-3' } });
      assert.deepEqual([part.status, await part.text()], [206, 'PNG']);
      if (!existsSync('/usr/bin/convert')) return;
      const edited = await call<{ path: string; name: string }>('POST', '/edit', { path: `${root}/pic.png`, edit: { op: 'rotate', degrees: 90 } });
      assert.equal(edited.data?.path, `${root}/pic-right.png`, edited.error);
      assert.ok(existsSync(path.join(disk, 'pic-right.png')));
    });

    test('names never leave the folder of the source nor carry another command', async () => {
      for (const target of ['/..', '/../..', '/docs/../../', '/a\r\nDELE big.bin', '/a\0b']) {
        assert.equal((await call('GET', `/files?${query(`${root}${target}`)}`)).status, 400, JSON.stringify(target));
        assert.equal((await call('DELETE', `/files?${query(`${root}${target}`)}`)).status, 400, JSON.stringify(target));
      }
      assert.ok(existsSync(path.join(disk, 'big.bin')));
      for (const [method, route, body] of [['DELETE', `/files?${query(root)}`], ['PATCH', '/files/rename', { path: root, newName: 'x' }], ['DELETE', '/files/batch', { paths: [`${root}/big.bin`, '/assets/a'] }]] as [string, string, unknown?][]) {
        assert.equal((await call(method, route, body)).status, 400, route);
      }
      assert.equal((await call('GET', `/files?${query(root)}`, undefined, customer)).status, 404, 'a source belongs to its environment');
    });

    test('deletes a folder with what it holds, links without what they lead to', async () => {
      own(path.join(disk, 'kept'));
      own(path.join(disk, 'kept', 'original.txt'), 'x');
      symlinkSync('../kept', path.join(disk, 'docs copy', 'link'));
      const removed = await call('DELETE', '/files/batch', { paths: [`${root}/docs copy`, `${root}/big.bin`] });
      assert.equal(removed.status, 200, removed.error);
      assert.ok(!existsSync(path.join(disk, 'docs copy')) && !existsSync(path.join(disk, 'big.bin')));
      assert.ok(existsSync(path.join(disk, 'kept', 'original.txt')));
    });

    test('several requests share a few connections, and a cancelled download leaves the others working', async () => {
      own(path.join(disk, 'huge.bin'), Buffer.alloc(60 * 1024 * 1024));
      const controller = new AbortController();
      const response = await fetch(`${origin}/files/download?${query(`${root}/huge.bin`)}`, { headers: headers(), signal: controller.signal });
      await response.body!.getReader().read();
      controller.abort();
      const results = await Promise.all(Array.from({ length: 8 }, () => call('GET', `/files?${query(root)}`)));
      assert.deepEqual(results.map((result) => result.status), Array(8).fill(200), results.find((result) => result.error)?.error);
      const sessions = execFileSync('ps', ['--ppid', String(daemon.pid), '-o', 'pid='], { encoding: 'utf8' }).trim().split('\n').length;
      assert.ok(sessions <= 3 * 4, `${sessions} connections`);
    });
  });
}

describe('protections', { skip: !available }, () => {
  test('FTPS checks the certificate and never falls back to plain FTP', async () => {
    const untrusted = await call('POST', '/connections/files/test', { ...settings('ftps'), ca: '' });
    assert.equal(untrusted.status, 502);
    assert.match(untrusted.error, /certificate of the server is not trusted/);
    const otherName = await call('POST', '/connections/files/test', { ...settings('ftps'), host: '127.0.0.1' });
    assert.match(otherName.error, /certificate of the server is not trusted/);
    assert.equal((await call('POST', '/connections/files/test', { ...settings('ftps'), ca: '', verifyCertificate: false })).status, 200);
    assert.equal((await call('POST', '/connections/files/test', { ...settings('ftps'), port: ports.ftp })).status, 502, 'a server without TLS is refused');
  });

  test('SFTP reads the host key, accepts only the saved one, and logs in with a key', async () => {
    const read = await call<{ fingerprint: string }>('POST', '/connections/files/host-key', { host: '127.0.0.1', port: ports.sftp });
    assert.equal(read.data?.fingerprint, fingerprint, read.error);
    const other = await call('POST', '/connections/files/test', { ...settings('sftp'), hostFingerprint: `SHA256:${'A'.repeat(43)}` });
    assert.deepEqual([other.status, /host key of the server is not the saved one/.test(other.error)], [502, true]);
    assert.equal((await call('POST', '/connections/files/test', { ...settings('sftp'), hostFingerprint: '' })).status, 400);
    const { password: _password, ...withoutPassword } = settings('sftp');
    const key = { ...withoutPassword, privateKey: readFileSync(path.join(temporaryDirectory, 'user_key'), 'utf8'), passphrase: 'phrase' };
    const logged = await call('POST', '/connections/files/test', key);
    assert.equal(logged.status, 200, logged.error);
    assert.equal((await call('POST', '/connections/files/test', { ...key, passphrase: 'wrong' })).status, 502);
  });

  test('an environment without server access only reaches servers on the internet', async () => {
    for (const host of ['127.0.0.1', 'localhost', '10.0.0.1', '169.254.169.254', '[::1]']) {
      const refused = await call('POST', '/connections/files/test', { ...settings('ftp'), host }, customer);
      assert.equal(refused.status, 403, `${host}: ${refused.error}`);
      assert.equal((await call('POST', '/connections/files/host-key', { host, port: ports.sftp }, customer)).status, 403, host);
    }
  });

  test('credentials are encrypted at rest, and gone with the source', async () => {
    const { getDb } = await import('../src/modules/storage/db');
    const rows = getDb().prepare('SELECT config FROM file_sources').all() as { config: string }[];
    assert.equal(rows.length, 4);
    assert.ok(rows.every(({ config }) => !config.includes('reader') && !config.includes('w0rd')));
    const id = sourceIds[0];
    assert.equal((await call('PATCH', `/connections/files/${id}`, { name: 'Renamed' })).status, 200, 'without typing the password again');
    assert.equal((await call('GET', `/files?${query(`/sources/${id}`)}`)).status, 200);
    assert.equal((await call('DELETE', `/connections/files/${id}`)).status, 200);
    assert.equal((await call('GET', `/files?${query(`/sources/${id}`)}`)).status, 404);
  });
});
