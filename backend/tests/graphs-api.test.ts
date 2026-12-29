import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

/** REST APIs of Sources, searched from Globe through a graph, down to moving objects. The API is simulated: nothing leaves the machine. */
const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-graphs-api-'));
process.chdir(temporaryDirectory);
let server: Server;
let origin: string;
let closeDb: () => void;
const tokens: Record<string, string> = {};
let home: string;
let other: string;

type Sent = { url: URL; headers: Record<string, string>; at: number };
let sent: Sent[] = [];
let answer: (url: URL) => { status?: number; body?: unknown; headers?: Record<string, string> } = () => ({ body: {} });

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  const { transport } = await import('../src/modules/connections/api');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  transport.open = async (url, _signal, headers) => {
    sent.push({ url: new URL(url), headers, at: Date.now() });
    const { status = 200, body = {}, headers: received = {} } = answer(url);
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { statusCode: status, headers: received, destroy: () => undefined, async *[Symbol.asyncIterator]() { yield text; } } as unknown as Awaited<ReturnType<typeof transport.open>>;
  };
  environments.getPrimaryEnvironmentId();
  for (const name of ['owner', 'stranger']) {
    await createUser(`api-${name}`, 'password', 'none');
    tokens[name] = jwt.sign({ username: `api-${name}`, is_admin: false }, config.jwt.secret);
  }
  const create = (name: string) => environments.createEnvironment({ username: 'api-owner', is_admin: false }, { name, apps: null, description: '', color: '#3b82f6', banner: null }).id;
  home = create('home');
  other = create('other');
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
beforeEach(() => { sent = []; answer = () => ({ body: {} }); });

async function call<T>(route: string, method = 'GET', body?: unknown, expected = 200, environment = home, user = 'owner'): Promise<T & { error?: string }> {
  const response = await fetch(`${origin}${route}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environment, Authorization: `Bearer ${tokens[user]}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as { data: T; error?: string };
  assert.equal(response.status, expected, `${method} ${route}: ${payload.error ?? 'ok'}`);
  return response.ok ? payload.data as T & { error?: string } : payload as unknown as T & { error?: string };
}
type Api = { id: string; name: string; hasSecret: boolean; lastCheck: { success: boolean } | null };
const newApi = (patch: Record<string, unknown> = {}) => call<Api>('/connections/api', 'POST', { name: 'Test API', baseUrl: 'https://api.example.com', ...patch }, 201);
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, config });
const wire = (from: string, fromPin: string, to: string, toPin: string) => ({ id: `${from}-${to}-${toPin}`, from, fromPin, to, toPin });

