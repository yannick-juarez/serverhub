import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-graphs-test-')));
/** What an environment with server access sees as Assets. */
const filesRoot = path.join(temporaryDirectory, 'storage', 'assets');
mkdirSync(path.join(filesRoot, 'avatars', 'old'), { recursive: true });
writeFileSync(path.join(filesRoot, 'avatars', 'antoine.png'), 'png');
writeFileSync(path.join(filesRoot, 'avatars', 'old', 'antoine-2.jpg'), 'jpg');
writeFileSync(path.join(filesRoot, 'avatars', 'marie.png'), 'png');
writeFileSync(path.join(filesRoot, 'avatars', 'notes.txt'), 'txt');
writeFileSync(path.join(filesRoot, 'avatars', '.hidden.png'), 'png');
process.chdir(temporaryDirectory);

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
let environmentId: string;
let calendarId: string;
let csvId: string;
const errors: unknown[] = [];

const CSV = [
  'id;first_name;last_name;email;phone;avatar;meeting',
  '1;Antoine;Durand;antoine@example.test;+33 6 12 34 56 78, +33 1 23 45 67 89;avatars/antoine.png;2026-12-20T10:00:00Z',
  '2;Marie;Curie;not-an-email;0612345678;marie.png;2026-12-21',
  '3;Antoine;Martin;antoine.m@example.test;;antoine-2;',
].join('\n');

