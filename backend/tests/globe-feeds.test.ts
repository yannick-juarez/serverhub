import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Feed } from '../src/modules/feeds/feeds.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-globe-feeds-'));
process.chdir(temporaryDirectory);
let server: Server;
let origin: string;
let closeDb: () => void;
let token: string;
let home: string;
let other: string;
let disabled: string;

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  environments.getPrimaryEnvironmentId();
  await createUser('feed-owner', 'password', 'none');
  const user = { username: 'feed-owner', is_admin: false };
  const create = (name: string, apps: string[] | null) => environments.createEnvironment(user, {
    name, apps, description: '', color: '#3b82f6', banner: null,
  }).id;
  home = create('home', null);
  other = create('other', null);
  disabled = create('disabled', []);
  token = jwt.sign(user, config.jwt.secret);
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
async function request<T>(route: string, environment: string, method = 'GET', body?: unknown, auth = true) {
  const response = await fetch(`${origin}${route}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environment, ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, payload: await response.json() as { success: boolean; data: T; error?: string; code?: string } };
}
const input = { name: 'Test feed', m3uUrl: 'https://example.test/live.m3u8', type: 'tv', country: null, category: null };

test('feeds require authorization, respect app settings and isolate CRUD by environment', async () => {
  assert.equal((await request('/feeds', home, 'GET', undefined, false)).status, 401);
  assert.equal((await request('/feeds', disabled)).payload.code, 'APP_DISABLED');
  const created = await request<Feed>('/feeds', home, 'POST', input);
  assert.equal(created.status, 201);
  const id = created.payload.data.id;
  assert.deepEqual((await request<Feed[]>('/feeds', other)).payload.data, []);
  assert.equal((await request(`/feeds/${id}`, other, 'DELETE')).status, 404);
  assert.equal((await request('/feeds', home, 'POST', input)).status, 409);
  assert.equal((await request('/feeds', home, 'POST', { ...input, m3uUrl: 'file:///etc/passwd' })).status, 400);
  assert.equal((await request<Feed>(`/feeds/${id}`, home, 'PUT', { ...input, name: 'Updated' })).payload.data.name, 'Updated');
  assert.equal((await request(`/feeds/${id}`, home, 'DELETE')).status, 200);
  assert.deepEqual((await request<Feed[]>('/feeds', home)).payload.data, []);
});

test('feed migration skips previously imported URLs', async () => {
  const { importFeeds, list } = await import('../src/modules/feeds/feeds.service');
  const { parseFeed } = await import('../src/modules/feeds/feeds.controller');
  const feed = parseFeed(input);
  assert.deepEqual(importFeeds(home, [feed]), { imported: 1, skipped: 0 });
  assert.deepEqual(importFeeds(home, [feed]), { imported: 0, skipped: 1 });
  assert.equal(list(home).length, 1);
  const { getDb } = await import('../src/modules/storage/db');
  getDb().exec("CREATE TRIGGER reject_test_feed BEFORE INSERT ON feeds WHEN NEW.name = 'Failure' BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  try {
    assert.throws(() => importFeeds(other, [feed, { ...feed, name: 'Failure', m3uUrl: 'https://example.test/other.m3u8' }]));
    assert.deepEqual(list(other), []);
  } finally {
    getDb().exec('DROP TRIGGER reject_test_feed');
  }
  assert.throws(() => parseFeed({ ...input, type: 'invalid' }));
});

test('feed relay requires access and rejects non-public or invalid requests', async () => {
  const privateUrl = encodeURIComponent('http://127.0.0.1/private');
  assert.equal((await request(`/feeds/stream?url=${privateUrl}`, home, 'GET', undefined, false)).status, 401);
  assert.equal((await request(`/feeds/stream?url=${privateUrl}`, disabled)).payload.code, 'APP_DISABLED');
  assert.equal((await request(`/feeds/stream?url=${privateUrl}`, home)).status, 400);
  assert.equal((await request(`/feeds/stream?url=${encodeURIComponent('file:///etc/passwd')}`, home)).status, 400);
  const response = await fetch(`${origin}/feeds/stream?url=${encodeURIComponent('https://example.test/stream')}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Environment-Id': home, Range: 'bytes=0-1,4-5' },
  });
  assert.equal(response.status, 400);
});

test('feed relay loads an HLS playlist and its variant', { skip: !process.env.FEEDS_LIVE_SAMPLE }, async () => {
  const load = async (url: string) => {
    const response = await fetch(`${origin}/feeds/stream?${new URLSearchParams({ url })}`, {
      headers: { Authorization: `Bearer ${token}`, 'X-Environment-Id': home },
    });
    assert.equal(response.status, 200);
    return { body: await response.text(), url: response.headers.get('x-feed-source-url') };
  };
  const playlist = await load(process.env.FEEDS_LIVE_SAMPLE!);
  assert.match(playlist.body, /^#EXTM3U/);
  const variant = playlist.body.split(/\r?\n/).find((line) => line && !line.startsWith('#'));
  assert.ok(variant);
  assert.ok(playlist.url);
  const media = await load(new URL(variant, playlist.url).href);
  assert.match(media.body, /^#EXTM3U/);
  assert.match(media.body, /#EXTINF/);
  const segment = media.body.split(/\r?\n/).find((line) => line && !line.startsWith('#'));
  assert.ok(segment);
  assert.ok(media.url);
  const segmentUrl = new URL(segment, media.url).href;
  const response = await fetch(`${origin}/feeds/stream?${new URLSearchParams({ url: segmentUrl })}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Environment-Id': home },
  });
  assert.equal(response.status, 200);
  assert.ok((await response.arrayBuffer()).byteLength > 0);
});

test('globe proxies validate inputs and cache upstream satellite results', async () => {
  assert.equal((await request('/globe/satellites?query=', home)).status, 400);
  assert.equal((await request('/globe/satellites/invalid', home)).status, 400);
  assert.equal((await request('/globe/satellites?query=ISS', disabled)).payload.code, 'APP_DISABLED');
  const { searchSatellites, satelliteTle } = await import('../src/modules/globe/globe.service');
  const originalFetch = globalThis.fetch;
  let requests = 0;
  try {
    globalThis.fetch = async () => {
      requests++;
      return new Response(JSON.stringify([{ NORAD_CAT_ID: 25544, OBJECT_NAME: 'ISS' }]));
    };
    assert.equal((await searchSatellites('ISS test', false)).cache, 'miss');
    assert.equal((await searchSatellites('ISS test', false)).cache, 'hit');
    assert.equal((await searchSatellites('ISS test', true)).cache, 'bypass');
    assert.equal(requests, 2);
    globalThis.fetch = async () => new Response('No GP data found');
    await assert.rejects(satelliteTle('123456', true), /Satellite not found/);
    globalThis.fetch = async () => new Response('bad response');
    await assert.rejects(searchSatellites('invalid test', true), /Invalid response/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