test('REST APIs: the secret stays on the server, with its server, in its environment', async () => {
  const api = await newApi({ auth: 'header', authName: 'X-API-Key', secret: 's3cret-key', headers: { 'X-Client': 'demo' }, testPath: '/ping' });
  assert.equal(api.hasSecret, true);
  assert.ok(!JSON.stringify(await call('/connections/api')).includes('s3cret-key'));
  const { getDb } = await import('../src/modules/storage/db');
  assert.ok(!JSON.stringify(getDb().prepare('SELECT * FROM environment_api_connections').all()).includes('s3cret-key'));

  await call(`/connections/api/${api.id}/test`, 'POST');
  assert.equal(sent[0].url.href, 'https://api.example.com/ping');
  assert.deepEqual([sent[0].headers['X-API-Key'], sent[0].headers['X-Client']], ['s3cret-key', 'demo']);
  assert.equal((await call<{ apis: Api[] }>('/connections/api')).apis.find((item) => item.id === api.id)?.lastCheck?.success, true);

  // Kept when the field is left empty, but never sent to another server.
  await call(`/connections/api/${api.id}`, 'PATCH', { name: 'Renamed', secret: '' });
  await call(`/connections/api/${api.id}`, 'PATCH', { baseUrl: 'https://evil.example.net' }, 400);
  await call(`/connections/api/${api.id}/test`, 'POST', { baseUrl: 'https://evil.example.net' }, 400);
  await call(`/connections/api/${api.id}/test`, 'POST');
  assert.equal(sent.at(-1)!.headers['X-API-Key'], 's3cret-key');
  answer = () => ({ status: 302, headers: { location: 'https://evil.example.net/' } });
  assert.match((await call(`/connections/api/${api.id}/test`, 'POST', undefined, 502)).error!, /another server/);
  assert.ok(sent.every((request) => request.url.host === 'api.example.com'));

  assert.deepEqual((await call<{ apis: Api[] }>('/connections/api', 'GET', undefined, 200, other)).apis, []);
  await call(`/connections/api/${api.id}`, 'DELETE', undefined, 404, other);
  const response = await fetch(`${origin}/connections/api`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Environment-Id': home, Authorization: `Bearer ${tokens.stranger}` }, body: JSON.stringify({ name: 'x', baseUrl: 'https://api.example.com' }) });
  assert.ok([403, 404].includes(response.status));
});

test('REST APIs: refuses private addresses, secrets over HTTP and paths leading out', async () => {
  for (const body of [
    { baseUrl: 'http://127.0.0.1:4000' }, { baseUrl: 'http://169.254.169.254/latest' }, { baseUrl: 'http://[::1]/' }, { baseUrl: 'file:///etc/passwd' },
    { baseUrl: 'http://api.example.com', auth: 'bearer', secret: 'x' }, { auth: 'bearer' }, { headers: { Authorization: 'Bearer x' } }, { surprise: 1 },
  ]) await call('/connections/api', 'POST', { name: 'Bad', baseUrl: 'https://api.example.com', ...body }, 400);
  const { apiUrl } = await import('../src/modules/connections/api');
  const base = { baseUrl: 'https://api.example.com/v1' };
  assert.equal(apiUrl(base, 'items?x=1').href, 'https://api.example.com/v1/items?x=1');
  for (const escape of ['/../admin', '/%2e%2e/admin', '/a/../../admin']) assert.throws(() => apiUrl(base, escape), /leaves/);
  const { openRemote } = await import('../src/modules/files/remote-download');
  await assert.rejects(openRemote(new URL('http://localhost/'), AbortSignal.timeout(1000)), /public internet address/);
});

test('API request: values are encoded, empty ones drop their segment or parameter', async () => {
  const { fillPath, fillParameters } = await import('../src/modules/graphs/graphs.api');
  assert.equal(fillPath('/v2/{kind}/{query}', { kind: 'mil', query: '' }), '/v2/mil');
  assert.equal(fillPath('/v2/{kind}/{query}', { kind: 'reg', query: 'a/../b?c' }), '/v2/reg/a%2F..%2Fb%3Fc');
  assert.throws(() => fillPath('/v2/{query}', { query: '..' }), /cannot be part/);
  assert.equal(fillParameters('q={query}\nkind={kind}\nlimit=5', { query: 'a&b=c', kind: '' }).toString(), 'q=a%26b%3Dc&limit=5');
});

test('requests of one API wait their turn, and stop when it answers 429', async () => {
  const { callApi, apiTarget } = await import('../src/modules/connections/api');
  const target = apiTarget(home, (await newApi({ minIntervalMs: 60 })).id);
  await Promise.all([callApi(target, '/a'), callApi(target, '/b'), callApi(target, '/c')]);
  assert.deepEqual(sent.map((request) => request.url.pathname), ['/a', '/b', '/c']);
  assert.ok(sent[1].at - sent[0].at >= 55 && sent[2].at - sent[1].at >= 55);
  answer = () => ({ status: 429, headers: { 'retry-after': '120' } });
  assert.equal((await callApi(target, '/d')).status, 429);
  await assert.rejects(callApi(target, '/e'), /slow down/);
  assert.equal(sent.length, 4);
});

const RULES = 'mil: ^$\nhex: ^[0-9a-f]{6}$\nreg: ^[a-z0-9]{1,2}-[a-z0-9]{2,5}$\ntype: ^[a-z][a-z0-9]{3}$\ncallsign: ^[a-z0-9]{2,8}$';
const aircraftGraph = (connectionId: string, request: Record<string, unknown> = {}, out: Record<string, unknown> = {}) => ({
  nodes: [
    node('search', 'input.search', { rules: RULES, placeholder: 'Callsign…', letters: 'upper' }), node('api', 'source.api', { connectionId }),
    node('ask', 'api.request', { path: '/v2/{kind}/{query}', root: 'ac', mode: 'first', emptyStatus: '400, 404', cacheTtl: 0, ...request }),
    node('bind', 'bind.track'), node('out', 'output.tracks', { refresh: 20, trail: 30, ...out }),
  ],
  edges: [wire('api', 'api', 'ask', 'api'), wire('search', 'rows', 'ask', 'rows'), wire('ask', 'rows', 'bind', 'rows'), wire('bind', 'tracks', 'out', 'tracks')],
});
const plane = { hex: '3c6444', flight: 'DLH123  ', r: 'D-AIBD', t: 'A319', desc: 'AIRBUS A-319', lat: 48.1, lon: 11.5, alt_geom: 10_000, alt_baro: 9_800, track: 90, gs: 400, geom_rate: -600, seen_pos: 5 };
type Tracks = { rows: Record<string, unknown>[]; trails: Record<string, number[][]>; warnings: string[]; refreshSeconds: number; symbol: string; search: { placeholder: string } | null };

test('ADS-B by graph: a search in Globe goes through the graph and comes back as moving objects', async () => {
  const api = await newApi();
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Aircraft', document: aircraftGraph(api.id) }, 201);
  const endpoint = `/graphs/${graph.id}/outputs/out/tracks`;
  assert.deepEqual(await call('/graphs/track-sources'), [{ graphId: graph.id, nodeId: 'out', name: 'Aircraft', search: { placeholder: 'Callsign…' }, details: [] }]);
  answer = (url) => url.pathname === '/v2/mil' ? { body: { ac: [{ hex: 'ae1234', t: 'C17', lat: 50, lon: 5, alt_baro: 'ground' }, { hex: 'ae9999', flight: '' }] } }
    : url.pathname === '/v2/callsign/A319' || url.pathname === '/v2/type/A319' ? { body: { ac: url.pathname.includes('type') ? [plane] : [] } }
      : url.pathname === '/v2/reg/D-AIBD' ? { body: { ac: [plane] } } : { status: 404, body: 'not found' };

  const military = await call<Tracks>(endpoint);
  assert.deepEqual(sent.map((request) => request.url.pathname), ['/v2/mil']);
  assert.deepEqual(military.rows.map((row) => [row.label, row.latitude, row.altitudeM, row.onGround]), [['ae1234', 50, 0, true]], 'objects without a position are left out');
  const all = await call<{ id: string }>('/graphs', 'POST', { name: 'All aircraft', document: aircraftGraph(api.id, {}, { unlocated: true }) }, 201);
  assert.deepEqual((await call<Tracks>(`/graphs/${all.id}/outputs/out/tracks`)).rows.map((row) => [row.label, row.latitude]), [['ae1234', 50], ['ae9999', null]]);
  await call(`/graphs/${all.id}`, 'DELETE');
  assert.deepEqual([military.refreshSeconds, military.symbol, military.search?.placeholder], [20, 'plane', 'Callsign…']);

  sent = [];
  const found = (await call<Tracks>(`${endpoint}?query=d-aibd`)).rows[0];
  assert.deepEqual(sent.map((request) => request.url.pathname), ['/v2/reg/D-AIBD']);
  assert.deepEqual([found.key, found.label, found.reference, found.category, found.altitudeM, found.heading, Math.round(found.speedMps as number), (found.verticalMps as number).toFixed(2)],
    ['3c6444', 'DLH123', 'D-AIBD', 'A319', 3048, 90, 206, '-3.05']);
  const age = Date.now() - Date.parse(found.time as string);
  assert.ok(age >= 5000 && age < 8000);

  sent = [];
  assert.equal((await call<Tracks>(`${endpoint}?query=a319`)).rows.length, 1);
  assert.deepEqual(sent.map((request) => request.url.pathname), ['/v2/type/A319'], 'stops at the first kind that finds something');
  sent = [];
  assert.equal((await call<Tracks>(`${endpoint}?query=zzzz`)).rows.length, 0);
  assert.deepEqual(sent.map((request) => request.url.pathname), ['/v2/type/ZZZZ', '/v2/callsign/ZZZZ']);
  sent = [];
  const nonsense = await call<Tracks>(`${endpoint}?query=${encodeURIComponent('../../admin?')}`);
  assert.deepEqual([nonsense.rows.length, sent.length], [0, 0]);
  assert.match(nonsense.warnings[0], /does not look like/);
  await call(endpoint, 'GET', undefined, 404, other);
  await call(`${endpoint}?query=${'x'.repeat(201)}`, 'GET', undefined, 400);
});

test('a failing API keeps its last answer, and says so', async () => {
  const api = await newApi();
  const { runGraph } = await import('../src/modules/graphs/graphs.engine');
  const { parseDocument } = await import('../src/modules/graphs/graphs.store');
  const document = parseDocument(aircraftGraph(api.id));
  const run = async () => (await runGraph(document, { environmentId: home, apps: null, search: 'DLH123' })).nodes;
  answer = () => ({ status: 503 });
  assert.match((await run()).ask.error!, /HTTP 503/);
  answer = () => ({ body: { ac: [plane] } });
  assert.equal((await run()).out.status, 'ok');
  answer = () => ({ body: '<html>' });
  const stale = await run();
  assert.equal(stale.out.status, 'ok');
  assert.match(stale.ask.warnings![0], /did not answer JSON.*previous answer/);
});

test('trails: moves are remembered, repeats are not, old points and long gaps are dropped', async () => {
  const { recordTrails } = await import('../src/modules/graphs/graphs.tracks');
  const start = Date.parse('2026-01-01T00:00:00Z');
  const at = (minutes: number, latitude: number, key = 'a') => recordTrails('trails', [{ key, latitude, longitude: 1, altitudeM: 0, time: new Date(start + minutes * 60_000).toISOString() }], 30, start + minutes * 60_000);
  at(0, 1); at(1, 2); at(2, 2);
  assert.equal(at(3, 3).get('a')!.length, 3);
  at(9, 4); at(18, 5); at(27, 6);
  assert.deepEqual(at(35, 7).get('a')!.map((point) => point[1]), [4, 5, 6, 7]);
  assert.deepEqual(at(50, 8).get('a')!.map((point) => point[1]), [8], 'a new trail after a long silence');
  assert.equal(at(90, 1, 'b').has('a'), false);
});

test('a Locations output is searchable the same way', async () => {
  const api = await newApi();
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Places', document: {
    nodes: [node('search', 'input.search'), node('api', 'source.api', { connectionId: api.id }),
      node('ask', 'api.request', { path: '/places', parameters: 'q={query}', cacheTtl: 0 }), node('bind', 'bind.location'), node('out', 'output.locations')],
    edges: [wire('api', 'api', 'ask', 'api'), wire('search', 'rows', 'ask', 'rows'), wire('ask', 'rows', 'bind', 'rows'), wire('bind', 'locations', 'out', 'locations')],
  } }, 201);
  answer = (url) => ({ body: url.searchParams.get('q') === 'Lyon' ? [{ name: 'Lyon', latitude: 45.76, longitude: 4.84 }] : [] });
  const page = (query: string) => call<{ rows: { label: string }[]; total: number }>(`/graphs/${graph.id}/outputs/out/locations?query=${query}`);
  assert.deepEqual((await page('Lyon')).rows.map((row) => row.label), ['Lyon']);
  assert.equal((await page('Nowhere')).total, 0);
  assert.deepEqual((await call<{ graphId: string; search: unknown }[]>('/graphs/location-sources')).map((source) => source.search), [{ placeholder: 'Search this graph' }]);
});

