import { execFile } from 'child_process';
import { existsSync, promises as fs, readdirSync } from 'fs';
import os from 'os';
import path from 'path';

/**
 * Read-only view of the PM2 process manager, when one runs on the server.
 * Never starts PM2: `pm2 jlist` spawns a daemon when none is running, so the daemon's pid file is checked first.
 * Only a few fields of each app leave this module: `jlist` also carries every app's environment, secrets included.
 */

export interface Pm2Process {
  id: number;
  name: string;
  status: string;
  pid: number;
  cpu: number;
  memory: number;
  /** Epoch ms of the last (re)start, null when stopped. */
  startedAt: number | null;
  restarts: number;
  unstableRestarts: number;
  mode: 'cluster' | 'fork';
  instances: number;
  cwd: string;
  version: string | null;
}

export type Pm2Status =
  | { available: true; processes: Pm2Process[] }
  | { available: false; reason: 'not-installed' | 'not-running' | 'error'; message?: string };

const pm2Home = () => process.env.PM2_HOME || path.join(os.homedir(), '.pm2');

let binaryCache: { path: string | null; at: number } | null = null;
const BINARY_CACHE_MS = 5 * 60_000;

/** pm2 is often installed through nvm, outside the backend's PATH: look there too. */
function findPm2Binary(): string | null {
  if (binaryCache && Date.now() - binaryCache.at < BINARY_CACHE_MS) return binaryCache.path;
  const candidates = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, 'pm2'));
  const nvmRoot = path.join(process.env.NVM_DIR || path.join(os.homedir(), '.nvm'), 'versions', 'node');
  try {
    // Newest Node first.
    const versions = readdirSync(nvmRoot).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    candidates.push(...versions.map((version) => path.join(nvmRoot, version, 'bin', 'pm2')));
  } catch {
    // No nvm.
  }
  candidates.push('/usr/local/bin/pm2', '/usr/bin/pm2');
  const found = candidates.find((candidate) => existsSync(candidate)) ?? null;
  binaryCache = { path: found, at: Date.now() };
  return found;
}

async function daemonRunning(): Promise<boolean> {
  try {
    const pid = Number.parseInt(await fs.readFile(path.join(pm2Home(), 'pm2.pid'), 'utf8'), 10);
    if (!Number.isFinite(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

function jlist(binary: string): Promise<string> {
  // pm2 is a Node script: run it with the Node next to it, so a missing `node` in PATH does not break it.
  const node = path.join(path.dirname(binary), 'node');
  const [file, args] = existsSync(node) ? [node, [binary, 'jlist']] : [binary, ['jlist']];
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 10_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PM2_HOME: pm2Home() } },
      (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/** Keeps only the display fields of `pm2 jlist` entries. */
export function parseJlist(stdout: string): Pm2Process[] {
  // Older pm2 versions may print a banner before the JSON.
  const start = stdout.indexOf('[');
  const list: unknown = JSON.parse(start >= 0 ? stdout.slice(start) : stdout);
  if (!Array.isArray(list)) return [];
  return list.map((raw): Pm2Process => {
    const app = raw as Record<string, any>;
    const env = (app.pm2_env ?? {}) as Record<string, any>;
    const status = String(env.status ?? 'unknown');
    return {
      id: Number(app.pm_id ?? env.pm_id ?? -1),
      name: String(app.name ?? env.name ?? 'unnamed'),
      status,
      pid: Number(app.pid) || 0,
      cpu: Number(app.monit?.cpu) || 0,
      memory: Number(app.monit?.memory) || 0,
      startedAt: status === 'online' && Number(env.pm_uptime) ? Number(env.pm_uptime) : null,
      restarts: Number(env.restart_time) || 0,
      unstableRestarts: Number(env.unstable_restarts) || 0,
      mode: env.exec_mode === 'cluster_mode' ? 'cluster' : 'fork',
      instances: Number(env.instances) || 1,
      cwd: String(env.pm_cwd ?? ''),
      version: typeof env.version === 'string' && env.version !== 'N/A' ? env.version : null,
    };
  }).sort((a, b) => a.id - b.id);
}

export async function getPm2Status(): Promise<Pm2Status> {
  const binary = findPm2Binary();
  if (!binary) return { available: false, reason: 'not-installed' };
  if (!(await daemonRunning())) return { available: false, reason: 'not-running' };
  try {
    return { available: true, processes: parseJlist(await jlist(binary)) };
  } catch (error) {
    return { available: false, reason: 'error', message: error instanceof Error ? error.message.split('\n')[0] : 'pm2 did not answer' };
  }
}
