import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import dns from 'node:dns/promises';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-remote-files-test-')));
const filesRoot = path.join(directory, 'storage', 'assets');
mkdirSync(filesRoot, { recursive: true });
mkdirSync(path.join(directory, 'outside'));
symlinkSync(path.join(directory, 'outside'), path.join(filesRoot, 'escape'));
process.chdir(directory);
let appServer: Server;
let sourceServer: Server;
let origin: string;
let secret: string;
let status = 200;
let content = 'first version';
let requests = 0;
let closeDb: () => void;
let files: typeof import('../src/modules/files/files.service');
let remote: typeof import('../src/modules/files/remote-files.service');
let environmentId: string;
let privateDns = false;
let slowStarted: (() => void) | undefined;
let finishSlow: (() => void) | undefined;

before(async () => {
  sourceServer = http.createServer((req, res) => {
    requests++;
    if (req.url === '/redirect-private') {
      res.writeHead(302, { location: 'http://127.0.0.1/private' }); res.end(); return;
    }
    if (req.url === '/oversized') {
      res.writeHead(200, { 'content-length': String(301 * 1024 * 1024) }); res.end(); return;
    }
    if (req.url === '/interrupted') {
      res.writeHead(200, { 'content-length': '1000' }); res.end('incomplete'); return;
    }
    if (req.url === '/slow') {
      finishSlow = () => { res.writeHead(200); res.end(content); };
      slowStarted?.();
      return;
    }
    res.writeHead(status); res.end(content);
  });
  await new Promise<void>((resolve) => { sourceServer.listen(0, '127.0.0.1', resolve); });
  const sourceOrigin = `http://127.0.0.1:${(sourceServer.address() as AddressInfo).port}`;
  const originalRequest = http.request;
  mock.method(dns, 'lookup', async () => [{ address: privateDns ? '127.0.0.1' : '93.184.216.34', family: 4 }]);
  mock.method(http, 'request', (url: URL, options: http.RequestOptions, callback: (response: http.IncomingMessage) => void) => {
    assert.equal(url.hostname, 'example.com');
    assert.equal(options.agent, false);
    assert.deepEqual(options.headers, { 'User-Agent': 'ServerHub/remote-file', 'Accept-Encoding': 'identity' });
    return originalRequest(`${sourceOrigin}${url.pathname}`, { signal: options.signal }, callback);
  });
  const { filesRouter } = await import('../src/modules/files/files.routes');
  const { config } = await import('../src/config/env');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  files = await import('../src/modules/files/files.service');
  remote = await import('../src/modules/files/remote-files.service');
  environmentId = (await import('../src/modules/environments/environments.service')).getPrimaryEnvironmentId();
  secret = config.jwt.secret;
  const app = express();
  app.use(express.json());
  app.use('/api/files', filesRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const code = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    res.status(code).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { appServer = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}/api/files`;
});

after(async () => {
  mock.restoreAll();
  for (const server of [appServer, sourceServer]) {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(directory, { recursive: true, force: true });
});

async function request(route: string, method: string, body?: unknown, expected = 200, auth = true): Promise<void> {
  const response = await fetch(`${origin}${route}`, {
    method, headers: { 'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${jwt.sign({ username: 'admin', is_admin: true }, secret)}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { success: boolean; error?: string };
  assert.equal(response.status, expected, JSON.stringify(envelope));
  assert.equal(envelope.success, expected < 400);
}

test('remote acquisition requires authentication, public URLs, valid destinations and intervals', async () => {
  const input = { path: filesRoot, url: 'http://example.com/file.txt', refreshSeconds: null };
  await request('/remote', 'POST', input, 401, false);
  for (const url of ['file:///etc/passwd', 'http://127.0.0.1/a', 'http://[::1]/a', 'https://user:pass@example.com/a']) {
    await request('/remote', 'POST', { ...input, url }, 400);
  }
  for (const name of ['../file', '.', '..', ' .. ', 'bad/name']) await request('/remote', 'POST', { ...input, name }, 400);
  for (const refreshSeconds of [1, -1, 60.5, '60', 31_536_001]) {
    await request('/remote', 'POST', { ...input, refreshSeconds }, 400);
  }
  await request('/remote', 'POST', { ...input, path: path.join(filesRoot, 'escape') }, 403);
  privateDns = true;
  await request('/remote', 'POST', input, 400);
  privateDns = false;
  await request('/remote', 'POST', { ...input, url: 'http://example.com/redirect-private' }, 400);
  await request('/remote', 'POST', { ...input, url: 'http://example.com/oversized' }, 413);
  assert.deepEqual((await fs.readdir(filesRoot)).filter((name) => name.startsWith('.serverhub-remote-')), []);
});

test('downloads immediately, persists settings, refreshes only when due and preserves the copy after failure', async () => {
  const target = path.join(filesRoot, 'file.txt');
  await request('/remote', 'POST', { path: filesRoot, url: 'http://example.com/file.txt', refreshSeconds: 60 }, 201);
  assert.equal((await files.readFile(environmentId, target)).content, 'first version');
  closeDb();
  const metadata = (await files.listDirectory(environmentId, filesRoot)).find((entry) => entry.name === 'file.txt')?.remote;
  assert.ok(metadata);
  assert.equal(metadata.refreshSeconds, 60);
  const calls = requests;
  await remote.refreshDueRemoteFiles(files.checkRemoteFilePath, Date.parse(metadata.lastDownloadedAt) + 59_999);
  assert.equal(requests, calls);
  content = 'second version';
  await remote.refreshDueRemoteFiles(files.checkRemoteFilePath, Date.parse(metadata.lastDownloadedAt) + 60_000);
  assert.equal((await files.readFile(environmentId, target)).content, content);
  const successful = remote.remoteFilesInDirectory(filesRoot).get(target)!;
  status = 503;
  const errorLog = mock.method(console, 'error', () => {});
  await remote.refreshDueRemoteFiles(files.checkRemoteFilePath, Date.parse(metadata.lastDownloadedAt) + 120_000);
  errorLog.mock.restore();
  status = 200;
  assert.equal((await files.readFile(environmentId, target)).content, 'second version');
  const failed = remote.remoteFilesInDirectory(filesRoot).get(target)!;
  assert.equal(failed.lastDownloadedAt, successful.lastDownloadedAt);
  assert.match(failed.lastError ?? '', /HTTP 503/);
  assert.deepEqual((await fs.readdir(filesRoot)).filter((name) => name.startsWith('.serverhub-remote-')), []);
});

test('remote settings can stop periodic refresh; rename and delete do not leave orphan schedules', async () => {
  const target = path.join(filesRoot, 'file.txt');
  await request('/remote', 'PUT', { path: target, url: 'http://example.com/file.txt', refreshSeconds: null });
  const calls = requests;
  await remote.refreshDueRemoteFiles(files.checkRemoteFilePath, Date.now() + 1_000_000);
  assert.equal(requests, calls);
  await files.renameEntry(environmentId, target, 'renamed.txt');
  const renamed = path.join(filesRoot, 'renamed.txt');
  assert.equal(remote.remoteFilesInDirectory(filesRoot).has(target), false);
  assert.equal(remote.remoteFilesInDirectory(filesRoot).has(renamed), true);
  await files.deleteEntry(environmentId, renamed);
  assert.equal(remote.remoteFilesInDirectory(filesRoot).has(renamed), false);
  await remote.refreshDueRemoteFiles(files.checkRemoteFilePath, Date.now() + 1_000_000);
  assert.equal(requests, calls);
});

test('new acquisitions never overwrite existing files', async () => {
  const target = path.join(filesRoot, 'existing.txt');
  writeFileSync(target, 'keep this');
  await request('/remote', 'POST', { path: filesRoot, url: 'http://example.com/existing.txt' }, 409);
  assert.equal(await fs.readFile(target, 'utf8'), 'keep this');
  assert.equal(remote.remoteFilesInDirectory(filesRoot).has(target), false);
});

test('an interrupted update keeps the previous content and configuration', async () => {
  const target = path.join(filesRoot, 'stable.txt');
  await request('/remote', 'POST', { path: filesRoot, name: 'stable.txt', url: 'http://example.com/file.txt' }, 201);
  const metadata = remote.remoteFilesInDirectory(filesRoot).get(target)!;
  await request('/remote', 'PUT', { path: target, url: 'http://example.com/interrupted', refreshSeconds: 60 }, 502);
  assert.equal(await fs.readFile(target, 'utf8'), content);
  assert.deepEqual(remote.remoteFilesInDirectory(filesRoot).get(target), metadata);
  await files.deleteEntry(environmentId, target);
});

test('deletion waits for an active download and does not recreate the removed file', async () => {
  const folder = path.join(filesRoot, 'pending');
  await fs.mkdir(folder);
  const target = path.join(folder, 'slow.txt');
  const started = new Promise<void>((resolve) => { slowStarted = resolve; });
  const creating = remote.createRemoteFile(target, 'http://example.com/slow', 60, files.checkRemoteFilePath);
  await started;
  const deleting = files.deleteEntry(environmentId, folder);
  finishSlow?.();
  await creating;
  await deleting;
  await remote.refreshDueRemoteFiles(files.checkRemoteFilePath, Date.now() + 1_000_000);
  assert.equal(remote.remoteFilesInDirectory(folder).has(target), false);
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
});

test('URL validation blocks private, mapped and transition addresses', async () => {
  const { isPublicAddress } = await import('../src/modules/files/remote-download');
  for (const address of ['10.0.0.1', '169.254.169.254', '192.168.1.1', '100.64.0.1', '::ffff:127.0.0.1', '2002:7f00:1::']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ['93.184.216.34', '2606:4700:4700::1111']) assert.equal(isPublicAddress(address), true, address);
});