test('On details: the photo of an aircraft is asked when it is opened, for it alone, without asking for the aircraft again', async () => {
  const aircraft = ['aaa111', 'bbb222', 'ccc333'].map((hex, index) => ({ hex, flight: `AF${index}`, t: index ? 'A320' : 'C17', lat: 48 + index, lon: 2, track: 90, gs: 400, alt_baro: 30000 }));
  answer = (url) => {
    if (url.hostname === 'positions.example.com') return { body: { ac: aircraft } };
    const hex = url.pathname.split('/').pop();
    if (hex === 'ccc333') return { status: 404, body: { error: 'unknown' } };
    return { body: { hex, registered_owner: 'Air Test', empty: '', images: { full: `https://photos.example.com/${hex}.jpg`, link: 'https://photos.example.com/page', photographer: 'Jo' } } };
  };
  const positions = await newApi({ name: 'Positions', baseUrl: 'https://positions.example.com' });
  const photos = await newApi({ name: 'Photos', baseUrl: 'https://photos-api.example.com' });
  const document = {
    nodes: [
      node('api', 'source.api', { connectionId: positions.id }), node('request', 'api.request', { path: '/all', root: 'ac', cacheTtl: 0 }), node('bind', 'bind.track'), node('out', 'output.tracks'),
      node('opened', 'input.details'), node('photos', 'source.api', { connectionId: photos.id }), node('record', 'api.request', { path: '/aircraft/{key}', flatten: true, cacheTtl: 3600 }),
      { ...node('details', 'output.details', { facts: ['registered_owner', 'empty'], empty: 'No photo.' }), label: 'Photo' },
    ],
    edges: [
      wire('api', 'api', 'request', 'api'), wire('request', 'rows', 'bind', 'rows'), wire('bind', 'tracks', 'out', 'tracks'), wire('bind', 'tracks', 'opened', 'rows'),
      wire('photos', 'api', 'record', 'api'), wire('opened', 'object', 'record', 'rows'), wire('record', 'rows', 'details', 'rows'),
    ],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Photos', document }, 201);
  const source = (await call<{ graphId: string; details: string[] }[]>('/graphs/track-sources')).find((item) => item.graphId === graph.id);
  assert.deepEqual(source?.details, ['details']);
  const hosts = () => sent.map(({ url }) => `${url.hostname.split('.')[0]}${url.pathname}`);

  await call(`/graphs/${graph.id}/outputs/out/tracks`);
  assert.deepEqual(hosts(), ['positions/all'], 'showing every aircraft asks for no photo');
  type Answer = { sections: { name: string; items: Record<string, unknown>[]; error?: string; empty: string }[] };
  const open = (key: string, expected = 200) => call<Answer>(`/graphs/${graph.id}/outputs/out/details?key=${key}`, 'GET', undefined, expected);
  const first = await open('bbb222');
  assert.deepEqual(first.sections, [{
    id: 'details', name: 'Photo', empty: 'No photo.',
    // The photo keeps its own address: providers forbid copies.
    items: [{ image: 'https://photos.example.com/bbb222.jpg', title: '', description: '', url: 'https://photos.example.com/page', credit: 'Jo', facts: [{ label: 'Registered owner', value: 'Air Test' }], path: [], to: null }],
  }]);
  await open('bbb222');
  assert.deepEqual(hosts(), ['positions/all', 'photos-api/aircraft/bbb222'], 'one request, only for this aircraft, then remembered');
  assert.deepEqual((await open('ccc333')).sections[0].items, []);
  await open('zzz999', 404);
  await open('', 400);
  await call(`/graphs/${graph.id}/outputs/out/details?key=bbb222`, 'GET', undefined, 404, other);

  // A filter before On details: only these aircraft have a photo. The provider failing says so without hiding the rest.
  sent = [];
  await call(`/graphs/${graph.id}`, 'PUT', { document: {
    nodes: [...document.nodes, node('filter', 'transform.filter', { column: 'category', operator: 'equals', value: 'C17' })],
    edges: [...document.edges.filter((edge) => edge.to !== 'opened'), wire('bind', 'tracks', 'filter', 'rows'), wire('filter', 'rows', 'opened', 'rows')],
  } });
  await call(`/graphs/${graph.id}/outputs/out/tracks`);
  assert.deepEqual((await open('bbb222')).sections[0].items, []);
  const previous = answer;
  answer = (url) => url.hostname === 'positions.example.com' ? previous(url) : { status: 500 };
  assert.match((await open('aaa111')).sections[0].error ?? '', /HTTP 500/);
  assert.equal(hosts().filter((item) => item.startsWith('photos')).length, 1);
});

test('On details works for objects in orbit too', async () => {
  answer = (url) => url.pathname === '/gp' ? { body: [{ OBJECT_NAME: 'ISS (ZARYA)', NORAD_CAT_ID: 25544, EPOCH: '2026-01-01T00:00:00', MEAN_MOTION: 15.5, ECCENTRICITY: 0.0005, INCLINATION: 51.6, RA_OF_ASC_NODE: 10, ARG_OF_PERICENTER: 20, MEAN_ANOMALY: 30, BSTAR: 0.0001 }] }
    : { body: { title: `Satellite ${url.searchParams.get('id')}`, extract: 'A station.' } };
  const api = await newApi();
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Sats', document: {
    nodes: [node('api', 'source.api', { connectionId: api.id }), node('gp', 'api.request', { path: '/gp' }), node('bind', 'bind.orbit'), node('out', 'output.orbits'),
      node('opened', 'input.details'), node('info', 'api.request', { path: '/info', parameters: 'id={noradId}' }), node('details', 'output.details')],
    edges: [wire('api', 'api', 'gp', 'api'), wire('gp', 'rows', 'bind', 'rows'), wire('bind', 'orbits', 'out', 'orbits'), wire('bind', 'orbits', 'opened', 'rows'),
      wire('api', 'api', 'info', 'api'), wire('opened', 'object', 'info', 'rows'), wire('info', 'rows', 'details', 'rows')],
  } }, 201);
  const page = await call<{ rows: { key: string; noradId: string }[] }>(`/graphs/${graph.id}/outputs/out/orbits`);
  const { sections } = await call<{ sections: { items: { title: string; description: string }[] }[] }>(`/graphs/${graph.id}/outputs/out/details?key=${page.rows[0].key || page.rows[0].noradId}`);
  assert.deepEqual([sections[0].items[0].title, sections[0].items[0].description], ['Satellite 25544', 'A station.']);
});

