import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

/** A flight recorded in a CSV file, through a graph, down to what Globe plays: the repository's own sample. */
const originalCwd = process.cwd();
const samples = path.resolve(__dirname, '../../frontend/public/samples');
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-trajectories-'));
process.chdir(temporaryDirectory);
let server: Server;
let origin: string;
let closeDb: () => void;
let environmentId: string;
let headers: Record<string, string>;

before(async () => {
  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  const { environmentAssets } = await import('../src/modules/files/files.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  environments.getPrimaryEnvironmentId();
  await createUser('pilot', 'password', 'none');
  environmentId = environments.createEnvironment({ username: 'pilot', is_admin: false }, { name: 'home', apps: null, description: '', color: '#3b82f6', banner: null }).id;
  headers = { authorization: `Bearer ${jwt.sign({ username: 'pilot', is_admin: false }, config.jwt.secret)}`, 'x-environment-id': environmentId };
  const models = path.join(await environmentAssets(environmentId), 'models');
  assert.ok(models.startsWith(temporaryDirectory), 'the test writes in its own folder');
  mkdirSync(models, { recursive: true });
  copyFileSync(path.join(samples, 'models/drone.glb'), path.join(models, 'drone.glb'));
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function call<T>(url: string, body?: unknown, expected = body ? 201 : 200): Promise<T> {
  const response = await fetch(`${origin}/api${url}`, { method: body ? 'POST' : 'GET', headers: { ...headers, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const payload = await response.json() as { data: T; error?: string };
  assert.equal(response.status, expected, payload.error);
  return payload.data;
}
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, config });
const wire = (from: string, fromPin: string, to: string, toPin: string) => ({ id: `${from}-${to}`, from, fromPin, to, toPin });
type Trajectory = { key: string; label: string; category: string; start: string | null; durationSeconds: number; distanceKm: number; maxAltitudeM: number; positions: number; path: number[][]; loop: boolean; model?: string; modelHeading?: number };

test('the sample flight: CSV → trajectory → 3D model → Globe', async () => {
  const { upload } = await import('../src/modules/interfaces/interfaces.service');
  const [file] = upload(environmentId, '/', [{ originalname: 'drone_flight.csv', buffer: readFileSync(path.join(samples, 'tables/drone_flight.csv')) } as Express.Multer.File]);
  const document = (playback: string) => ({
    nodes: [node('csv', 'source.csv', { fileId: file.id }), node('bind', 'bind.trajectory'),
      node('model', 'trajectories.model', { asset: 'models/drone.glb', heading: 180 }), node('out', 'output.trajectories', { playback })],
    edges: [wire('csv', 'rows', 'bind', 'rows'), wire('bind', 'trajectories', 'model', 'trajectories'), wire('model', 'trajectories', 'out', 'trajectories')],
  });
  const graph = await call<{ id: string }>('/graphs', { name: 'Drone', document: document('loop') });
  assert.deepEqual(await call('/graphs/trajectory-sources'), [{ graphId: graph.id, nodeId: 'out', name: 'Drone' }]);
  const page = await call<{ rows: Trajectory[]; models: Record<string, string>; warnings: string[] }>(`/graphs/${graph.id}/outputs/out/trajectories`);
  assert.deepEqual(page.warnings, []);
  const [flight] = page.rows;
  assert.equal(page.rows.length, 1);
  assert.deepEqual([flight.key, flight.label, flight.category, flight.start, flight.durationSeconds, flight.maxAltitudeM, flight.positions, flight.loop, flight.model, flight.modelHeading],
    ['REAPER-01', 'MQ-9 Reaper', 'Drone', '2026-01-15T14:00:00.000Z', 3600, 12000, 181, true, 'models/drone.glb', 180]);
  assert.deepEqual(flight.path[0], [0, 43.05, 8.3192, 12000]);
  assert.ok(flight.distanceKm > 185 && flight.distanceKm < 192);
  assert.equal((await fetch(origin + page.models['models/drone.glb'])).status, 200, 'the model downloads from its link');

  const recorded = await call<{ id: string }>('/graphs', { name: 'Recorded', document: document('recorded') });
  assert.equal((await call<{ rows: Trajectory[] }>(`/graphs/${recorded.id}/outputs/out/trajectories`)).rows[0].loop, false);
  await call(`/graphs/${graph.id}/outputs/bind/trajectories`, undefined, 404);
});

test('several flights, any order, dates or elapsed seconds, feet, and rows left out with a reason', async () => {
  const { bindTrajectories } = await import('../src/modules/graphs/graphs.trajectories');
  const bind = (rows: Record<string, unknown>[], config = {}) => {
    const warnings: string[] = [];
    const result = bindTrajectories(config, rows, { has: () => true, read: (field, row) => row[field] }, warnings) as unknown as Trajectory[];
    return { result, warnings };
  };
  const { result, warnings } = bind([
    { key: 'b', time: 10, latitude: 1, longitude: 1, altitude: 100 }, { key: 'b', time: 0, latitude: 0, longitude: 1, altitude: 0 },
    { key: 'a', time: '2026-01-01 10:00:00', latitude: '45,5', longitude: 5 }, { key: 'a', time: 1767261660, latitude: 46, longitude: 5 },
    { key: 'a', time: 'soon', latitude: 46, longitude: 5 }, { key: 'a', time: 5, latitude: 46, longitude: 5 }, { key: 'c', time: 0, latitude: 1, longitude: 1 },
  ], { altitudeUnit: 'ft' });
  assert.deepEqual(result.map((row) => [row.key, row.start, row.durationSeconds, row.path]), [
    ['b', null, 10, [[0, 0, 1, 0], [10, 1, 1, 30.5]]],
    ['a', '2026-01-01T10:00:00.000Z', 60, [[0, 45.5, 5, 0], [60, 46, 5, 0]]],
  ]);
  assert.equal(warnings.length, 3);
  assert.deepEqual(bind([{ time: 0, latitude: 0, longitude: 0 }, { time: 1, latitude: 0, longitude: 1 }]).result.map((row) => row.label), ['Trajectory']);
  assert.throws(() => bind([], { altitudeUnit: 'miles' }), /Unknown unit/);
});
