import http from 'http';
import { existsSync } from 'fs';
import path from 'path';

/**
 * Read-only view of Docker containers, through the Engine API on its unix socket (no docker binary needed).
 * Podman's Docker-compatible socket works too. Nothing is started: no socket, no widget.
 */

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  /** running, exited, paused, restarting, created, dead… */
  state: string;
  /** Docker's own summary, e.g. "Up 3 hours (healthy)". */
  status: string;
  createdAt: number;
  project: string | null;
  ports: string[];
  cpu: number | null;
  memory: number | null;
  memoryLimit: number | null;
}

export type DockerStatus =
  | { available: true; containers: DockerContainer[] }
  | { available: false; reason: 'not-installed' | 'not-running' | 'error'; message?: string };

const REQUEST_TIMEOUT = 5_000;
const MAX_STATS = 40;

export function dockerSocketCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const candidates: string[] = [];
  if (env.DOCKER_HOST?.startsWith('unix://')) candidates.push(env.DOCKER_HOST.slice('unix://'.length));
  candidates.push('/var/run/docker.sock', '/run/docker.sock');
  if (env.XDG_RUNTIME_DIR) candidates.push(path.join(env.XDG_RUNTIME_DIR, 'docker.sock'), path.join(env.XDG_RUNTIME_DIR, 'podman', 'podman.sock'));
  candidates.push('/run/podman/podman.sock');
  return candidates;
}

function request<T>(socketPath: string, urlPath: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = http.get({ socketPath, path: urlPath, timeout: REQUEST_TIMEOUT, headers: { Host: 'docker' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode ?? 500) >= 400) return reject(new Error(`Docker answered ${res.statusCode}: ${body.slice(0, 200)}`));
        try {
          resolve(JSON.parse(body) as T);
        } catch {
          reject(new Error('Docker sent an unreadable answer.'));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Docker did not answer in time.')));
    req.on('error', reject);
  });
}

interface RawContainer {
  Id: string;
  Names?: string[];
  Image?: string;
  State?: string;
  Status?: string;
  Created?: number;
  Labels?: Record<string, string>;
  Ports?: Array<{ IP?: string; PrivatePort: number; PublicPort?: number; Type?: string }>;
}

interface RawStats {
  cpu_stats?: { cpu_usage?: { total_usage?: number; percpu_usage?: number[] }; system_cpu_usage?: number; online_cpus?: number };
  precpu_stats?: { cpu_usage?: { total_usage?: number }; system_cpu_usage?: number };
  memory_stats?: { usage?: number; limit?: number; stats?: Record<string, number> };
}

/** Same formulas as `docker stats`: CPU over all cores (can pass 100 %), memory without the page cache. */
export function computeStats(raw: RawStats): { cpu: number | null; memory: number | null; memoryLimit: number | null } {
  const cpuDelta = (raw.cpu_stats?.cpu_usage?.total_usage ?? 0) - (raw.precpu_stats?.cpu_usage?.total_usage ?? 0);
  const systemDelta = (raw.cpu_stats?.system_cpu_usage ?? 0) - (raw.precpu_stats?.system_cpu_usage ?? 0);
  const cores = raw.cpu_stats?.online_cpus || raw.cpu_stats?.cpu_usage?.percpu_usage?.length || 1;
  const cpu = systemDelta > 0 && cpuDelta >= 0 ? (cpuDelta / systemDelta) * cores * 100 : null;
  const usage = raw.memory_stats?.usage;
  const cache = raw.memory_stats?.stats?.inactive_file ?? raw.memory_stats?.stats?.total_inactive_file ?? raw.memory_stats?.stats?.cache ?? 0;
  return {
    cpu,
    memory: typeof usage === 'number' ? Math.max(0, usage - cache) : null,
    memoryLimit: raw.memory_stats?.limit ?? null,
  };
}

export function mapContainer(raw: RawContainer): DockerContainer {
  const ports = [...new Set((raw.Ports ?? []).filter((port) => port.PublicPort).map((port) => `${port.PublicPort}→${port.PrivatePort}/${port.Type ?? 'tcp'}`))];
  return {
    id: raw.Id.slice(0, 12),
    name: (raw.Names?.[0] ?? raw.Id.slice(0, 12)).replace(/^\//, ''),
    image: raw.Image ?? '',
    state: raw.State ?? 'unknown',
    status: raw.Status ?? '',
    createdAt: (raw.Created ?? 0) * 1000,
    project: raw.Labels?.['com.docker.compose.project'] ?? null,
    ports,
    cpu: null,
    memory: null,
    memoryLimit: null,
  };
}

async function readStatus(socketPath: string): Promise<DockerStatus> {
  let raw: RawContainer[];
  try {
    raw = await request<RawContainer[]>(socketPath, '/containers/json?all=1');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ECONNREFUSED' || code === 'ENOENT') return { available: false, reason: 'not-running' };
    if (code === 'EACCES') return { available: false, reason: 'error', message: `No permission on ${socketPath}: add the server user to the docker group.` };
    return { available: false, reason: 'error', message: error instanceof Error ? error.message : 'Docker did not answer.' };
  }
  const containers = raw.map((entry) => ({ raw: entry, container: mapContainer(entry) }));
  // stream=false waits for two samples (about 1 s), so all running containers are measured at once.
  await Promise.all(containers.filter(({ container }) => container.state === 'running').slice(0, MAX_STATS).map(async ({ raw: entry, container }) => {
    const stats = await request<RawStats>(socketPath, `/containers/${entry.Id}/stats?stream=false`).catch(() => null);
    if (stats) Object.assign(container, computeStats(stats));
  }));
  const order = (state: string) => (state === 'running' ? 0 : state === 'restarting' || state === 'paused' ? 1 : 2);
  return {
    available: true,
    containers: containers.map(({ container }) => container)
      .sort((a, b) => order(a.state) - order(b.state) || (a.project ?? '').localeCompare(b.project ?? '') || a.name.localeCompare(b.name)),
  };
}

let inflight: Promise<DockerStatus> | null = null;

/** One read at a time, shared by every open overview. */
export function getDockerStatus(): Promise<DockerStatus> {
  const socketPath = dockerSocketCandidates().find((candidate) => existsSync(candidate));
  if (!socketPath) return Promise.resolve({ available: false, reason: 'not-installed' });
  inflight ??= readStatus(socketPath).finally(() => { inflight = null; });
  return inflight;
}