test('On details draws the path flown since the departure, whatever happens to the other sections', async () => {
  answer = (url) => url.pathname === '/all' ? { body: { ac: ['abc123', 'def456'].map((hex) => ({ hex, lat: 48, lon: 2, gs: 400, track: 90, alt_baro: 30000 })) } }
    : url.pathname === '/photo' ? { status: 500 } : url.searchParams.get('icao24') === 'def456' ? { status: 404 }
      // OpenSky: [time, latitude, longitude, altitude (m), heading, on the ground].
      : { body: { icao24: 'abc123', path: [[1767225600, 48, 2, 0, 90, true], [1767226200, 48, 3, 9000, 90, false], [1767229200, 48, 7, null, 90, false]] } };
  const api = await newApi();
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Paths', document: {
    nodes: [node('api', 'source.api', { connectionId: api.id }), node('all', 'api.request', { path: '/all', root: 'ac' }), node('bind', 'bind.track'), node('out', 'output.tracks'), node('opened', 'input.details'),
      node('photo', 'api.request', { path: '/photo' }), node('details', 'output.details'),
      node('flight', 'api.request', { path: '/tracks', parameters: 'icao24={key}\ntime=0', root: 'path', names: 'time, latitude, longitude, altitude, heading, on_ground' }), node('path', 'bind.trajectory'), node('drawn', 'output.details', { empty: 'Unknown.' })],
    edges: [wire('api', 'api', 'all', 'api'), wire('all', 'rows', 'bind', 'rows'), wire('bind', 'tracks', 'out', 'tracks'), wire('bind', 'tracks', 'opened', 'rows'),
      wire('api', 'api', 'photo', 'api'), wire('opened', 'object', 'photo', 'rows'), wire('photo', 'rows', 'details', 'rows'),
      wire('api', 'api', 'flight', 'api'), wire('opened', 'object', 'flight', 'rows'), wire('flight', 'rows', 'path', 'rows'), wire('path', 'trajectories', 'drawn', 'rows')],
  } }, 201);
  type Item = { path: number[][]; facts: { label: string; value: string }[] };
  const open = async (key: string, section: string) => (await call<{ sections: { items: Item[]; error?: string }[] }>(`/graphs/${graph.id}/outputs/out/details?key=${key}&section=${section}`)).sections;
  const [drawn, ...rest] = await open('abc123', 'drawn');
  assert.equal(rest.length, 0);
  assert.equal(drawn.error, undefined);
  // A waypoint without altitude stays at the last one known.
  assert.deepEqual(drawn.items[0].path, [[1767225600000, 48, 2, 0], [1767226200000, 48, 3, 9000], [1767229200000, 48, 7, 9000]]);
  assert.deepEqual(drawn.items[0].facts.map((fact) => fact.value), ['2026-01-01 00:00 UTC', '1 h 00', '372 km', '9,000 m']);
  assert.equal(sent.some(({ url }) => url.pathname === '/photo'), false);
  assert.match((await open('abc123', 'details'))[0].error ?? '', /HTTP 500/);
  assert.deepEqual((await open('def456', 'drawn'))[0], { id: 'drawn', name: '', items: [], empty: 'Unknown.' });
});