before(async () => {
  const { graphsRouter } = await import('../src/modules/graphs/graphs.routes');
  const { connectionsRouter } = await import('../src/modules/connections/connections.routes');
  const { config } = await import('../src/config/env');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const calendar = await import('../src/modules/calendar/calendar.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  await createUser('Alice', 'password', 'none');
  environmentId = environments.createEnvironment({ username: 'Alice', is_admin: true }, {
    name: 'Env Alice', description: '', color: '#3b82f6', banner: null, apps: null,
  }).id;
  csvId = interfaces.upload(environmentId, '/', [{
    originalname: 'people.csv', size: CSV.length, buffer: Buffer.from(CSV),
  } as Express.Multer.File])[0].id;
  calendarId = (await calendar.createCalendar({ name: 'Meetings', color: '#fff', description: null }, environmentId)).calendar_id;

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/graphs', requireAuth, requireEnvironment, graphsRouter);
  app.use('/api/connections', connectionsRouter);
  const { graphPhotosRouter } = await import('../src/modules/graphs/graphs.photos');
  app.use('/api/graph-photos', graphPhotosRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 500) errors.push(error);
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
  assert.deepEqual(errors, []);
});

async function call<T>(route: string, method = 'GET', body?: unknown, expected = 200, admin = false): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json', 'X-Environment-Id': environmentId,
      Authorization: `Bearer ${jwt.sign({ username: admin ? 'admin' : 'alice', is_admin: admin }, secret)}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as { data: T; error?: string };
  assert.equal(response.status, expected, payload.error);
  return payload.data;
}

type RunResult = { nodes: Record<string, { status: string; error?: string; warnings?: string[]; output?: { type: string; columns: string[]; rows: Record<string, unknown>[]; total: number } }> };
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, config });
/** The real file behind a path the API gives. */
const onDisk = (virtual: string, ...rest: string[]) => path.join(filesRoot, virtual.replace(/^\/assets/, ''), ...rest);
const wire = (from: string, fromPin: string, to: string, toPin: string) => ({ id: `${from}-${to}-${toPin}`, from, fromPin, to, toPin });

test('local folders of the server are registered by platform administrators only', async () => {
  const avatars = path.join(filesRoot, 'avatars');
  await call('/connections/local', 'POST', { name: 'Avatars', path: avatars }, 403);
  await call('/connections/local/test', 'POST', { path: avatars }, 403);
  const created = await call<{ id: string; path: string }>('/connections/local', 'POST', { name: 'Avatars', path: avatars }, 201, true);
  assert.equal(created.path, path.join(filesRoot, 'avatars'));
  assert.deepEqual(await call('/connections/local/test', 'POST', { path: avatars }, 200, true), { path: created.path, entries: 5 });
  await call('/connections/local', 'POST', { name: 'Relative', path: '..' }, 400, true);
  await call('/connections/local', 'POST', { name: 'Missing', path: path.join(avatars, 'nope') }, 400, true);
  const listed = await call<{ id: string }[]>('/connections/local');
  assert.deepEqual(listed.map((item) => item.id), [created.id]);
});

test('catalog lists node kinds and output schemas', async () => {
  const catalog = await call<{ nodes: { kind: string }[]; schemas: Record<string, unknown> }>('/graphs/catalog');
  assert.ok(catalog.nodes.some((item) => item.kind === 'query.sql'));
  assert.ok(catalog.nodes.some((item) => item.kind === 'source.http'));
  assert.ok(catalog.nodes.some((item) => item.kind === 'source.remote-file'));
  assert.ok(catalog.nodes.some((item) => item.kind === 'transform.parse-json'));
  assert.deepEqual(Object.keys(catalog.schemas).sort(), ['contact', 'detail', 'event', 'file', 'layer', 'location', 'mail', 'orbit', 'order', 'task', 'track', 'trajectory']);
});

test('Sort & limit keeps the newest rows when no column is chosen', async () => {
  const run = async (config: Record<string, unknown>) => (await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('sort', 'transform.sort', config)],
    edges: [wire('csv', 'rows', 'sort', 'rows')],
  } })).nodes.sort.output!.rows.map((row) => row.id);
  assert.deepEqual(await run({ limit: 2 }), ['3', '2'], 'no date column: the id, descending');
  assert.deepEqual(await run({ column: 'first_name', direction: 'asc', limit: 2 }), ['1', '3']);
  assert.deepEqual(await run({ column: 'id', direction: 'desc' }), ['3', '2', '1']);
});

test('Build date combines year, month, day and time columns into one', async () => {
  const run = async (csv: string, config: Record<string, unknown> = {}) => (await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('list', 'source.csv', { fileId: await upload(csv) }), node('date', 'transform.date', config)],
    edges: [wire('list', 'rows', 'date', 'rows')],
  } })).nodes.date;
  const upload = async (csv: string) => (await import('../src/modules/interfaces/interfaces.service')).upload(environmentId, '/', [{
    originalname: 'dates.csv', size: csv.length, buffer: Buffer.from(csv),
  } as Express.Multer.File])[0].id;
  const dates = (result: RunResult['nodes'][string], column = 'date') => result.output?.rows.map((row) => row[column]);

  const plain = await run('id,Year,Month,Day\n1,2026,3,9\n2,2024,02,29\n3,2026,2,31\n4,26,Sept.,1\n5,2026,,1');
  assert.deepEqual(dates(plain), ['2026-03-09', '2024-02-29', null, '2026-09-01', null]);
  assert.deepEqual(plain.output?.columns, ['id', 'Year', 'Month', 'Day', 'date']);
  assert.match(plain.warnings?.join() ?? '', /2 rows have no valid date/);

  const timed = 'année,mois,jour,heure,minute\n2026,août,5,14,7\n2026,juin,5,,\n2026,juil,5,2:30 PM,\n2026,1,5,25,0';
  assert.deepEqual(dates(await run(timed, { timezone: 'utc' })), ['2026-08-05T14:07:00.000Z', '2026-06-05', '2026-07-05T14:30:00.000Z', null]);
  assert.deepEqual(dates(await run(timed))?.[0], new Date(2026, 7, 5, 14, 7).toISOString());
  assert.deepEqual(dates(await run(timed, { time: false }))?.[0], '2026-08-05');

  const chosen = await run('id,a,b,c\n1,2026,12,22', { year: 'a', month: 'b', day: 'c', target: 'when', removeParts: true });
  assert.deepEqual(chosen.output?.rows, [{ id: '1', when: '2026-12-22' }]);
  assert.deepEqual(chosen.output?.columns, ['id', 'when']);
  assert.match((await run('id,a\n1,2026')).error ?? '', /No year column/);
  assert.match((await run('id,year,month\n1,2026,1', { day: 'nope' })).error ?? '', /"nope" is not in the rows/);
  assert.deepEqual(dates(await run('year,month\n2026,4')), ['2026-04-01']);
});

test('Unique key gives every row its own key, recognised by both sides of Locations by time', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const run = async (csv: string, config: Record<string, unknown> = {}) => (await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('list', 'source.csv', { fileId: interfaces.upload(environmentId, '/', [{ originalname: 'keys.csv', size: csv.length, buffer: Buffer.from(csv) } as Express.Multer.File])[0].id }),
      node('key', 'transform.key', config), node('place', 'bind.location'), node('event', 'bind.event'),
      node('time', 'locations.timeline', { eventKey: 'key', locationKey: 'key' })],
    edges: [wire('list', 'rows', 'key', 'rows'), wire('key', 'rows', 'place', 'rows'), wire('key', 'rows', 'event', 'rows'),
      wire('place', 'locations', 'time', 'locations'), wire('event', 'events', 'time', 'events')],
  } })).nodes;
  const keys = (result: RunResult['nodes'], column = 'id') => result.key.output!.rows.map((row) => row[column]);

  const head = 'name,lat,lng,date';
  const [a, b] = ['Paris,48.8,2.3,2026-01-01', 'Paris,43.6,1.4,2026-01-01'];
  const generated = await run([head, a, b, a].join('\n'));
  const [first, second, third] = keys(generated);
  assert.notEqual(first, second);
  assert.equal(third, `${first}-2`, 'identical rows still get their own key');
  assert.match(generated.key.warnings?.join() ?? '', /1 row is identical/);
  assert.deepEqual(generated.key.output?.columns, ['id', 'name', 'lat', 'lng', 'date']);
  assert.deepEqual(generated.time.output?.rows.map((row) => row.latitude), [48.8, 43.6, 48.8], 'each event finds its own place');
  assert.deepEqual(keys(await run([head, b, a].join('\n'))), [second, first], 'the key does not depend on the order');

  assert.deepEqual(keys(await run([head, a, b].join('\n'), { mode: 'number', target: 'n' }), 'n'), ['1', '2']);
  const chosen = await run('ref,name\nA,x\nA,y\nA-2,z\n,w', { mode: 'column', column: 'ref' });
  assert.deepEqual(keys(chosen).slice(0, 3), ['A', 'A-3', 'A-2'], 'a suffix never takes an existing key');
  assert.match(String(keys(chosen)[3]), /^[0-9a-f]{16}$/);
  assert.match(chosen.key.warnings?.join() ?? '', /1 row has no "ref".*1 row repeats/);
  assert.match((await run('ID,name\n1,x')).key.error ?? '', /already have a "ID" column/);
  assert.match((await run('ref\n1', { mode: 'column' })).key.error ?? '', /Choose the key column/);
});

test('generic HTTP source caches and Parse JSON expands a provider response', async () => {
  const originalFetch = globalThis.fetch;
  let upstreamRequests = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('example.test/satellites')) {
      upstreamRequests++;
      return new Response(JSON.stringify([{
        NORAD_CAT_ID: 25544,
        OBJECT_NAME: 'ISS (ZARYA)',
        OBJECT_ID: '1998-067A',
        EPOCH: '2026-12-19',
        INCLINATION: 51.6,
        MEAN_MOTION: 15.49,
        TLE_LINE1: '1 25544U 98067A   26046.18242609  .00011408  00000+0  21745-3 0  9995',
        TLE_LINE2: '2 25544  51.6317 183.6135 0011047 100.3471 259.8763 15.48615434552846',
      }]));
    }
    return originalFetch(input, init);
  };
  try {
    const document = {
      nodes: [
        node('request', 'source.http', {
          url: 'https://example.test/satellites?name=ISS',
          method: 'GET', headers: '{"Accept":"application/json"}',
          timeout: 12000, cacheTtl: 3600, lazy: true,
        }),
        node('json', 'transform.parse-json', { column: 'body', path: '' }),
        node('out', 'output.table'),
      ],
      edges: [wire('request', 'rows', 'json', 'rows'), wire('json', 'rows', 'out', 'rows')],
    };
    const first = await call<RunResult>('/graphs/run', 'POST', { document });
    assert.equal(first.nodes.request.status, 'ok');
    assert.equal(first.nodes.request.output?.rows[0].cacheStatus, 'miss');
    assert.equal(first.nodes.request.warnings, undefined);
    assert.equal(first.nodes.json.output?.rows[0].NORAD_CAT_ID, 25544);
    assert.equal(upstreamRequests, 1);

    const second = await call<RunResult>('/graphs/run', 'POST', { document });
    assert.equal(second.nodes.request.output?.rows[0].cacheStatus, 'hit');
    assert.equal(second.nodes.request.warnings, undefined);
    assert.equal(upstreamRequests, 1);

    await call('/graphs/cache/clear', 'POST', { kind: 'source.http', config: document.nodes[0].config });
    const afterClear = await call<RunResult>('/graphs/run', 'POST', { document });
    assert.equal(afterClear.nodes.request.output?.rows[0].cacheStatus, 'miss');
    assert.equal(upstreamRequests, 2);

    // An interval of 0 downloads on every run, and so does the former "Always download" policy.
    document.nodes[0].config.cacheTtl = 0;
    const everyRun = await call<RunResult>('/graphs/run', 'POST', { document });
    assert.equal(everyRun.nodes.request.output?.rows[0].cacheStatus, 'miss');
    assert.equal(upstreamRequests, 3);
    document.nodes[0].config.cacheTtl = 3600;
    document.nodes[0].config.refresh = 'always';
    const legacy = await call<RunResult>('/graphs/run', 'POST', { document });
    assert.equal(legacy.nodes.request.output?.rows[0].cacheStatus, 'miss');
    assert.equal(upstreamRequests, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('HTTP cache is shared, checked, and never replaced by a throttling answer', async () => {
  const originalFetch = globalThis.fetch;
  const csv = 'OBJECT_NAME,OBJECT_ID,NORAD_CAT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY\n'
    + 'ISS (ZARYA),1998-067A,25544,2026-12-19T11:50:50.224704,15.48615434,.0011047\n'
    + 'CALSPHERE 1,1964-063C,00900,2026-12-19T11:50:50.224704,13.76800593,.3604E-3\n';
  const throttled = 'GP data has not updated since your last successful\ndownload of GROUP=active at 2026-12-19 18:48:09 UTC.\nData is updated once every 2 hours.\n';
  let mode: 'ok' | 'throttled' | 'down' = 'ok';
  let requests = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('celestrak.test')) {
      requests++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (mode === 'down') throw new TypeError('fetch failed');
      return mode === 'ok'
        ? new Response(csv, { headers: { 'content-type': 'text/csv' } })
        : new Response(throttled, { status: 403, headers: { 'content-type': 'text/plain' } });
    }
    return originalFetch(input, init);
  };
  const graph = (cacheTtl: number) => ({
    nodes: [
      node('request', 'source.http', {
        url: 'https://celestrak.test/NORAD/elements/gp.php?GROUP=active&FORMAT=csv', method: 'GET',
        cacheTtl, expectStatus: '200', expectFormat: 'csv', expectColumns: 'OBJECT_NAME, NORAD_CAT_ID',
      }),
      node('csv', 'transform.parse-csv', { column: 'body' }),
      node('out', 'output.table'),
    ],
    edges: [wire('request', 'rows', 'csv', 'rows'), wire('csv', 'rows', 'out', 'rows')],
  });
  const run = (document: ReturnType<typeof graph>) => call<RunResult>('/graphs/run', 'POST', { document });
  try {
    // Two graphs asking at the same time share one download, and the same cache file.
    const [a, b] = await Promise.all([run(graph(7200)), run(graph(7200))]);
    assert.equal(requests, 1);
    assert.equal(a.nodes.request.output?.rows[0].health, 'fresh');
    assert.equal(b.nodes.csv.output?.total, 2);
    assert.equal(a.nodes.csv.output?.rows[0].NORAD_CAT_ID, 25544, 'numbers are converted');
    assert.equal(a.nodes.csv.output?.rows[1].NORAD_CAT_ID, '00900', 'codes with a leading zero stay text');
    assert.equal(a.nodes.csv.output?.rows[1].ECCENTRICITY, 0.0003604);
    const shared = await run(graph(7200));
    assert.equal(shared.nodes.request.output?.rows[0].cacheStatus, 'hit');
    assert.equal(requests, 1);

    // A graph with a shorter interval refreshes the shared file; CelesTrak throttles it: the data is kept, flagged stale.
    mode = 'throttled';
    const short = await run(graph(0));
    assert.equal(requests, 2);
    assert.equal(short.nodes.request.status, 'ok');
    assert.equal(short.nodes.request.output?.rows[0].health, 'stale');
    assert.equal(short.nodes.request.output?.rows[0].cacheStatus, 'stale');
    assert.match(String(short.nodes.request.output?.rows[0].lastError), /HTTP 403.*GP data has not updated/);
    assert.match(short.nodes.request.warnings?.[0] ?? '', /^Data health: stale/);
    assert.equal(short.nodes.csv.output?.total, 2, 'the throttling message never reaches the cache');
    // The other graph's data is still within its interval: it reads the cache, untouched.
    const long = await run(graph(7200));
    assert.equal(long.nodes.request.output?.rows[0].health, 'fresh');
    assert.equal(requests, 2);

    // Reload (refresh) keeps the data if the new download fails.
    const config = graph(7200).nodes[0].config;
    await call('/graphs/cache/clear', 'POST', { kind: 'source.http', config, action: 'refresh' });
    mode = 'down';
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const reloaded = await run(graph(7200));
    assert.equal(requests, 3);
    assert.equal(reloaded.nodes.request.output?.rows[0].health, 'stale');
    assert.match(String(reloaded.nodes.request.output?.rows[0].lastError), /failed or timed out/);
    // Right after a failure, the next try waits (no hammering), still serving the stale data, even for a graph
    // whose interval (1 s) is over.
    const waiting = await run(graph(1));
    assert.equal(requests, 3);
    assert.equal(waiting.nodes.request.output?.rows[0].cacheStatus, 'stale');

    // Once the server answers properly again, the data is fresh.
    mode = 'ok';
    await call('/graphs/cache/clear', 'POST', { kind: 'source.http', config, action: 'refresh' });
    const recovered = await run(graph(7200));
    assert.equal(requests, 4);
    assert.equal(recovered.nodes.request.output?.rows[0].health, 'fresh');
    assert.equal(recovered.nodes.request.warnings, undefined);

    // Without any cached data, an unexpected answer is an error, and nothing is cached.
    await call('/graphs/cache/clear', 'POST', { kind: 'source.http', config });
    mode = 'throttled';
    const empty = await run(graph(7200));
    assert.equal(empty.nodes.request.status, 'error');
    assert.match(empty.nodes.request.error ?? '', /HTTP 403.*No cached data/);
    mode = 'ok';
    const fetched = await run(graph(7200));
    assert.equal(fetched.nodes.request.output?.rows[0].cacheStatus, 'miss');

    // The status rule is checked.
    const invalid = graph(7200);
    invalid.nodes[0].config.expectStatus = 'two hundred';
    assert.match((await run(invalid)).nodes.request.error ?? '', /Expected status/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('HTTP response checks', async () => {
  const { responseProblem, statusMatches } = await import('../src/modules/graphs/graphs.engine');
  assert.ok(statusMatches('2xx', 204));
  assert.ok(statusMatches('200, 304', 304));
  assert.ok(statusMatches('200-299', 250));
  assert.ok(!statusMatches('200', 403));
  const check = (body: string, format: 'json' | 'csv' | 'xml', columns: string[] = [], status = 200) =>
    responseProblem({ status, statusText: '', body }, { status: '2xx', format, columns });
  assert.equal(check('a,b\n1,2', 'csv'), null);
  assert.match(check('Data is updated once every 2 hours.\nTry later', 'csv') ?? '', /not a CSV table/);
  assert.match(check('a,b\n', 'csv') ?? '', /no rows/);
  assert.match(check('a,b\n1,2', 'csv', ['c']) ?? '', /lacks the expected column c/);
  assert.match(check('<!DOCTYPE html><p>Error</p>', 'csv') ?? '', /not a CSV/);
  assert.equal(check('[{"a":1}]', 'json', ['a']), null);
  assert.match(check('Rate limited', 'json') ?? '', /not valid JSON/);
  assert.match(check('<html></html>', 'xml') ?? '', /not XML/);
  assert.equal(check('<?xml version="1.0"?><a/>', 'xml'), null);
});

test('orbit bindings: CelesTrak columns bind automatically, TLEs are read, Globe pages the output', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const upload = (name: string, text: string) => interfaces.upload(environmentId, '/orbits', [{
    originalname: name, size: text.length, buffer: Buffer.from(text),
  } as Express.Multer.File])[0].id;
  const header = 'OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT';
  const omm = upload('active.csv', [
    header,
    'ISS (ZARYA),1998-067A,2026-12-19T11:50:50.224704,15.48615434,.0011047,51.6317,183.6135,100.3471,259.8763,0,U,25544,999,55284,.21745E-3,.11408E-3,0',
    'CALSPHERE 1,1964-063C,2026-12-19T11:50:50.224704,13.76800593,.0027916,90.2244,76.0899,94.1981,277.3518,0,U,00900,999,9692,.3604E-3,.365E-5,0',
    'GPS BIIR-2,1997-035A,2026-12-19T00:00:00,2.00563,.0102,55.1,10,20,30,0,U,24876,999,1,0,0,0',
    'INTELSAT 901,2001-024A,2026-12-19T00:00:00,1.00271,.0002,0.02,10,20,30,0,U,26824,999,1,0,0,0',
    'MOLNIYA 1-91,2004-005A,2026-12-19T00:00:00,2.006,.72,62.9,10,270,30,0,U,28163,999,1,0,0,0',
    'NO MOTION,2000-001A,2026-12-19T00:00:00,,.001,51,10,20,30,0,U,99901,999,1,0,0,0',
    'HYPERBOLIC,2000-002A,2026-12-19T00:00:00,15,1.2,51,10,20,30,0,U,99902,999,1,0,0,0',
  ].join('\n'));
  const document = {
    nodes: [node('csv', 'source.csv', { fileId: omm }), node('bind', 'bind.orbit'), node('out', 'output.orbits')],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'orbits', 'out', 'orbits')],
  };
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  assert.equal(run.nodes.out.status, 'ok');
  assert.equal(run.nodes.out.output?.type, 'orbits');
  const rows = run.nodes.out.output?.rows ?? [];
  assert.deepEqual(rows.map((row) => [row.name, row.orbitClass]), [
    ['ISS (ZARYA)', 'LEO'], ['CALSPHERE 1', 'LEO'], ['GPS BIIR-2', 'MEO'], ['INTELSAT 901', 'GEO'], ['MOLNIYA 1-91', 'HEO'],
  ]);
  const iss = rows[0];
  assert.equal(iss.key, '25544');
  assert.equal(iss.noradId, '25544');
  assert.equal(iss.cosparId, '1998-067A');
  assert.equal(iss.epoch, '2026-12-19T11:50:50.224Z', 'an epoch without offset is UTC');
  assert.equal(iss.bstar, 0.00021745);
  assert.equal(iss.periodMinutes, 92.99);
  assert.ok(Number(iss.perigeeKm) > 400 && Number(iss.apogeeKm) < 440, `ISS altitude ${iss.perigeeKm}–${iss.apogeeKm}`);
  assert.equal(rows[1].noradId, '900', 'catalog numbers drop their leading zeros');
  assert.deepEqual(run.nodes.bind.warnings, ['1 object was left out: missing meanMotion.', '1 object was left out: elements out of range.']);

  // A TLE alone is enough: it fills every element.
  const tle = upload('tle.csv', [
    'name;line1;line2',
    'ISS;1 25544U 98067A   26046.18242609  .00011408  00000+0  21745-3 0  9995;2 25544  51.6317 183.6135 0011047 100.3471 259.8763 15.48615434552846',
    'Broken;1 nope;2 nope',
  ].join('\n'));
  const fromTle = await call<RunResult>('/graphs/run', 'POST', { document: { ...document, nodes: [node('csv', 'source.csv', { fileId: tle }), ...document.nodes.slice(1)] } });
  const parsed = fromTle.nodes.out.output?.rows[0];
  assert.deepEqual([parsed?.name, parsed?.noradId, parsed?.cosparId, parsed?.inclination, parsed?.eccentricity, parsed?.meanMotion, parsed?.bstar, parsed?.meanMotionDot],
    ['ISS', '25544', '1998-067A', 51.6317, 0.0011047, 15.48615434, 0.00021745, 0.00011408]);
  assert.equal(parsed?.epoch, '2026-02-15T04:22:41.614Z');
  assert.equal(fromTle.nodes.out.output?.total, 1);
  assert.deepEqual(fromTle.nodes.bind.warnings, ['1 object was left out: invalid TLE.']);

  // Saved, the output is an orbit source Globe pages through, by class and search.
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Satellites', document }, 201);
  const sources = await call<{ graphId: string; nodeId: string; name: string }[]>('/graphs/orbit-sources');
  assert.ok(sources.some((source) => source.graphId === graph.id && source.nodeId === 'out' && source.name === 'Satellites'));
  assert.ok(!(await call<{ graphId: string }[]>('/graphs/location-sources')).some((source) => source.graphId === graph.id));
  type Page = { rows: { name: string }[]; total: number; all: number; classes: Record<string, number>; nextOffset: number | null; warnings: string[] };
  const endpoint = `/graphs/${graph.id}/outputs/out/orbits`;
  const page = await call<Page>(`${endpoint}?limit=2`);
  assert.deepEqual([page.total, page.all, page.nextOffset, page.rows.length], [5, 5, 2, 2]);
  assert.deepEqual(page.classes, { LEO: 2, MEO: 1, GEO: 1, HEO: 1 });
  assert.equal(page.warnings.length, 2);
  assert.deepEqual((await call<Page>(`${endpoint}?class=geo,heo`)).rows.map((row) => row.name), ['INTELSAT 901', 'MOLNIYA 1-91']);
  assert.deepEqual((await call<Page>(`${endpoint}?search=1998-067`)).rows.map((row) => row.name), ['ISS (ZARYA)']);
  assert.deepEqual((await call<Page>(`${endpoint}?search=900`)).rows.map((row) => row.name), ['CALSPHERE 1']);
  await call(`${endpoint}?class=LOW`, 'GET', undefined, 400);
  await call(`/graphs/${graph.id}/outputs/missing/orbits`, 'GET', undefined, 404);
  // The preview of an asset binding: how many objects a where clause joins, and which.
  type Match = { type: string; total: number; matched: number; sample: { name: string; id: string }[] };
  const match = await call<Match>(`/graphs/${graph.id}/outputs/out/match`, 'POST', { match: 'any', conditions: [
    { column: 'noradId', operator: 'equals', value: '25544' }, { column: 'orbitClass', operator: 'in', value: 'geo, heo' }] });
  assert.deepEqual([match.type, match.total, match.matched, match.sample.map((row) => row.name)], ['orbits', 5, 3, ['ISS (ZARYA)', 'INTELSAT 901', 'MOLNIYA 1-91']]);
  await call(`/graphs/${graph.id}/outputs/out/match`, 'POST', { conditions: [{ column: 'name', operator: 'matches', value: '(' }] }, 400);
  await call(`/graphs/${graph.id}/outputs/missing/match`, 'POST', {}, 404);
  // Attach 3D model nodes in series: each enriches the objects that pass its condition, the last match wins.
  const { assetsRoot } = await import('../src/modules/files/files.service');
  const models = path.join(await assetsRoot(), 'models');
  mkdirSync(models, { recursive: true });
  for (const name of ['iss.glb', 'any.glb', 'gps.glb']) writeFileSync(path.join(models, name), 'glTF');
  const chain = (...configs: Record<string, unknown>[]) => ({
    nodes: [...document.nodes, ...configs.map((config, index) => node(`m${index}`, 'orbits.model', config))],
    edges: [document.edges[0], ...[...configs.map((_, index) => `m${index}`), 'out'].map((to, index) => wire(index ? `m${index - 1}` : 'bind', 'orbits', to, 'orbits'))],
  });
  const where = (column: string, operator: string, value: string) => ({ match: 'all', conditions: [{ column, operator, value }] });
  const everything = { match: 'all', conditions: [] };
  const attached = await call<RunResult>('/graphs/run', 'POST', { document: chain(
    { asset: 'models/any.glb', where: everything }, { asset: 'models/gps.glb', where: where('name', 'like', 'gps*') },
    { asset: 'models/iss.glb', size: 80, where: where('noradId', 'equals', '25544') }) });
  assert.deepEqual(attached.nodes.out.output?.rows.map((row) => row.model), ['models/iss.glb', 'models/any.glb', 'models/gps.glb', 'models/any.glb', 'models/any.glb']);
  assert.deepEqual([attached.nodes.out.output?.rows[0].modelSize, attached.nodes.out.output?.rows[0].modelScale], [80, 1]);
  assert.equal(attached.nodes.m0.warnings, undefined);
  // Not chosen yet, gone, or matching nothing: the objects pass, with a warning.
  const loose = await call<RunResult>('/graphs/run', 'POST', { document: chain({}, { asset: 'models/gone.glb', where: everything }, { asset: 'models/iss.glb', where: where('name', 'like', 'ISS') }) });
  assert.equal(loose.nodes.out.output?.total, 5);
  assert.ok(loose.nodes.out.output?.rows.every((row) => !row.model));
  assert.match(loose.nodes.m0.warnings?.[0] ?? '', /Choose a 3D model/);
  assert.match(loose.nodes.m1.warnings?.[0] ?? '', /not in Assets/);
  assert.match(loose.nodes.m2.warnings?.[0] ?? '', /No object passes/);
  for (const [config, message] of [
    [{ asset: 'models/iss.fbx', where: everything }, /glTF/], [{ asset: 'models/iss.glb', size: 9000 }, /between 4 and 512/],
    [{ asset: 'models/iss.glb', where: where('', 'like', 'x') }, /choose a column/],
  ] as const) assert.match((await call<RunResult>('/graphs/run', 'POST', { document: chain(config) })).nodes.m0.error ?? '', message);
  // Too many instances, or triangles: the node says so; the count comes from the glTF.
  writeFileSync(path.join(models, 'heavy.gltf'), JSON.stringify({ nodes: [{ mesh: 0 }, { mesh: 0 }, {}], accessors: [{ count: 900_000 }], meshes: [{ primitives: [{ indices: 0 }, { indices: 0, mode: 1 }] }] }));
  const crowded = await call<RunResult>('/graphs/run', 'POST', { document: chain({ asset: 'models/iss.glb', where: everything, maxInstances: 4 }, { asset: 'models/heavy.gltf', where: everything }) });
  assert.match(crowded.nodes.m0.warnings?.[0] ?? '', /^5 objects get this model, over the limit of 4 instances/);
  assert.match(crowded.nodes.m1.warnings?.[0] ?? '', /^5 objects get this model \(3,000,000 triangles\), over the limit of 2,000,000 triangles/);
  assert.deepEqual([crowded.nodes.out.output?.rows[0].modelTriangles, crowded.nodes.out.output?.rows[0].modelMax], [600_000, 64]);
  await call(`/graphs/${graph.id}`, 'PUT', { document: chain({ asset: 'models/iss.glb', where: where('noradId', 'equals', '25544') }) });
  const linked = await call<Page & { models: Record<string, string> }>(endpoint);
  assert.equal(linked.total, 5);
  assert.deepEqual(Object.keys(linked.models), ['models/iss.glb']);
  assert.match(linked.models['models/iss.glb'], /^\/api\/assets\/f\/.+\/iss\.glb$/);
  await call(`/graphs/${graph.id}`, 'DELETE');
  assert.ok(!(await call<{ graphId: string }[]>('/graphs/orbit-sources')).some((source) => source.graphId === graph.id));
});

test('location bindings produce a live graph output with validated coordinates and images', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const text = [
    'id;nom;lat;lng;photo;couleur',
    '1;Origin;0;0;https://example.test/a.png;red',
    '2;Paris;48,85;2,35;;#ff0000',
    '3;Invalid;91;1;;blue',
    '4;Missing;;2;;',
  ].join('\n');
  const fileId = interfaces.upload(environmentId, '/locations', [{
    originalname: 'places.csv', size: text.length, buffer: Buffer.from(text),
  } as Express.Multer.File])[0].id;
  const document = {
    nodes: [node('csv', 'source.csv', { fileId }), node('bind', 'bind.location'), node('filter', 'transform.filter', { column: 'label', operator: 'not_empty' }), node('out', 'output.locations')],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'locations', 'filter', 'rows'), wire('filter', 'rows', 'out', 'locations')],
  };
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  assert.equal(run.nodes.out.output?.type, 'locations');
  assert.deepEqual(run.nodes.out.output?.rows.map((row) => [row.label, row.latitude, row.longitude, row.color]), [
    ['Origin', 0, 0, 'red'], ['Paris', 48.85, 2.35, '#ff0000'],
  ]);
  assert.match(String(run.nodes.out.output?.rows[0].image), /^\/api\/graph-photos\//);
  assert.equal(run.nodes.bind.warnings?.length, 2);

  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Places', document }, 201);
  const sources = await call<{ graphId: string; nodeId: string }[]>('/graphs/location-sources');
  assert.ok(sources.some((source) => source.graphId === graph.id && source.nodeId === 'out'));
  const output = await call<{ type: string; rows: unknown[]; warnings: string[] }>(`/graphs/${graph.id}/outputs/out/rows`);
  assert.equal(output.type, 'locations');
  assert.equal(output.rows.length, 2);
  assert.equal(output.warnings.length, 2);
  const endpoint = `/graphs/${graph.id}/outputs/out/locations`;
  const paris = await call<{ rows: { label: string }[]; total: number; nextOffset: number | null }>(`${endpoint}?bounds=2,48,3,49&limit=1`);
  assert.deepEqual(paris.rows.map((row) => row.label), ['Paris']);
  assert.equal(paris.total, 1);
  assert.equal(paris.nextOffset, null);
  const first = await call<{ rows: { label: string }[]; total: number; nextOffset: number | null }>(`${endpoint}?limit=1`);
  assert.equal(first.total, 2);
  assert.equal(first.nextOffset, 1);
  const search = await call<{ rows: { label: string }[]; total: number }>(`${endpoint}?search=PARIS&limit=1`);
  assert.equal(search.total, 1);
  assert.deepEqual(search.rows.map((row) => row.label), ['Paris'], 'search applies before paging');
  const coordinates = await call<{ total: number }>(`${endpoint}?search=48.85`);
  assert.equal(coordinates.total, 1);
  await call(`${endpoint}?search=${'x'.repeat(201)}`, 'GET', undefined, 400);
  const second = await call<{ rows: { label: string }[]; nextOffset: number | null }>(`${endpoint}?limit=1&offset=1`);
  assert.deepEqual(second.rows.map((row) => row.label), ['Paris']);
  assert.equal(second.nextOffset, null);
  await call(`${endpoint}?bounds=bad`, 'GET', undefined, 400);
  await call(`${endpoint}?limit=1001`, 'GET', undefined, 400);
  await call(`${endpoint}?offset=-1`, 'GET', undefined, 400);
  await call(`/graphs/${graph.id}/outputs/csv/locations`, 'GET', undefined, 404);
  await call(`/graphs/${graph.id}`, 'PUT', { document: {
    ...document,
    nodes: document.nodes.map((item) => item.id === 'bind' ? { ...item, config: {
      bindings: { label: { mode: 'constant', value: 'Updated' } },
    } } : item),
  } });
  const refreshed = await call<{ rows: { label: string }[] }>(endpoint);
  assert.deepEqual(refreshed.rows.map((row) => row.label), ['Updated', 'Updated'], 'graph edits invalidate cached output pages');
  await call(`/graphs/${graph.id}`, 'DELETE');
  await call(endpoint, 'GET', undefined, 404);

  const [folder] = await call<{ id: string }[]>('/connections/local');
  const folderCsv = 'name,lat,lng,image\nLocal,1,2,antoine.png';
  const folderFile = interfaces.upload(environmentId, '/locations', [{
    originalname: 'local.csv', size: folderCsv.length, buffer: Buffer.from(folderCsv),
  } as Express.Multer.File])[0].id;
  const folderRun = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId: folderFile }), node('bind', 'bind.location', {
      bindings: { image: { mode: 'image', source: 'folder', folderId: folder.id, column: 'image' } },
    })],
    edges: [wire('csv', 'rows', 'bind', 'rows')],
  } });
  assert.match(String(folderRun.nodes.bind.output?.rows[0].image), /^\/api\/graph-photos\//);
});

test('location viewport pagination includes boundaries and handles the date line', async () => {
  const { pageLocations, locationPageOptions } = await import('../src/modules/graphs/graphs.locations');
  const data = { rows: [
    { latitude: 0, longitude: 175 }, { latitude: 0, longitude: -175 },
    { latitude: 0, longitude: 0 }, { latitude: 10, longitude: 170 },
    { latitude: 11, longitude: 175 },
  ], warnings: ['A warning'] };
  const first = pageLocations(data, locationPageOptions({ bounds: '170,-10,-170,10', limit: '2' }));
  assert.equal(first.total, 3);
  assert.deepEqual(first.rows.map((row) => row.longitude), [175, -175]);
  assert.equal(first.nextOffset, 2);
  assert.deepEqual(first.warnings, data.warnings);
  const next = pageLocations(data, locationPageOptions({ bounds: '170,-10,-170,10', limit: '2', offset: '2' }));
  assert.deepEqual(next.rows, [{ latitude: 10, longitude: 170 }]);
  assert.equal(next.nextOffset, null);
  for (const bounds of ['0,10,1,-10', '181,0,0,1', '0,-91,1,0', '0,,1,2']) {
    assert.throws(() => locationPageOptions({ bounds }), /Invalid location bounds/);
  }
  const large = pageLocations({ rows: Array.from({ length: 601 }, (_, id) => ({ id })), warnings: [] }, locationPageOptions({ limit: '500' }));
  assert.equal(large.rows.length, 500);
  assert.equal(large.nextOffset, 500);
  assert.equal(large.total, 601);
});

test('location pages reach past 10,000 points', async () => {
  const { pageLocations, locationPageOptions } = await import('../src/modules/graphs/graphs.locations');
  const rows = Array.from({ length: 25_000 }, (_, id) => ({ id, latitude: 0, longitude: 0 }));
  const page = pageLocations({ rows, warnings: [] }, locationPageOptions({ offset: '20000', limit: '500' }));
  assert.equal(page.rows[0].id, 20_000);
  assert.throws(() => locationPageOptions({ offset: '1000001' }), /Invalid offset/);
  assert.equal(locationPageOptions({ limit: '1000' }).limit, 1000);
  assert.throws(() => locationPageOptions({ limit: '1001' }), /Invalid limit/);
});

test('CSV files keep at most the row cap asked for', async () => {
  const { parseCsv } = await import('../src/modules/graphs/graphs.engine');
  const text = ['id', ...Array.from({ length: 12_000 }, (_, index) => String(index))].join('\n');
  assert.equal(parseCsv(text).length, 10_000);
  assert.equal(parseCsv(text, 20_000).length, 12_000);
  assert.equal(parseCsv(text, 10_001).length, 10_001);
});

test('folder → list files → filter, with skipped and erroring nodes reported', async () => {
  const [folder] = await call<{ id: string }[]>('/connections/local');
  const result = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [
      node('src', 'source.folder', { folderId: folder.id }),
      node('list', 'files.list', { recursive: true, extensions: 'png, jpg' }),
      node('filter', 'transform.filter', { column: 'name', operator: 'starts_with', value: 'ANTOINE' }),
      node('orphan', 'transform.sort', {}),
      node('bad', 'source.folder', { path: '../..' }),
    ],
    edges: [wire('src', 'folder', 'list', 'folder'), wire('list', 'files', 'filter', 'rows')],
  } });
  assert.equal(result.nodes.list.output?.total, 3, 'hidden and non-image files are left out');
  assert.equal(result.nodes.filter.output?.type, 'files', 'filters keep the row type');
  assert.deepEqual(result.nodes.filter.output?.rows.map((row) => row.relativePath).sort(), ['antoine.png', 'old/antoine-2.jpg']);
  assert.equal(result.nodes.orphan.status, 'idle');
  assert.equal(result.nodes.bad.status, 'error');
});

test('rejects loops, wrong wiring and write queries', async () => {
  await call('/graphs/run', 'POST', { document: {
    nodes: [node('a', 'transform.sort'), node('b', 'transform.sort')],
    edges: [wire('a', 'rows', 'b', 'rows'), wire('b', 'rows', 'a', 'rows')],
  } }, 400);
  const wrong = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('out', 'output.contacts')],
    edges: [wire('csv', 'rows', 'out', 'contacts')],
  } });
  assert.equal(wrong.nodes.out.status, 'error');
  const { assertReadOnlySql } = await import('../src/modules/graphs/graphs.engine');
  assert.throws(() => assertReadOnlySql('DELETE FROM users'));
  assert.throws(() => assertReadOnlySql('  /* hi */ update users set a = 1'));
  assert.equal(assertReadOnlySql('-- users\nSELECT * FROM users;'), '-- users\nSELECT * FROM users');
  assert.doesNotThrow(() => assertReadOnlySql('WITH a AS (SELECT 1) SELECT * FROM a'));
});

const contactsGraph = () => ({
  nodes: [
    node('csv', 'source.csv', { fileId: csvId }),
    node('bind', 'bind.contact', { bindings: {
      name: { mode: 'template', template: '{first_name} {last_name}' },
      phones: { mode: 'column', column: 'phone' },
    } }),
    node('out', 'output.contacts', { tag: 'Graph' }),
  ],
  edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'contacts', 'out', 'contacts')],
});

test('CSV → bind contacts (explicit and automatic bindings) → sync is idempotent', async () => {
  const run = await call<RunResult>('/graphs/run', 'POST', { document: contactsGraph() });
  const rows = run.nodes.bind.output!.rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], {
    key: '1', name: 'Antoine Durand', givenName: 'Antoine', familyName: 'Durand', company: '', jobTitle: '', birthday: null,
    emails: ['antoine@example.test'], phones: ['+33 6 12 34 56 78', '+33 1 23 45 67 89'], socials: [], tags: [], notes: '', photo: '',
  });

  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Contacts', document: contactsGraph() }, 201);
  const first = await call<{ created: number; updated: number; failed: unknown[] }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  const contactsService = await import('../src/modules/contacts/contacts.service');
  const defaultBook = contactsService.defaultBookId(environmentId);
  assert.deepEqual(first, { kind: 'contacts', created: 3, updated: 0, failed: [], bookId: defaultBook });
  const second = await call<{ created: number; updated: number }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.equal(second.created, 0);
  assert.equal(second.updated, 3);

  const { listContacts } = await import('../src/modules/contacts/contacts.service');
  const contacts = listContacts(environmentId);
  assert.equal(contacts.length, 3);
  const marie = contacts.find((contact) => contact.givenName === 'Marie')!;
  assert.deepEqual(marie.emails, [], 'invalid emails are dropped, not fatal');
  assert.deepEqual(marie.tags, ['Graph']);
  assert.ok(contacts.every((contact) => contact.bookId === defaultBook));

  // Targeting another address book moves the synced contacts there, without duplicating them.
  const users = contactsService.createBook(environmentId, { name: 'App users', color: '#10b981', description: '' });
  const document = contactsGraph();
  document.nodes[2].config.bookId = users.id;
  await call(`/graphs/${graph.id}`, 'PUT', { document });
  const third = await call<{ created: number; updated: number; bookId: string }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.deepEqual([third.created, third.updated, third.bookId], [0, 3, users.id]);
  assert.equal(contactsService.listContacts(environmentId, users.id).length, 3);
  document.nodes[2].config.bookId = 'missing';
  await call(`/graphs/${graph.id}`, 'PUT', { document });
  await call(`/graphs/${graph.id}/outputs/out/apply`, 'POST', undefined, 404);
});

test('locations by time: events joined to their location, or dated by Bind → Location', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const upload = (name: string, lines: string[]) => {
    const text = lines.join('\n');
    return interfaces.upload(environmentId, '/timeline', [{ originalname: name, size: text.length, buffer: Buffer.from(text) } as Express.Multer.File])[0].id;
  };
  const venues = upload('venues.csv', ['id;name;lat;lng;start_date', '1;Bercy;48.84;2.38;2020-01-01', '2;Zenith;48.89;2.39;2020-01-01']);
  const concerts = upload('concerts.csv', ['id;title;venue_id;starts_at;ends_at',
    '10;Rock;1;2026-06-14T14:00:00Z;2026-06-14T18:00:00Z',
    '11;Jazz;2;2026-06-14T20:00:00Z;',
    '12;Festival;1;2026-06-20;2026-06-21',
    '13;Lost;9;2026-06-14T14:00:00Z;',
    '14;Undated;1;;']);
  const run = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('venues', 'source.csv', { fileId: venues }), node('concerts', 'source.csv', { fileId: concerts }), node('bind', 'bind.location'),
      node('time', 'locations.timeline', { eventKey: 'venue_id', locationKey: 'key', durationMinutes: 120 }), node('out', 'output.locations')],
    edges: [wire('venues', 'rows', 'bind', 'rows'), wire('bind', 'locations', 'time', 'locations'), wire('concerts', 'rows', 'time', 'events'), wire('time', 'locations', 'out', 'locations')],
  } });
  assert.equal(run.nodes.bind.output?.rows[0].start, null, 'a date column never dates locations by itself');
  const rows = run.nodes.out.output!.rows;
  assert.equal(run.nodes.out.output?.type, 'locations');
  assert.deepEqual(rows.slice(0, 2).map((row) => [row.key, row.label, row.place, row.latitude, row.start, row.end]), [
    ['10', 'Rock', 'Bercy', 48.84, '2026-06-14T14:00:00.000Z', '2026-06-14T18:00:00.000Z'],
    ['11', 'Jazz', 'Zenith', 48.89, '2026-06-14T20:00:00.000Z', '2026-06-14T22:00:00.000Z'],
  ]);
  assert.equal(rows.length, 3);
  assert.equal(rows[2].end, new Date('2026-06-22T00:00:00').toISOString(), 'an end date includes its day');
  assert.equal(run.nodes.time.warnings?.length, 2);

  const single = upload('single.csv', ['id;name;lat;lng;from;to', '1;Expo;48;2;2026-06-14T14:00:00Z;2026-06-14T18:00:00Z', '2;Museum;48;3;;']);
  const direct = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId: single }), node('bind', 'bind.location', { bindings: { start: { mode: 'column', column: 'from' }, end: { mode: 'column', column: 'to' } } }), node('out', 'output.locations')],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'locations', 'out', 'locations')],
  } });
  assert.deepEqual(direct.nodes.out.output?.rows.map((row) => [row.label, row.start, row.end]), [
    ['Expo', '2026-06-14T14:00:00.000Z', '2026-06-14T18:00:00.000Z'], ['Museum', null, null],
  ]);
});

test('CSV → bind events → sync to a calendar updates on re-run', async () => {
  const document = {
    nodes: [
      node('csv', 'source.csv', { fileId: csvId }),
      node('bind', 'bind.event', { bindings: { title: { mode: 'template', template: 'Meet {first_name}' }, start: { mode: 'column', column: 'meeting' } } }),
      node('out', 'output.events', { calendarId }),
    ],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'events', 'out', 'events')],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Meetings', document }, 201);
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  assert.deepEqual(run.nodes.bind.warnings, ['1 row missing title or start were left out.']);
  assert.deepEqual(await call(`/graphs/${graph.id}/outputs/out/apply`, 'POST'), { kind: 'events', created: 2, updated: 0, failed: [], calendarId });
  const again = await call<{ created: number; updated: number }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.deepEqual([again.created, again.updated], [0, 2]);
  const { listEvents } = await import('../src/modules/calendar/calendar.service');
  const events = await listEvents(environmentId);
  assert.equal(events.length, 2);
  const antoine = events.find((event) => event.title === 'Meet Antoine')!;
  assert.equal(antoine.start_at, '2026-12-20T10:00:00.000Z');
  assert.equal(antoine.end_at, '2026-12-20T11:00:00.000Z');
});

test('End as a duration: a column and its unit added to the start', async () => {
  const csv = 'id;title;start;duration;all_day;lat;lon\n1;Run;2026-12-20T10:00:00Z;90;;48;2\n2;Trip;2026-12-21T00:00:00Z;172800;yes;48;2\n3;Odd;2026-12-22T10:00:00Z;soon;;48;2\n4;Half;2026-12-23T10:00:00Z;1,5;;48;2';
  const { upload } = await import('../src/modules/interfaces/interfaces.service');
  const fileId = upload(environmentId, '/', [{ originalname: 'durations.csv', size: csv.length, buffer: Buffer.from(csv) } as Express.Multer.File])[0].id;
  const ends = async (kind: string, pin: string, unit: string) => {
    const start = { mode: 'column', column: 'start' };
    const document = {
      nodes: [node('csv', 'source.csv', { fileId }), node('bind', kind, { bindings: { start, end: { mode: 'duration', column: 'duration', unit } } }), node('out', `output.${pin}`, { mode: 'live' })],
      edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', pin, 'out', pin)],
    };
    const { rows } = await call<{ rows: Array<Record<string, unknown>> }>('/graphs/export', 'POST', { document, nodeId: 'bind' });
    const run = await call<RunResult>('/graphs/run', 'POST', { document });
    return { ends: rows.map((row) => row.end), warnings: run.nodes.bind.warnings };
  };
  const seconds = await ends('bind.event', 'events', 'seconds');
  assert.deepEqual(seconds.ends, ['2026-12-20T10:01:30.000Z', '2026-12-22T23:59:59.999Z', null, '2026-12-23T10:00:01.500Z']);
  assert.deepEqual(seconds.warnings, ['1 event has no readable duration: the default end is used.']);
  assert.equal((await ends('bind.event', 'events', 'minutes')).ends[0], '2026-12-20T11:30:00.000Z');
  const places = await ends('bind.location', 'locations', 'hours');
  assert.deepEqual([places.ends[0], places.ends[2], places.ends[3]], ['2026-12-24T04:00:00.000Z', '2026-12-22T11:00:00.000Z', '2026-12-23T11:30:00.000Z']);
});

test('a live Events output is listed as a Planning source and has nothing to sync', async () => {
  const document = {
    nodes: [
      node('csv', 'source.csv', { fileId: csvId }),
      node('bind', 'bind.event', { bindings: { title: { mode: 'template', template: 'Meet {first_name}' }, start: { mode: 'column', column: 'meeting' } } }),
      node('out', 'output.events', { mode: 'live' }),
    ],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'events', 'out', 'events')],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Live meetings', document }, 201);
  const sources = await call<Array<{ graphId: string; nodeId: string; name: string }>>('/graphs/event-sources');
  assert.ok(sources.some((source) => source.graphId === graph.id && source.nodeId === 'out' && source.name === 'Live meetings'));
  const data = await call<{ type: string; rows: Array<Record<string, unknown>> }>(`/graphs/${graph.id}/outputs/out/rows`);
  assert.equal(data.type, 'events');
  assert.equal(data.rows.length, 2);
  await call(`/graphs/${graph.id}/outputs/out/apply`, 'POST', undefined, 400);

  document.nodes[2].config = { mode: 'sync', calendarId };
  await call(`/graphs/${graph.id}`, 'PUT', { document });
  const after = await call<Array<{ graphId: string }>>('/graphs/event-sources');
  assert.ok(!after.some((source) => source.graphId === graph.id), 'sync outputs are not live sources');
  await call(`/graphs/${graph.id}`, 'DELETE');
});

test('live outputs: read-only by default, otherwise edits and removals are kept as local overrides', async () => {
  const events = {
    nodes: [
      node('csv', 'source.csv', { fileId: csvId }),
      node('bind', 'bind.event', { bindings: { key: { mode: 'column', column: 'id' }, title: { mode: 'template', template: 'Meet {first_name}' }, start: { mode: 'column', column: 'meeting' } } }),
      node('out', 'output.events', { mode: 'live' }),
    ],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'events', 'out', 'events')],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Editable meetings', document: events }, 201);
  const sources = await call<Array<{ graphId: string; readOnly: boolean }>>('/graphs/event-sources');
  assert.equal(sources.find((source) => source.graphId === graph.id)?.readOnly, true);
  const rows = async () => (await call<{ rows: Array<Record<string, unknown>> }>(`/graphs/${graph.id}/outputs/out/rows`)).rows;
  const [first, second] = await rows();
  const edit = { title: 'Renamed', start: first.start, end: null, allDay: false, location: 'Room 1', description: '' };
  await call(`/graphs/${graph.id}/outputs/out/records/${first.key}`, 'PUT', { event: edit }, 403);

  events.nodes[2].config = { mode: 'live', readOnly: false };
  await call(`/graphs/${graph.id}`, 'PUT', { document: events });
  assert.equal((await call<Array<{ graphId: string; readOnly: boolean }>>('/graphs/event-sources')).find((source) => source.graphId === graph.id)?.readOnly, false);
  assert.deepEqual(await call(`/graphs/${graph.id}/outputs/out/records/${first.key}`, 'PUT', { event: edit }), { overridden: true });
  await call(`/graphs/${graph.id}/outputs/out/records/missing`, 'PUT', { event: edit }, 404);
  await call(`/graphs/${graph.id}/outputs/out/records/${second.key}`, 'DELETE');
  const edited = await rows();
  assert.equal(edited.length, 1, 'removed records are left out');
  assert.deepEqual([edited[0].key, edited[0].title, edited[0].location, edited[0].overridden], [first.key, 'Renamed', 'Room 1', true]);

  // Saving what the graph produces drops the override; a reset brings removed records back.
  await call(`/graphs/${graph.id}/outputs/out/records/${first.key}`, 'PUT', { event: { ...edit, title: first.title, location: '' } });
  await call(`/graphs/${graph.id}/outputs/out/overrides`, 'DELETE');
  const reset = await rows();
  assert.equal(reset.length, 2);
  assert.ok(reset.every((row) => !row.overridden));

  // Sync outputs stay ordinary: no overrides there.
  events.nodes[2].config = { mode: 'sync', calendarId };
  await call(`/graphs/${graph.id}`, 'PUT', { document: events });
  await call(`/graphs/${graph.id}/outputs/out/records/${first.key}`, 'PUT', { event: edit }, 404);
  await call(`/graphs/${graph.id}`, 'DELETE');
});

test('an editable live book keeps contact edits as overrides of the graph rows', async () => {
  const document = contactsGraph();
  document.nodes[2].config = { mode: 'live', readOnly: false };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Editable book', document }, 201);
  const sources = await call<Array<{ graphId: string; readOnly: boolean }>>('/graphs/contact-sources');
  assert.equal(sources.find((source) => source.graphId === graph.id)?.readOnly, false);
  const before = (await call<{ rows: Array<Record<string, unknown>> }>(`/graphs/${graph.id}/outputs/out/rows`)).rows[0];
  const contact = {
    kind: 'person', favorite: false, name: before.name, givenName: before.givenName, familyName: before.familyName, company: 'ACME', jobTitle: '',
    birthday: '', emails: (before.emails as string[]).map((value) => ({ label: '', value })), phones: [], socials: [], addresses: [], relations: [], tags: [], notes: '',
  };
  await call(`/graphs/${graph.id}/outputs/out/records/${before.key}`, 'PUT', { contact });
  const after = (await call<{ rows: Array<Record<string, unknown>> }>(`/graphs/${graph.id}/outputs/out/rows`)).rows[0];
  assert.deepEqual([after.company, after.phones, after.name, after.overridden], ['ACME', [], before.name, true]);
  await call(`/graphs/${graph.id}`, 'DELETE');
});

test('rows → filter Antoine → find avatar files → collect into a folder of Assets', async () => {
  const document = {
    nodes: [
      node('csv', 'source.csv', { fileId: csvId }),
      node('filter', 'transform.filter', { column: 'first_name', operator: 'equals', value: 'antoine' }),
      node('folder', 'source.folder', { path: path.join(filesRoot, 'avatars') }),
      node('match', 'files.match', { column: 'avatar' }),
      node('out', 'output.files', { folder: 'exports/antoine' }),
    ],
    edges: [
      wire('csv', 'rows', 'filter', 'rows'), wire('filter', 'rows', 'match', 'rows'),
      wire('folder', 'folder', 'match', 'folder'), wire('match', 'files', 'out', 'files'),
    ],
  };
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  assert.deepEqual(run.nodes.match.output?.rows.map((row) => [row.first_name, row.relativePath]),
    [['Antoine', 'antoine.png'], ['Antoine', 'old/antoine-2.jpg']]);
  const totals = (run.nodes.match.output as { files?: { count: number; size: number }; rows: Array<{ size: number }> }).files;
  assert.deepEqual(totals, { count: 2, size: run.nodes.match.output!.rows.reduce((sum, row) => sum + Number(row.size), 0) });
  assert.equal(run.nodes.filter.output && 'files' in run.nodes.filter.output, false, 'only file lists carry totals');
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Avatars', document }, 201);
  const result = await call<{ folder: string; created: number }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.equal(result.folder, '/assets/exports/antoine');
  assert.equal(result.created, 2);
  const link = onDisk(result.folder, 'antoine.png');
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), path.join(filesRoot, 'avatars', 'antoine.png'));
  const again = await call<{ created: number; updated: number }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.deepEqual([again.created, again.updated], [0, 2]);

  const outside = { ...document, nodes: document.nodes.map((item) => item.id === 'out' ? { ...item, config: { folder: '../escape' } } : item) };
  await call(`/graphs/${graph.id}`, 'PUT', { document: outside });
  await call(`/graphs/${graph.id}/outputs/out/apply`, 'POST', undefined, 403);
});

test('collected files are grouped into subfolders and links of earlier runs are pruned', async () => {
  const document = {
    nodes: [
      node('csv', 'source.csv', { fileId: csvId }),
      node('filter', 'transform.filter', { column: 'first_name', operator: 'equals', value: 'antoine' }),
      node('folder', 'source.folder', { path: path.join(filesRoot, 'avatars') }),
      node('match', 'files.match', { column: 'avatar' }),
      node('out', 'output.files', { folder: 'exports/grouped', groupBy: 'first_name', prune: true }),
    ],
    edges: [
      wire('csv', 'rows', 'filter', 'rows'), wire('filter', 'rows', 'match', 'rows'),
      wire('folder', 'folder', 'match', 'folder'), wire('match', 'files', 'out', 'files'),
    ],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Grouped', document }, 201);
  const result = await call<{ folder: string; created: number }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.equal(result.created, 2);
  assert.deepEqual(readdirSync(onDisk(result.folder, 'Antoine')).sort(), ['antoine-2.jpg', 'antoine.png']);
  writeFileSync(onDisk(result.folder, 'Antoine', 'kept.txt'), 'mine');

  const none = { ...document, nodes: document.nodes.map((item) => item.id === 'filter' ? { ...item, config: { ...item.config, value: 'nobody' } } : item) };
  await call(`/graphs/${graph.id}`, 'PUT', { document: none });
  const pruned = await call<{ created: number; notes?: string[] }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.equal(pruned.created, 0);
  assert.deepEqual(pruned.notes, ['2 links from earlier runs removed.']);
  assert.deepEqual(readdirSync(onDisk(result.folder, 'Antoine')), ['kept.txt'], 'regular files are never pruned');
  assert.ok(lstatSync(path.join(filesRoot, 'avatars', 'antoine.png')).isFile(), 'originals stay');
  await call(`/graphs/${graph.id}`, 'DELETE');
});

test('file actions copy, move (grouped) and delete the originals a node lists, once confirmed', async () => {
  const source = path.join(filesRoot, 'actions-src');
  mkdirSync(path.join(source, 'old'), { recursive: true });
  writeFileSync(path.join(source, 'antoine.png'), 'png');
  writeFileSync(path.join(source, 'old', 'antoine-2.jpg'), 'jpg');
  writeFileSync(path.join(source, 'marie.png'), 'png');
  const document = {
    nodes: [
      node('csv', 'source.csv', { fileId: csvId }),
      node('filter', 'transform.filter', { column: 'first_name', operator: 'equals', value: 'antoine' }),
      node('folder', 'source.folder', { path: source }),
      node('match', 'files.match', { column: 'avatar' }),
    ],
    edges: [wire('csv', 'rows', 'filter', 'rows'), wire('filter', 'rows', 'match', 'rows'), wire('folder', 'folder', 'match', 'folder')],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Actions', document }, 201);
  const route = `/graphs/${graph.id}/nodes/match/files`;
  await call(route, 'POST', { action: 'delete', expectedCount: 5 }, 409);
  await call(`/graphs/${graph.id}/nodes/filter/files`, 'POST', { action: 'delete', expectedCount: 2 }, 400);
  await call(route, 'POST', { action: 'move', expectedCount: 2 }, 400);

  const copied = await call<{ done: number; size: number; folder: string }>(route, 'POST', { action: 'copy', folder: 'actions-copy', expectedCount: 2 });
  assert.deepEqual([copied.done, copied.size], [2, 6]);
  assert.deepEqual(readdirSync(onDisk(copied.folder)).sort(), ['antoine-2.jpg', 'antoine.png']);
  assert.ok(lstatSync(path.join(source, 'antoine.png')).isFile(), 'copies keep the originals');

  const moved = await call<{ done: number; folder: string }>(route, 'POST', { action: 'move', folder: 'actions-moved', groupBy: 'first_name', expectedCount: 2 });
  assert.equal(moved.done, 2);
  assert.deepEqual(readdirSync(onDisk(moved.folder, 'Antoine')).sort(), ['antoine-2.jpg', 'antoine.png']);
  assert.deepEqual(readdirSync(source).sort(), ['marie.png', 'old']);

  // The node now finds nothing in the source folder: point it at the moved files and delete them.
  const movedDocument = { ...document, nodes: document.nodes.map((item) => item.id === 'folder' ? { ...item, config: { path: moved.folder } } : item) };
  await call(`/graphs/${graph.id}`, 'PUT', { document: movedDocument });
  const deleted = await call<{ done: number; failed: unknown[] }>(route, 'POST', { action: 'delete', expectedCount: 2 });
  assert.deepEqual([deleted.done, deleted.failed], [2, []]);
  assert.deepEqual(readdirSync(onDisk(moved.folder, 'Antoine')), []);
  assert.ok(lstatSync(path.join(source, 'marie.png')).isFile(), 'files the node does not list are untouched');
  await call(`/graphs/${graph.id}`, 'DELETE');
});

test('file lists stop at their maximum unless Allow more is on; extension filters do not count skipped files', async () => {
  const big = path.join(filesRoot, 'big');
  mkdirSync(big);
  for (let index = 0; index < 5_002; index++) writeFileSync(path.join(big, `f${String(index).padStart(5, '0')}.txt`), '');
  writeFileSync(path.join(big, 'zz-last.png'), 'png');
  const listing = (config: Record<string, unknown>) => ({
    nodes: [node('folder', 'source.folder', { path: big }), node('list', 'files.list', config)],
    edges: [wire('folder', 'folder', 'list', 'folder')],
  });
  const capped = await call<RunResult>('/graphs/run', 'POST', { document: listing({}) });
  assert.equal(capped.nodes.list.output?.total, 5_000);
  assert.match(capped.nodes.list.warnings?.[0] ?? '', /Stopped after 5,000 files: turn on "Allow more"/);
  const more = await call<RunResult>('/graphs/run', 'POST', { document: listing({ allowMore: true }) });
  assert.equal(more.nodes.list.output?.total, 5_003);
  assert.deepEqual(more.nodes.list.warnings ?? [], []);
  const images = await call<RunResult>('/graphs/run', 'POST', { document: listing({ extensions: 'png' }) });
  assert.deepEqual(images.nodes.list.output?.rows.map((row) => row.name), ['zz-last.png'], 'the 5,002 text files do not use up the limit');
  rmSync(big, { recursive: true, force: true });
});

test('a folder preview lists its top level: folders first, hidden entries left out', async () => {
  const run = await call<{ nodes: Record<string, { output?: { type: string; listing?: { folders: number; files: number; entries: Array<{ name: string; isDirectory: boolean; kind: string; size: number | null }> } } }> }>(
    '/graphs/run', 'POST', { document: { nodes: [node('folder', 'source.folder', { path: path.join(filesRoot, 'avatars') })], edges: [] } });
  const listing = run.nodes.folder.output?.listing;
  assert.deepEqual([listing?.folders, listing?.files], [1, 3]);
  assert.deepEqual(listing?.entries.map((entry) => [entry.name, entry.isDirectory, entry.kind, entry.size]),
    [['old', true, 'folder', null], ['antoine.png', false, 'image', 3], ['marie.png', false, 'image', 3], ['notes.txt', false, 'document', 3]]);
});

test('a contact name defaults to first and last name', async () => {
  const run = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('bind', 'bind.contact', {})],
    edges: [wire('csv', 'rows', 'bind', 'rows')],
  } });
  assert.deepEqual(run.nodes.bind.output?.rows.map((row) => row.name), ['Antoine Durand', 'Marie Curie', 'Antoine Martin']);
  const unbound = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('bind', 'bind.contact', { bindings: { givenName: { mode: 'none' } } })],
    edges: [wire('csv', 'rows', 'bind', 'rows')],
  } });
  assert.equal(unbound.nodes.bind.status, 'ok', 'last name alone still names the contact');
  const none = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('bind', 'bind.contact', { bindings: { givenName: { mode: 'none' }, familyName: { mode: 'none' } } })],
    edges: [wire('csv', 'rows', 'bind', 'rows')],
  } });
  assert.equal(none.nodes.bind.error, 'Bind the Name field (or first and last name).');
});

test('export returns every row of a node and graphs are environment scoped', async () => {
  const exported = await call<{ rows: unknown[]; columns: string[] }>('/graphs/export', 'POST', { document: contactsGraph(), nodeId: 'csv' });
  assert.equal(exported.rows.length, 3);
  assert.deepEqual(exported.columns, ['id', 'first_name', 'last_name', 'email', 'phone', 'avatar', 'meeting']);
  const graphs = await call<{ id: string; name: string; outputs: string[] }[]>('/graphs');
  assert.deepEqual(graphs.map((graph) => graph.name).sort(), ['Avatars', 'Contacts', 'Meetings']);
  const stale = graphs[0];
  const current = await call<{ updated_at: string }>(`/graphs/${stale.id}`);
  await call(`/graphs/${stale.id}`, 'PUT', { name: 'Renamed', expectedUpdatedAt: current.updated_at });
  await call(`/graphs/${stale.id}`, 'PUT', { name: 'Again', expectedUpdatedAt: current.updated_at }, 409);
  await call(`/graphs/${stale.id}`, 'DELETE');
  await call(`/graphs/${stale.id}`, 'GET', undefined, 404);
});

test('join replaces a foreign key by the referenced value, for every join type', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const upload = (name: string, text: string) => interfaces.upload(environmentId, '/join', [{
    originalname: name, size: text.length, buffer: Buffer.from(text),
  } as Express.Multer.File])[0].id;
  const people = upload('people.csv', 'id,name,phone_number_id\n1,Antoine,10\n2,Marie,11\n3,Paul,\n4,Zoé,99');
  const phones = upload('phones.csv', 'id,number,label\n10,+33 6 12 34 56 78,mobile\n11,+33 1 23 45 67 89,work\n11,+33 7 00 00 00 00,mobile\n12,+33 9 99 99 99 99,home');
  const join = (config: Record<string, unknown>) => call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('l', 'source.csv', { fileId: people }), node('r', 'source.csv', { fileId: phones }), node('j', 'transform.join', config)],
    edges: [wire('l', 'rows', 'j', 'left'), wire('r', 'rows', 'j', 'right')],
  } }).then((result) => result.nodes.j);
  const base = { leftKey: 'phone_number_id', rightKey: 'id', columns: ['number', 'label'] };

  // Add: the key stays untouched, the joined columns come after.
  const left = await join({ ...base, joinType: 'left' });
  assert.deepEqual(left.output?.columns, ['id', 'name', 'phone_number_id', 'number', 'label']);
  assert.deepEqual(left.output?.rows.map((row) => [row.name, row.phone_number_id, row.number]), [
    ['Antoine', '10', '+33 6 12 34 56 78'], ['Marie', '11', '+33 1 23 45 67 89'], ['Marie', '11', '+33 7 00 00 00 00'],
    ['Paul', '', null], ['Zoé', '99', null],
  ]);
  assert.deepEqual(left.warnings, ['2 left rows had no match.']);

  // Replace: the key column disappears and the joined columns take its place.
  const replaced = await join({ ...base, keyMode: 'replace' });
  assert.deepEqual(replaced.output?.columns, ['id', 'name', 'number', 'label']);
  assert.deepEqual(Object.keys(replaced.output?.rows[0] ?? {}), ['id', 'name', 'number', 'label']);
  assert.equal(replaced.output?.rows[0].number, '+33 6 12 34 56 78');

  const inner = await join({ ...base, joinType: 'inner', multiple: 'first' });
  assert.deepEqual(inner.output?.rows.map((row) => row.name), ['Antoine', 'Marie']);

  const list = await join({ ...base, keyMode: 'replace', multiple: 'list' });
  assert.deepEqual(list.output?.rows[1].number, ['+33 1 23 45 67 89', '+33 7 00 00 00 00']);
  assert.deepEqual(list.output?.rows[2].number, []);

  // Latest / earliest: one match per left row, chosen by a date column of the right side.
  const dated = upload('dated.csv', 'id,number,updated_at\n11,+33 1 00 00 00 01,2024-03-01\n11,+33 1 00 00 00 02,2025-01-15T08:00:00Z\n11,+33 1 00 00 00 03,\n11,+33 1 00 00 00 04,2023-12-31');
  const byDate = (multiple: string, orderBy?: string) => call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('l', 'source.csv', { fileId: people }), node('r', 'source.csv', { fileId: dated }),
      node('j', 'transform.join', { leftKey: 'phone_number_id', rightKey: 'id', columns: ['number'], joinType: 'inner', multiple, orderBy })],
    edges: [wire('l', 'rows', 'j', 'left'), wire('r', 'rows', 'j', 'right')],
  } }).then((result) => result.nodes.j);
  assert.deepEqual((await byDate('latest', 'updated_at')).output?.rows.map((row) => row.number), ['+33 1 00 00 00 02']);
  assert.deepEqual((await byDate('earliest', 'updated_at')).output?.rows.map((row) => row.number), ['+33 1 00 00 00 04']);
  assert.equal((await byDate('latest')).status, 'error', 'a date column is required');
  assert.equal((await byDate('latest', 'nope')).status, 'error');

  const right = await join({ ...base, joinType: 'right' });
  assert.deepEqual(right.output?.rows.map((row) => [row.name, row.phone_number_id, row.number]).at(-1), [null, '12', '+33 9 99 99 99 99']);
  const full = await join({ ...base, joinType: 'full' });
  assert.equal(full.output?.total, 6);

  const all = await join({ leftKey: 'phone_number_id', rightKey: 'id' });
  assert.deepEqual(all.output?.columns, ['id', 'name', 'phone_number_id', 'number', 'label'], 'right key dropped, no collision');
  const collide = await join({ leftKey: 'id', rightKey: 'id', columns: ['id', 'label'] });
  assert.deepEqual(collide.output?.columns, ['id', 'name', 'phone_number_id', 'right_id', 'label']);
  const legacy = await join({ leftKey: 'phone_number_id', rightKey: 'id', replaceWith: 'number' });
  assert.deepEqual(legacy.output?.columns, ['id', 'name', 'number'], 'graphs saved with replaceWith become a replace');
  const missing = await join({ leftKey: 'nope', rightKey: 'id' });
  assert.equal(missing.status, 'error');
});

test('table node quotes identifiers per engine', async () => {
  const { limitedSql } = await import('../src/modules/graphs/graphs.engine');
  assert.equal(limitedSql('SELECT * FROM logs ORDER BY id DESC', 10_000), 'SELECT * FROM logs ORDER BY id DESC\nLIMIT 10001');
  assert.equal(limitedSql('WITH a AS (SELECT 1 LIMIT 3) SELECT * FROM a -- note', 99), 'WITH a AS (SELECT 1 LIMIT 3) SELECT * FROM a -- note\nLIMIT 100');
  for (const kept of ['SELECT * FROM logs LIMIT 20', 'SELECT * FROM logs limit 20 offset 40', 'SELECT * FROM logs LIMIT 5, 10',
    'SELECT * FROM logs FETCH FIRST 10 ROWS ONLY', 'SELECT * FROM logs OFFSET 5', 'SHOW TABLES', 'EXPLAIN SELECT 1']) {
    assert.equal(limitedSql(kept, 10_000), kept, kept);
  }
  const { tableQuery } = await import('../src/modules/graphs/graphs.engine');
  assert.equal(tableQuery('postgresql', { table: 'crm.contacts', columns: 'id, first"name', limit: 50 }), 'SELECT "id", "first""name" FROM "crm"."contacts" LIMIT 50');
  assert.equal(tableQuery('mysql', { table: 'phone`numbers' }), 'SELECT * FROM `phone``numbers` LIMIT 10001');
  assert.equal(tableQuery('postgresql', { table: 'activities', orderBy: 'distance', direction: 'desc', limit: 20 }), 'SELECT * FROM "activities" ORDER BY "distance" DESC LIMIT 20');
  assert.equal(tableQuery('mysql', { table: 'activities', orderBy: 'name' }), 'SELECT * FROM `activities` ORDER BY `name` ASC LIMIT 10001');
  assert.equal(tableQuery('postgresql', { table: 'logs', allowMore: true }), 'SELECT * FROM "logs" LIMIT 1000001');
  assert.equal(tableQuery('postgresql', { table: 'logs', limit: 50_000 }), 'SELECT * FROM "logs" LIMIT 10000', 'capped without Allow more');
  assert.equal(tableQuery('postgresql', { table: 'logs', limit: 50_000, allowMore: true }), 'SELECT * FROM "logs" LIMIT 50000');
  assert.equal(tableQuery('postgresql', { table: 'tickets', limit: 20 }, 'created_at'), 'SELECT * FROM "tickets" ORDER BY "created_at" DESC LIMIT 20', 'automatic: newest first');
  assert.equal(tableQuery('mysql', { table: 'tickets', orderBy: 'name', direction: 'asc' }, 'created_at'), 'SELECT * FROM `tickets` ORDER BY `name` ASC LIMIT 10001', 'a chosen column wins');
  const { newestColumn } = await import('../src/modules/graphs/graphs.engine');
  assert.equal(newestColumn(['id', 'email', 'updated_at', 'created_at']), 'created_at');
  assert.equal(newestColumn(['id_order', 'reference', 'date_add', 'date_upd']), 'date_add');
  assert.equal(newestColumn(['ID', 'Subject', 'sentAt']), 'sentAt');
  assert.equal(newestColumn(['name', 'id', 'email']), 'id');
  assert.equal(newestColumn(['id_customer', 'email']), 'id_customer');
  assert.equal(newestColumn(['name', 'email']), null);
  assert.throws(() => tableQuery('postgresql', { table: '' }));
  assert.throws(() => tableQuery('postgresql', { table: 'a..b' }));
});

