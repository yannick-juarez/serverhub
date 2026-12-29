import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { computeStats, dockerSocketCandidates, getDockerStatus } from '../src/modules/monitoring/docker.service';

test('computes cpu and memory like docker stats', () => {
  const stats = computeStats({
    cpu_stats: { cpu_usage: { total_usage: 3_000 }, system_cpu_usage: 20_000, online_cpus: 4 },
    precpu_stats: { cpu_usage: { total_usage: 1_000 }, system_cpu_usage: 10_000 },
    memory_stats: { usage: 1_000, limit: 8_000, stats: { inactive_file: 200 } },
  });
  assert.deepEqual(stats, { cpu: 80, memory: 800, memoryLimit: 8_000 });
  assert.equal(computeStats({}).cpu, null);
});

test('reads containers and stats from the engine socket', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'docker-test-'));
  const socket = path.join(dir, 'docker.sock');
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/containers/json?all=1') {
      res.end(JSON.stringify([
        { Id: 'b'.repeat(64), Names: ['/old-job'], Image: 'alpine', State: 'exited', Status: 'Exited (0) 2 days ago', Created: 10 },
        { Id: 'a'.repeat(64), Names: ['/web'], Image: 'nginx:1.27', State: 'running', Status: 'Up 3 hours', Created: 20,
          Labels: { 'com.docker.compose.project': 'site' }, Ports: [{ PrivatePort: 80, PublicPort: 8080, Type: 'tcp' }, { PrivatePort: 80, PublicPort: 8080, Type: 'tcp', IP: '::' }] },
      ]));
    } else if (req.url === `/containers/${'a'.repeat(64)}/stats?stream=false`) {
      res.end(JSON.stringify({
        cpu_stats: { cpu_usage: { total_usage: 200 }, system_cpu_usage: 1_000, online_cpus: 2 },
        precpu_stats: { cpu_usage: { total_usage: 100 }, system_cpu_usage: 500 },
        memory_stats: { usage: 5_000, limit: 10_000, stats: { inactive_file: 1_000 } },
      }));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  const previous = process.env.DOCKER_HOST;
  process.env.DOCKER_HOST = `unix://${socket}`;
  try {
    const status = await getDockerStatus();
    assert.equal(status.available, true);
    if (!status.available) return;
    assert.deepEqual(status.containers.map((c) => c.name), ['web', 'old-job']);
    const [web, old] = status.containers;
    assert.equal(web.id, 'a'.repeat(12));
    assert.equal(web.project, 'site');
    assert.deepEqual(web.ports, ['8080→80/tcp']);
    assert.equal(web.cpu, 40);
    assert.equal(web.memory, 4_000);
    assert.equal(old.cpu, null);
  } finally {
    process.env.DOCKER_HOST = previous;
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a socket nobody listens on is "not running"; no socket hides docker', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'docker-test-'));
  const previous = process.env.DOCKER_HOST;
  try {
    const stale = path.join(dir, 'stale.sock');
    writeFileSync(stale, '');
    process.env.DOCKER_HOST = `unix://${stale}`;
    const status = await getDockerStatus();
    assert.equal(status.available, false);
    // Only meaningful where no real Docker socket exists.
    process.env.DOCKER_HOST = `unix://${path.join(dir, 'missing.sock')}`;
    if (!dockerSocketCandidates().some((candidate) => existsSync(candidate))) {
      assert.deepEqual(await getDockerStatus(), { available: false, reason: 'not-installed' });
    }
  } finally {
    process.env.DOCKER_HOST = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