test('On details gives the destination of the opened object', async () => {
  const airport = (name: string, latitude: unknown, longitude: unknown) => ({ name, latitude, longitude });
  answer = (url) => url.pathname === '/all' ? { body: { ac: ['AAA1', 'BBB2', 'CCC3'].map((flight) => ({ hex: flight, flight, lat: 48, lon: 2 })) } }
    : url.pathname === '/routes/AAA1' ? { body: { origin: airport('Paris', 49, 2.5), destination: airport('Oslo', 60.2, 11.1) } }
      : url.pathname === '/routes/BBB2' ? { body: { origin: airport('Paris', 49, 2.5), destination: airport('Oslo', null, 11.1) } } : { status: 404 };
  const api = await newApi();
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Routes', document: {
    nodes: [node('api', 'source.api', { connectionId: api.id }), node('all', 'api.request', { path: '/all', root: 'ac' }), node('bind', 'bind.track'), node('out', 'output.tracks'), node('opened', 'input.details'),
      node('route', 'api.request', { path: '/routes/{label}', flatten: true, emptyStatus: '404' }), node('details', 'output.details', { facts: ['origin.name', 'destination.name'], empty: 'Unknown route.' })],
    edges: [wire('api', 'api', 'all', 'api'), wire('all', 'rows', 'bind', 'rows'), wire('bind', 'tracks', 'out', 'tracks'), wire('bind', 'tracks', 'opened', 'rows'),
      wire('api', 'api', 'route', 'api'), wire('opened', 'object', 'route', 'rows'), wire('route', 'rows', 'details', 'rows')],
  } }, 201);
  const open = async (key: string) => (await call<{ sections: { items: { to: unknown; facts: unknown }[]; empty: string; error?: string }[] }>(`/graphs/${graph.id}/outputs/out/details?key=${key}`)).sections[0];
  const { items: [known] } = await open('AAA1');
  assert.deepEqual(known.to, [60.2, 11.1]);
  assert.deepEqual(known.facts, [{ label: 'Origin name', value: 'Paris' }, { label: 'Destination name', value: 'Oslo' }]);
  assert.equal((await open('BBB2')).items[0].to, null);
  const unknown = await open('CCC3');
  assert.deepEqual([unknown.items, unknown.empty, unknown.error], [[], 'Unknown route.', undefined]);
});