test('graphs with a Contacts output are listed as live contact sources', async () => {
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Users of my app', document: contactsGraph() }, 201);
  const sources = await call<Array<{ graphId: string; nodeId: string; name: string }>>('/graphs/contact-sources');
  assert.ok(sources.some((source) => source.graphId === graph.id && source.nodeId === 'out' && source.name === 'Users of my app'));
  const data = await call<{ type: string; rows: Array<Record<string, unknown>> }>(`/graphs/${graph.id}/outputs/out/rows`);
  assert.equal(data.type, 'contacts');
  assert.deepEqual(data.rows.map((row) => row.name), ['Antoine Durand', 'Marie Curie', 'Antoine Martin']);
  await call(`/graphs/${graph.id}/outputs/csv/rows`, 'GET', undefined, 404);

  // The output's destination decides: "sync" outputs stay out of Contacts, "live" ones (and older ones without a mode) are listed.
  const document = contactsGraph();
  const output = document.nodes.find((node) => node.id === 'out')!;
  for (const [mode, listed] of [['sync', false], ['live', true]] as const) {
    output.config = { ...output.config, mode };
    await call(`/graphs/${graph.id}`, 'PUT', { document });
    const current = await call<Array<{ graphId: string }>>('/graphs/contact-sources');
    assert.equal(current.some((source) => source.graphId === graph.id), listed, `mode ${mode}`);
  }
});


