import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const originalPath = process.env.PATH;
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-index-test-'));
process.chdir(temporaryDirectory);
let storage: typeof import('../src/modules/monitoring/storage.service');
before(async () => {
  storage = await import('../src/modules/monitoring/storage.service');
});

after(async () => {
  await storage.clearIndexCache();
  process.chdir(originalCwd);
  process.env.PATH = originalPath;
  delete process.env.INDEX_TEST_STARTED;
  delete process.env.INDEX_TEST_RELEASE;
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

test('reports and clears the saved and in-memory index, cancelling a pending write', async () => {
  const folder = path.join(temporaryDirectory, 'folder');
  mkdirSync(folder);
  writeFileSync(path.join(folder, 'file'), 'data');
  assert.equal((await storage.getFolderTree(folder)).cached, false);
  assert.equal((await storage.getFolderTree(folder)).cached, true);

  await delay(5200);
  const saved = path.join(temporaryDirectory, 'storage', 'storage-dir-index.tsv');
  assert.ok(existsSync(saved));
  assert.ok(statSync(saved).size > 0);
  assert.equal((await storage.getIndexCacheSize()).size, statSync(saved).size);

  await storage.getFolderTree(folder, true);
  await storage.clearIndexCache();
  assert.equal((await storage.getIndexCacheSize()).size, 0);
  assert.equal(existsSync(saved), false);
  await delay(5200);
  assert.equal(existsSync(saved), false);
  assert.equal((await storage.getFolderTree(folder)).cached, false);
});

test('a scan started before clearing cannot restore the index', async () => {
  await storage.clearIndexCache();
  const bin = path.join(temporaryDirectory, 'bin');
  mkdirSync(bin);
  const started = path.join(temporaryDirectory, 'started');
  const release = path.join(temporaryDirectory, 'release');
  writeFileSync(path.join(bin, 'du'), '#!/bin/sh\n: > "$INDEX_TEST_STARTED"\nwhile [ ! -e "$INDEX_TEST_RELEASE" ]; do sleep 0.02; done\nprintf "10\\t%s\\n" "$4"\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${originalPath}`;
  process.env.INDEX_TEST_STARTED = started;
  process.env.INDEX_TEST_RELEASE = release;
  const folder = path.join(temporaryDirectory, 'folder');
  const scan = storage.getFolderTree(folder);
  try {
    for (let i = 0; i < 200 && !existsSync(started); i++) await delay(10);
    assert.ok(existsSync(started), 'scan did not start');
    await storage.clearIndexCache();
  } finally {
    writeFileSync(release, '');
  }
  await assert.rejects(scan, /index cache was cleared/i);
  assert.equal((await storage.getIndexCacheSize()).size, 0);
  const rebuilt = await storage.getFolderTree(folder);
  assert.equal(rebuilt.cached, false);

  rmSync(started);
  rmSync(release);
  const rescan = storage.getFolderTree(folder, true);
  try {
    for (let i = 0; i < 200 && !existsSync(started); i++) await delay(10);
    assert.ok(existsSync(started), 'rescan did not start');
    await storage.clearIndexCache();
  } finally {
    writeFileSync(release, '');
  }
  await assert.rejects(rescan, /index cache was cleared/i);
  assert.equal((await storage.getIndexCacheSize()).size, 0);
  assert.equal((await storage.getFolderTree(folder)).cached, false);
});

test('cache endpoints require an authenticated administrator', async () => {
  const { monitoringRouter } = await import('../src/modules/monitoring/monitoring.routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const app = express();
  app.use('/monitoring', monitoringRouter);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/monitoring/storage/index-cache`;
  await (await import('../src/modules/users/users.service')).createUser('member', 'password', 'none');
  const token = (is_admin: boolean) => jwt.sign({ username: is_admin ? 'admin' : 'member', is_admin }, config.jwt.secret);
  try {
    for (const method of ['GET', 'DELETE']) {
      assert.equal((await fetch(url, { method })).status, 401);
      assert.equal((await fetch(url, { method, headers: { Authorization: `Bearer ${token(false)}` } })).status, 403);
      const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token(true)}` } });
      assert.equal(response.status, 200);
      const body = await response.json() as { success: boolean; data: { size: number } };
      assert.equal(body.success, true);
      assert.equal(typeof body.data.size, 'number');
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