test('AIS by graph: ships joined to their records, codes named, silent ones left out, compressed answers read', async () => {
  const api = await newApi();
  const now = Date.now();
  const ship = (mmsi: number, properties: Record<string, unknown>) => ({ mmsi, type: 'Feature', geometry: { type: 'Point', coordinates: [24.9, 60.1] },
    properties: { mmsi, sog: 10, cog: 200, heading: 198, navStat: 0, timestampExternal: now - 60_000, ...properties } });
  const { gzipSync } = await import('node:zlib');
  const { transport } = await import('../src/modules/connections/api');
  const original = transport.open;
  transport.open = async (url, _signal, headers) => {
    assert.equal(headers['Accept-Encoding'], 'gzip');
    const body = url.pathname.endsWith('/vessels') ? [{ mmsi: 1, name: 'AURORA', shipType: 70, destination: 'FIHEL' }, { mmsi: 2, name: 'BOREA', shipType: 60 }]
      : { type: 'FeatureCollection', features: [ship(1, {}), ship(2, { sog: 0.1, navStat: 5, heading: 45 }), ship(3, { sog: 102.3, cog: 360, heading: 511, navStat: 15 }), ship(4, { timestampExternal: now - 7_200_000 })] };
    return { statusCode: 200, headers: { 'content-encoding': 'gzip' }, destroy: () => undefined, async *[Symbol.asyncIterator]() { yield gzipSync(JSON.stringify(body)); } } as unknown as Awaited<ReturnType<typeof original>>;
  };
  try {
    const column = (name: string) => ({ mode: 'column', column: name });
    const document = {
      nodes: [
        node('api', 'source.api', { connectionId: api.id }), node('positions', 'api.request', { path: '/locations', root: 'features', flatten: true }), node('vessels', 'api.request', { path: '/vessels', flatten: true }),
        node('join', 'transform.join', { leftKey: 'mmsi', rightKey: 'mmsi', columns: ['name', 'shipType', 'destination'] }),
        node('bind', 'bind.track', { codes: 'ais', bindings: {
          label: { mode: 'columns', columns: ['name', 'mmsi'] }, heading: { mode: 'columns', columns: ['properties.cog', 'properties.heading'] },
          speed: column('properties.sog'), status: column('properties.navStat'), time: column('properties.timestampExternal'),
        } }),
        node('out', 'output.tracks', { symbol: 'ship', maxAge: 30 }),
      ],
      edges: [wire('api', 'api', 'positions', 'api'), wire('api', 'api', 'vessels', 'api'), wire('positions', 'rows', 'join', 'left'), wire('vessels', 'rows', 'join', 'right'),
        wire('join', 'rows', 'bind', 'rows'), wire('bind', 'tracks', 'out', 'tracks')],
    };
    const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Ships', document }, 201);
    const page = await call<Tracks>(`/graphs/${graph.id}/outputs/out/tracks`);
    assert.equal(page.symbol, 'ship');
    assert.deepEqual(page.rows.map((row) => [row.key, row.label, row.latitude, row.longitude, row.category, row.status, row.heading, row.speedMps === null ? null : Math.round(row.speedMps as number), row.color, row.description]), [
      ['1', 'AURORA', 60.1, 24.9, 'Cargo', 'Under way using engine', 200, 5, '#4ade80', 'FIHEL'],
      ['2', 'BOREA', 60.1, 24.9, 'Passenger', 'Moored', 45, 0, '#60a5fa', ''],
      ['3', '3', 60.1, 24.9, '', '', null, null, '#d1d5db', ''],
    ]);
  } finally { transport.open = original; }
});