test('contact photos: URL prefix or local folder + column, served through signed links only', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const text = 'id,first_name,image_name\n1,Antoine,antoine.png\n2,Marie,../marie.png\n3,Paul,missing.png\n4,Zoé,notes.txt';
  const fileId = interfaces.upload(environmentId, '/photos', [{ originalname: 'users.csv', size: text.length, buffer: Buffer.from(text) } as Express.Multer.File])[0].id;
  const folders = await call<Array<{ id: string; name: string }>>('/connections/local');
  const avatars = folders.find((folder) => folder.name === 'Avatars')!;
  const bind = (photo: unknown) => call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('csv', 'source.csv', { fileId }), node('bind', 'bind.contact', { bindings: { photo } })],
    edges: [wire('csv', 'rows', 'bind', 'rows')],
  } }).then((result) => result.nodes.bind);

  const local = await bind({ mode: 'image', source: 'folder', folderId: avatars.id, column: 'image_name' });
  const photos = local.output!.rows.map((row) => String(row.photo));
  assert.match(photos[0], /^\/api\/graph-photos\/[\w-]+\.[\w-]{43}$/);
  assert.deepEqual(photos.slice(1), ['', '', ''], 'escapes, missing files and non-images give no photo');
  assert.deepEqual(local.warnings, ['3 photos not found in the folder (or not an image).']);
  const served = await fetch(`${origin.replace(/\/api$/, '')}${photos[0]}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.equal(await served.text(), 'png');
  const tampered = photos[0].slice(0, -2) + (photos[0].endsWith('AA') ? 'BB' : 'AA');
  assert.equal((await fetch(`${origin.replace(/\/api$/, '')}${tampered}`)).status, 404);

  const remote = await bind({ mode: 'image', source: 'url', prefix: 'https://cdn.example.test/u/', column: 'image_name' });
  const { readPhoto } = await import('../src/modules/graphs/graphs.photos');
  const ref = readPhoto(String(remote.output!.rows[0].photo).split('/').pop()!);
  assert.deepEqual(ref, { k: 'url', v: 'https://cdn.example.test/u/antoine.png' });
  const bare = await bind({ mode: 'column', column: 'image_name' });
  assert.equal(bare.output!.rows[0].photo, '');
  assert.match(bare.warnings![0], /not http\(s\) URLs/);
  // Private addresses are never fetched, even through a signed link.
  const { signPhoto } = await import('../src/modules/graphs/graphs.photos');
  assert.equal((await fetch(`${origin.replace(/\/api$/, '')}${signPhoto('url', 'http://127.0.0.1:9/x.png')}`)).status, 404);
});

test('link contacts: dimensions to the same set or another one, chained, synced as relationships', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const upload = (name: string, text: string) => interfaces.upload(environmentId, '/dims', [{ originalname: name, size: text.length, buffer: Buffer.from(text) } as Express.Multer.File])[0].id;
  const users = upload('users.csv', 'id,first_name,last_name\n1,Antoine,Durand\n2,Marie,Curie\n3,Paul,Martin');
  const friendships = upload('friendships.csv', 'user_id,friend_id\n1,2\n1,3\n2,1\n2,9');
  const book = upload('address_book.csv', 'id,owner_id,name,phone\nc1,1,Plombier,+33 6 00 00 00 01\nc2,1,Dentiste,+33 6 00 00 00 02\nc3,3,Garage,+33 6 00 00 00 03');
  const document = {
    nodes: [
      node('users', 'source.csv', { fileId: users }), node('bind', 'bind.contact'),
      node('friends', 'source.csv', { fileId: friendships }),
      node('f', 'contacts.link', { label: 'Friends', fromColumn: 'user_id', toColumn: 'friend_id' }),
      node('book', 'source.csv', { fileId: book }), node('bindBook', 'bind.contact'),
      node('c', 'contacts.link', { label: 'Contacts', fromColumn: 'owner_id', toColumn: 'id' }),
      node('sort', 'transform.sort', { column: 'name' }),
      node('out', 'output.contacts', { tag: 'Dims' }),
    ],
    edges: [
      wire('users', 'rows', 'bind', 'rows'), wire('bind', 'contacts', 'f', 'contacts'), wire('friends', 'rows', 'f', 'links'),
      wire('book', 'rows', 'bindBook', 'rows'), wire('f', 'contacts', 'c', 'contacts'), wire('book', 'rows', 'c', 'links'), wire('bindBook', 'contacts', 'c', 'related'),
      wire('c', 'contacts', 'sort', 'rows'), wire('sort', 'rows', 'out', 'contacts'),
    ],
  };
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  assert.equal(run.nodes.f.status, 'ok', JSON.stringify(run.nodes.f));
  assert.deepEqual(run.nodes.f.warnings, ['1 link point to a contact that is not in the contacts.']);
  const rows = run.nodes.out.output!.rows;
  const antoine = rows.find((row) => row.name === 'Antoine Durand')!;
  assert.deepEqual(antoine.links, { Friends: ['#2', '#3'], Contacts: ['c:c1', 'c:c2'] });
  assert.deepEqual(rows.find((row) => row.name === 'Paul Martin')!.links, { Friends: [], Contacts: ['c:c3'] });

  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Users with dimensions', document }, 201);
  const live = await call<{ rows: Array<Record<string, unknown>>; pool: Record<string, Record<string, unknown>> }>(`/graphs/${graph.id}/outputs/out/rows`);
  assert.equal(live.pool['c:c1'].name, 'Plombier');
  assert.deepEqual(live.pool['c:c1'].phones, ['+33 6 00 00 00 01']);

  const applied = await call<{ created: number; notes?: string[] }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.equal(applied.created, 3);
  assert.deepEqual(applied.notes, ["3 links to contacts of another set stay browsable in the graph's live book only."]);
  const { listContacts } = await import('../src/modules/contacts/contacts.service');
  const synced = listContacts(environmentId).filter((contact) => contact.tags.includes('Dims'));
  const byName = new Map(synced.map((contact) => [contact.name, contact]));
  assert.deepEqual(byName.get('Antoine Durand')!.relations.map((relation) => [byName.get('Marie Curie')!.id === relation.contactId || byName.get('Paul Martin')!.id === relation.contactId, relation.label]),
    [[true, 'Friends'], [true, 'Friends']]);
  assert.equal(synced.length, 3, 'contacts of another set are not synced into the book');
});


test('local folders outside Assets: administrators only, never system folders', async () => {
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-public-avatars-')));
  writeFileSync(path.join(outside, 'u1.png'), 'png');
  try {
    await call('/connections/local', 'POST', { name: 'Public avatars', path: outside }, 403);
    await call('/connections/local/test', 'POST', { path: outside }, 403);
    assert.deepEqual(await call('/connections/local/test', 'POST', { path: `${outside}/` }, 200, true), { path: outside, entries: 1 });
    const created = await call<{ id: string; path: string }>('/connections/local', 'POST', { name: 'Public avatars', path: `${outside}/` }, 201, true);
    assert.equal(created.path, outside);
    for (const system of ['/', '/etc', '/proc/self']) await call('/connections/local', 'POST', { name: 'System', path: system }, 403, true);
    await call('/connections/local', 'POST', { name: 'Relative', path: '../..' }, 400, true);
    // A manager can still rename it, not move it elsewhere outside the root.
    await call(`/connections/local/${created.id}`, 'PATCH', { name: 'Avatars (public)' });
    await call(`/connections/local/${created.id}`, 'PATCH', { path: tmpdir() }, 403);

    const run = await call<RunResult>('/graphs/run', 'POST', { document: {
      nodes: [node('folder', 'source.folder', { folderId: created.id }), node('list', 'files.list')],
      edges: [wire('folder', 'folder', 'list', 'folder')],
    } });
    assert.equal(run.nodes.list.status, 'ok', run.nodes.list.error);
    assert.deepEqual(run.nodes.list.output!.rows.map((row) => row.name), ['u1.png']);
    const typed = await call<RunResult>('/graphs/run', 'POST', { document: { nodes: [node('folder', 'source.folder', { path: outside })], edges: [] } });
    assert.equal(typed.nodes.folder.status, 'ok', 'a typed path may be a registered folder');
    for (const refused of [tmpdir(), '/var/www', '/etc', '~', '/root/.ssh']) {
      const other = await call<RunResult>('/graphs/run', 'POST', { document: { nodes: [node('folder', 'source.folder', { path: refused })], edges: [] } });
      assert.equal(other.nodes.folder.status, 'error', `${refused} is not reachable`);
    }
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test('orders: PrestaShop-style CSV and Shopify-style JSON → bind order → sync into Orders', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const orders = await import('../src/modules/orders/orders.service');
  const prestashop = [
    'id_order;reference;date_add;current_state;email;total_paid_tax_incl;total_shipping_tax_incl;product_name;product_quantity;unit_price_tax_incl',
    '101;XKBKNABJK;2026-12-01 10:00:00;2;jeanne@example.test;54,90;4,90;Mug, Poster;2, 1;10, 30',
    '102;OHSATSERP;2026-12-02 11:30:00;6;paul@example.test;20;0;Mug;1;20',
  ].join('\n');
  const fileId = interfaces.upload(environmentId, '/', [{ originalname: 'ps_orders.csv', size: prestashop.length, buffer: Buffer.from(prestashop) } as Express.Multer.File])[0].id;
  const document = {
    nodes: [
      node('csv', 'source.csv', { fileId }),
      node('bind', 'bind.order', { bindings: {
        lineNames: { mode: 'column', column: 'product_name' },
        lineQuantities: { mode: 'column', column: 'product_quantity' },
        linePrices: { mode: 'column', column: 'unit_price_tax_incl' },
      } }),
      node('out', 'output.orders', { channel: 'PrestaShop', statusPolicy: 'local' }),
    ],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'orders', 'out', 'orders')],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Shop', document }, 201);
  assert.deepEqual(await call(`/graphs/${graph.id}/outputs/out/apply`, 'POST'), { kind: 'orders', created: 2, updated: 0, failed: [] });
  let list = orders.listOrders(environmentId, { channel: 'PrestaShop' }).orders;
  const first = orders.getOrder(environmentId, list.find((order) => order.reference === 'XKBKNABJK')!.id);
  assert.deepEqual([first.status, first.paymentStatus, first.total, first.shippingTotal, first.customerEmail, first.currency], ['confirmed', 'paid', 54.9, 4.9, 'jeanne@example.test', 'EUR']);
  assert.deepEqual(first.lines.map((line) => [line.name, line.quantity, line.unitPrice, line.total]), [['Mug', 2, 10, 20], ['Poster', 1, 30, 30]]);
  assert.equal(list.find((order) => order.reference === 'OHSATSERP')!.status, 'cancelled');

  // Statuses managed in Orders survive the next sync; the rest follows the shop.
  orders.setStatus(environmentId, 'Alice', first.id, { status: 'shipped' });
  const again = await call<{ created: number; updated: number }>(`/graphs/${graph.id}/outputs/out/apply`, 'POST');
  assert.deepEqual([again.created, again.updated], [0, 2]);
  assert.equal(orders.getOrder(environmentId, first.id).status, 'shipped');
  assert.equal(orders.listOrders(environmentId).total, 2);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('shop.example.test')) {
      return new Response(JSON.stringify({ orders: [{
        id: 5001, name: '#1001', created_at: '2026-12-10T09:00:00Z', financial_status: 'paid', fulfillment_status: 'fulfilled',
        currency: 'USD', email: 'ann@example.test', total_price: '118.00', subtotal_price: '100.00', total_tax: '8.00',
        customer: { first_name: 'Ann', last_name: 'Lee' },
        shipping_address: { first_name: 'Ann', last_name: 'Lee', address1: '1 Main St', zip: '10001', city: 'New York', country: 'United States', phone: '+1 212 555 0100' },
        line_items: [{ title: 'Hoodie', sku: 'HD-1', quantity: 2, price: '50.00' }],
      }] }), { headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(input, init);
  };
  try {
    const shopify = {
      nodes: [
        node('request', 'source.http', { url: 'https://shop.example.test/admin/api/orders.json', method: 'GET', timeout: 12000, cacheTtl: 0 }),
        node('json', 'transform.parse-json', { column: 'body', path: 'orders' }),
        node('bind', 'bind.order', { bindings: { customerName: { mode: 'template', template: '{customer.first_name} {customer.last_name}' } } }),
        node('out', 'output.orders', { channel: 'Shopify' }),
      ],
      edges: [wire('request', 'rows', 'json', 'rows'), wire('json', 'rows', 'bind', 'rows'), wire('bind', 'orders', 'out', 'orders')],
    };
    const shop = await call<{ id: string }>('/graphs', 'POST', { name: 'Shopify', document: shopify }, 201);
    assert.deepEqual(await call(`/graphs/${shop.id}/outputs/out/apply`, 'POST'), { kind: 'orders', created: 1, updated: 0, failed: [] });
  } finally {
    globalThis.fetch = originalFetch;
  }
  list = orders.listOrders(environmentId, { channel: 'Shopify' }).orders;
  const ann = orders.getOrder(environmentId, list[0].id);
  assert.deepEqual([ann.reference, ann.status, ann.paymentStatus, ann.currency, ann.total, ann.subtotal, ann.taxTotal, ann.customerName, ann.customerPhone],
    ['#1001', 'shipped', 'paid', 'USD', 118, 100, 8, 'Ann Lee', '+1 212 555 0100']);
  assert.equal(ann.shippingAddress, 'Ann Lee\n1 Main St\n10001 New York\nUnited States');
  assert.deepEqual(ann.lines.map((line) => [line.name, line.sku, line.quantity, line.total]), [['Hoodie', 'HD-1', 2, 100]]);
  const stats = orders.orderStats(environmentId);
  assert.deepEqual(stats.revenue.map((entry) => [entry.currency, entry.total, entry.orders]), [['EUR', 54.9, 1], ['USD', 118, 1]]);
});

test('migration: each Orders output gets the products node of its store as catalog', async () => {
  const { wireOrderCatalogs } = await import('../src/modules/graphs/graphs.store');
  const edge = (from: string, fromPin: string, to: string, toPin: string) => ({ id: `${from}-${to}-${toPin}`, from, fromPin, to, toPin });
  const migrated = wireOrderCatalogs({
    nodes: [node('a', 'source.prestashop'), node('b', 'source.prestashop'), node('ordersA', 'prestashop.orders'), node('ordersB', 'prestashop.orders'),
      node('productsA', 'prestashop.products'), node('productsB', 'prestashop.products'), node('outA', 'output.orders'), node('outB', 'output.orders')],
    edges: [edge('a', 'shop', 'ordersA', 'shop'), edge('b', 'shop', 'ordersB', 'shop'), edge('a', 'shop', 'productsA', 'shop'), edge('b', 'shop', 'productsB', 'shop'),
      edge('ordersA', 'ready', 'outA', 'orders'), edge('ordersB', 'ready', 'outB', 'orders')],
  });
  assert.deepEqual(migrated?.edges.filter((item) => item.toPin === 'products').map((item) => [item.from, item.fromPin, item.to]),
    [['productsA', 'ready', 'outA'], ['productsB', 'ready', 'outB']]);
  assert.equal(wireOrderCatalogs(migrated!), null, 'outputs that have a catalog are left alone');
  assert.equal(wireOrderCatalogs({ nodes: [node('out', 'output.orders')], edges: [] }), null, 'no products node: nothing to wire');
  const sql = wireOrderCatalogs({ nodes: [node('db', 'source.database'), node('out', 'output.orders'), node('p', 'shopify.products')], edges: [edge('db', 'db', 'out', 'orders')] });
  assert.deepEqual(sql?.edges.at(-1), { id: 'p-catalog', from: 'p', fromPin: 'ready', to: 'out', toPin: 'products' }, 'the only products node, whatever the store');
});

test('migration: a 3D model wired beside Orbits outputs moves in front of each', async () => {
  const { modelsInSeries } = await import('../src/modules/graphs/graphs.store');
  assert.equal(modelsInSeries({ nodes: [node('out', 'output.orbits')], edges: [] }), null);
  const migrated = modelsInSeries({
    nodes: [node('bind', 'bind.orbit'), node('model', 'source.model', { asset: 'a.glb', size: 64, scale: 1 }), node('out', 'output.orbits'), node('out2', 'output.orbits')],
    edges: [wire('bind', 'orbits', 'out', 'orbits'), wire('bind', 'orbits', 'out2', 'orbits'), wire('model', 'model', 'out', 'model'), wire('model', 'model', 'out2', 'model')],
  })!;
  assert.deepEqual(migrated.edges.map((edge) => `${edge.from}.${edge.fromPin}>${edge.to}.${edge.toPin}`).sort(),
    ['bind.orbits>model-out2.orbits', 'bind.orbits>model.orbits', 'model-out2.orbits>out2.orbits', 'model.orbits>out.orbits']);
  assert.deepEqual(migrated.nodes.find((item) => item.id === 'model')?.config, { asset: 'a.glb', size: 64, scale: 1, where: { match: 'all', conditions: [] } });
});

test('a streamed run reports every node in order, and where it blocks', async () => {
  const headers = {
    Authorization: `Bearer ${jwt.sign({ username: 'Alice', is_admin: false }, secret)}`,
    'X-Environment-Id': environmentId, 'Content-Type': 'application/json', Accept: 'text/event-stream',
  };
  const post = (document: unknown) => fetch(`${origin}/graphs/run`, { method: 'POST', headers, body: JSON.stringify({ document }) });
  const document = {
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('sort', 'transform.sort', {}), node('join', 'transform.join', { leftKey: 'nope', rightKey: 'nope' }), node('table', 'output.table')],
    edges: [wire('csv', 'rows', 'sort', 'rows'), wire('sort', 'rows', 'join', 'left'), wire('sort', 'rows', 'join', 'right'), wire('join', 'rows', 'table', 'rows')],
  };
  const response = await post(document);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
  const events = (await response.text()).trim().split('\n\n').map((block) => {
    const [event, data] = block.split('\n');
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) as { id?: string; result?: { status: string } } };
  });
  assert.deepEqual(events.map(({ event, data }) => [event, data.id, data.result?.status].filter(Boolean).join(' ')), [
    'start csv', 'progress csv', 'result csv ok', 'start sort', 'result sort ok', 'start join', 'result join error', 'result table idle', 'done',
  ]);
  const loop = await post({ nodes: document.nodes.slice(1, 2), edges: [wire('sort', 'rows', 'sort', 'rows')] });
  assert.ok(loop.status >= 400, 'a loop is refused before the stream opens');
});

test('an aborted run stops at its next node', async () => {
  const { runGraph } = await import('../src/modules/graphs/graphs.engine');
  const abort = new AbortController();
  const result = await runGraph({
    nodes: [node('csv', 'source.csv', { fileId: csvId }), node('sort', 'transform.sort')], edges: [wire('csv', 'rows', 'sort', 'rows')],
  }, { environmentId, apps: null }, undefined, { signal: abort.signal, onResult: () => abort.abort() });
  assert.deepEqual(Object.keys(result.nodes), ['csv']);
});

test('measurable loads report their progress: CSV files and downloads of a known size', async () => {
  const { readBody, readCsvFile } = await import('../src/modules/graphs/graphs.engine');
  const file = path.join(temporaryDirectory, 'large.csv');
  const line = `1;${'é'.repeat(500)}\n`;
  writeFileSync(file, `id;text\n${line.repeat(5000)}`);
  const read: number[] = [];
  assert.equal((await readCsvFile(file, 10_000, (fraction) => read.push(fraction))).length, 5000);
  assert.ok(read.length > 2, 'told piece by piece');
  assert.deepEqual(read, [...read].sort((a, b) => a - b));
  assert.ok(Math.abs(read.at(-1)! - 1) < 0.001, 'ends at the end of the file');
  const capped: number[] = [];
  await readCsvFile(file, 2000, (fraction) => capped.push(fraction));
  assert.ok(capped[0] > read[0], 'a row limit counts too');

  const body = () => new ReadableStream({ start(stream) { for (const part of ['ab', 'cd']) stream.enqueue(new TextEncoder().encode(part)); stream.close(); } });
  const loaded: number[] = [];
  assert.equal((await readBody(new Response(body(), { headers: { 'content-length': '4' } }), (fraction) => loaded.push(fraction))).toString(), 'abcd');
  assert.deepEqual(loaded, [0.5, 1]);
  assert.equal((await readBody(new Response(body()), () => assert.fail('no size, no progress'))).toString(), 'abcd');
});

test('globe layers: a dated grid from CSV, served encoded with its style, rain and wind', async () => {
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const lines = ['time (UTC),latitude (degrees_north),longitude (degrees_east),rate,ugrd10m (m s-1),vgrd10m (m s-1)'];
  // 0–360 longitudes, latitudes from north to south, as weather servers give them; one missing value.
  for (const [step, time] of ['2026-12-23T00:00:00Z', '2026-12-23T06:00:00Z'].entries()) {
    for (const latitude of [90, 0, -90]) for (const longitude of [0, 90, 180, 270]) {
      const missing = step === 1 && latitude === 0 && longitude === 90;
      lines.push([time, latitude, longitude, missing ? 'NaN' : step === 0 && latitude === 0 && longitude === 270 ? 0.002 : 0, 3, 4].join(','));
    }
  }
  const text = lines.join('\n');
  const gridId = interfaces.upload(environmentId, '/', [{ originalname: 'grid.csv', size: text.length, buffer: Buffer.from(text) } as Express.Multer.File])[0].id;
  const document = {
    nodes: [
      node('csv', 'source.csv', { fileId: gridId }),
      node('rain', 'bind.layer', { multiply: 3600, bindings: { value: { mode: 'column', column: 'rate' }, u: { mode: 'none' }, v: { mode: 'none' } } }),
      node('wind', 'bind.layer', { bindings: {} }),
      node('rainOut', 'output.layers', { gradient: 'custom', colors: '#000088, #ffffff', max: 10, unit: 'mm/h' }),
      node('windOut', 'output.layers', { display: 'vectors', gradient: 'wind' }),
    ],
    edges: [wire('csv', 'rows', 'rain', 'rows'), wire('csv', 'rows', 'wind', 'rows'), wire('rain', 'layers', 'rainOut', 'layers'), wire('wind', 'layers', 'windOut', 'layers')],
  };
  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Weather', document }, 201);
  assert.equal((await call<{ graphId: string }[]>('/graphs/layer-sources')).filter((source) => source.graphId === graph.id).length, 2);

  type Payload = { style: Record<string, unknown>; grid: Record<string, unknown>; times: string[]; vectors: boolean; scale: number; frames: string[]; warnings: string[] };
  const decode = (payload: Payload, frame: number) => {
    const bytes = Buffer.from(payload.frames[frame], 'base64');
    return Array.from({ length: bytes.length / 2 }, (_, index) => bytes.readInt16LE(index * 2)).map((value) => value === -32768 ? null : value * payload.scale);
  };
  const rain = await call<Payload>(`/graphs/${graph.id}/outputs/rainOut/layer`);
  assert.deepEqual(rain.grid, { west: -180, south: -90, dx: 90, dy: 90, nx: 4, ny: 3, wraps: true });
  assert.deepEqual(rain.times, ['2026-12-23T00:00:00.000Z', '2026-12-23T06:00:00.000Z']);
  assert.deepEqual(rain.style, { display: 'heatmap', colors: ['#000088', '#ffffff'], min: 0, max: 10, unit: 'mm/h', opacity: 0.8, fade: true, density: 2 });
  // 270° east is -90°: second column, on the equator (second row from the south).
  assert.ok(Math.abs(decode(rain, 0)[5]! - 7.2) < 0.001);
  assert.equal(decode(rain, 1)[7], null, 'a missing value stays a hole');
  assert.ok(rain.warnings.some((warning) => warning.includes('without a value')));

  const wind = await call<Payload>(`/graphs/${graph.id}/outputs/windOut/layer`);
  assert.equal(wind.vectors, true);
  assert.equal(decode(wind, 0).length, 24);
  assert.ok(Math.abs(decode(wind, 0)[0]! - 3) < 0.001 && Math.abs(decode(wind, 0)[12]! - 4) < 0.001, 'u of every cell, then v');
  await call(`/graphs/${graph.id}/outputs/csv/layer`, 'GET', undefined, 404);

  // What Globe could not draw is told in the editor.
  const broken = await call<RunResult>('/graphs/run', 'POST', { document: { ...document, nodes: document.nodes.map((item) =>
    item.id === 'rainOut' ? { ...item, config: { display: 'vectors' } } : item.id === 'windOut' ? { ...item, config: { gradient: 'custom', colors: 'red' } } : item) } });
  assert.match(broken.nodes.rainOut.error!, /Arrows need a direction/);
  assert.match(broken.nodes.windOut.error!, /2 to 12 colors/);
});

test('globe layers: weather directions, scattered points and layers without dates', async () => {
  const { bindLayer, buildLayer } = await import('../src/modules/graphs/graphs.layers');
  const reader = (fields: string[]) => ({ has: (field: string) => fields.includes(field), read: (field: string, row: Record<string, unknown>) => row[field] });
  // A west wind (from 270°) blows eastward.
  const [west] = bindLayer({}, [{ latitude: 0, longitude: 359, speed: 10, direction: 270 }], reader(['latitude', 'longitude', 'speed', 'direction']), []);
  assert.ok(Math.abs((west.u as number) - 10) < 1e-9 && Math.abs(west.v as number) < 1e-9);
  assert.equal(west.longitude, -1);
  assert.throws(() => bindLayer({}, [], reader(['latitude', 'longitude']), []), /Bind the Value field/);

  const point = (latitude: number, longitude: number) => ({ time: null, latitude, longitude, value: 1, u: null, v: null });
  const still = buildLayer([point(10, 5), point(10, 5.33), point(11, 5.67), point(11, 6)]);
  assert.deepEqual([still.times, still.frames.length, still.grid.nx, still.grid.ny, still.grid.wraps], [[], 1, 4, 2, false]);
  assert.throws(() => buildLayer([point(10, 5), point(11, 6), point(12, 6.4), point(13, 9)]), /regular grid/);
  assert.throws(() => buildLayer([point(10, 5), point(10, 6)]), /same latitude/);
});

test('zones, texts, notes and automatic layout are saved with the graph; the run ignores them', async () => {
  const annotations = [
    { id: 'z', type: 'zone', x: 0.4, y: 0, width: 400, height: 300, color: 'green', title: 'Import', text: 'Reads the CSV' },
    { id: 't', type: 'text', x: 0, y: -80, width: 400, height: 40, color: 'gray', text: ' Two\nlines ', size: 'title' },
    { id: 'n', type: 'note', x: 500, y: 0, width: 240, height: 96, color: 'pink', text: '', fontSize: 14, bold: true },
    { id: 'l', type: 'line', x: 0, y: 400, width: 300, height: 0, color: 'red', text: '', stroke: 'dashed', thickness: 4, flip: true },
    { id: 'v', type: 'zone', x: 0, y: 500, width: 300, height: 200, color: 'blue', title: '', text: '', direction: 'vertical' },
  ];
  const document = { nodes: [{ id: 'csv', kind: 'source.csv', x: 20, y: 60, config: { fileId: csvId } }], edges: [], annotations, autoLayout: true };
  const created = await call<{ id: string }>('/graphs', 'POST', { name: 'Documented', document }, 201);
  const saved = (await call<{ document: Record<string, unknown> }>(`/graphs/${created.id}`)).document;
  assert.deepEqual(saved.annotations, [{ ...annotations[0], x: 0 }, annotations[1], { ...annotations[2], color: 'gray' }, annotations[3], annotations[4]]);
  assert.equal(saved.autoLayout, true);
  const run = await call<{ nodes: Record<string, { status: string }> }>('/graphs/run', 'POST', { document });
  assert.deepEqual(Object.keys(run.nodes), ['csv']);
  assert.equal(run.nodes.csv.status, 'ok');
  for (const bad of [[{ ...annotations[0], type: 'image' }], [annotations[0], annotations[0]], [{ ...annotations[0], width: 0 }], [{ ...annotations[0], text: 'x'.repeat(4001) }], 'no']) {
    await call('/graphs', 'POST', { name: 'Bad', document: { ...document, annotations: bad } }, 400);
  }
  const plain = await call<{ id: string; document: object }>('/graphs', 'POST', { name: 'Plain', document: { nodes: [], edges: [], annotations: [] } }, 201);
  assert.deepEqual(plain.document, { nodes: [], edges: [] });
  for (const id of [created.id, plain.id]) await call(`/graphs/${id}`, 'DELETE');
});