test('credits given as HTML are shown as text', async () => {
  const api = await newApi();
  answer = (url) => url.pathname === '/photo' ? { body: [{ picture: 'https://photos.example.com/1.jpg', by: '<a href="//x.example">Ann &amp; Bo</a>', licence: 'CC BY 4.0' }] } : { body: [{ mmsi: 7, lat: 60, lon: 25 }] };
  const document = {
    nodes: [node('api', 'source.api', { connectionId: api.id }), node('ask', 'api.request', { path: '/ships' }), node('bind', 'bind.track'), node('out', 'output.tracks'), node('opened', 'input.details'),
      node('photo', 'api.request', { path: '/photo' }), node('details', 'output.details', { bindings: { image: { mode: 'column', column: 'picture' }, credit: { mode: 'template', template: '{by} · {licence}' } } })],
    edges: [wire('api', 'api', 'ask', 'api'), wire('ask', 'rows', 'bind', 'rows'), wire('bind', 'tracks', 'out', 'tracks'), wire('bind', 'tracks', 'opened', 'rows'), wire('api', 'api', 'photo', 'api'),
      wire('opened', 'object', 'photo', 'rows'), wire('photo', 'rows', 'details', 'rows')],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Credits', document }, 201);
  const { sections } = await call<{ sections: { items: { credit: string }[] }[] }>(`/graphs/${graph.id}/outputs/out/details?key=7`);
  assert.equal(sections[0].items[0].credit, 'Ann & Bo · CC BY 4.0');
});
