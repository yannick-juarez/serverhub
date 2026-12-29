import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CopilotError } from './agents.service';

/**
 * Updates the system Ollama (Linux, port 11434) with the official install script, which replaces the binary,
 * keeps the models and restarts the systemd service. One run at a time; it keeps running if the page is closed
 * (stopping an install halfway would leave Ollama broken), and its log stays readable until the next run.
 *
 * Equivalent of `curl -fsSL https://ollama.com/install.sh | sh`, but the script is downloaded completely first,
 * so an interrupted download never runs a truncated script.
 */
export const INSTALL_SCRIPT_URL = process.env.OLLAMA_INSTALL_SCRIPT_URL ?? 'https://ollama.com/install.sh';
export const SYSTEM_OLLAMA = process.env.OLLAMA_SYSTEM_URL ?? 'http://127.0.0.1:11434';
const TIMEOUT_MS = 20 * 60_000;
const MAX_LOG_LINES = 400;

export type UpgradeState = {
  running: boolean; startedAt: string | null; finishedAt: string | null; startedBy: string | null;
  ok: boolean | null; error: string | null; fromVersion: string | null; toVersion: string | null; log: string[];
};
const state: UpgradeState = { running: false, startedAt: null, finishedAt: null, startedBy: null, ok: null, error: null, fromVersion: null, toVersion: null, log: [] };

export const upgradeState = (): UpgradeState => ({ ...state, log: [...state.log] });

async function serverVersion(): Promise<string | null> {
  try {
    const response = await fetch(`${SYSTEM_OLLAMA}/api/version`, { signal: AbortSignal.timeout(3000) });
    return response.ok ? ((await response.json()) as { version?: string }).version ?? null : null;
  } catch { return null; }
}

/** Why this server cannot run the update itself (null: it can). Root, or passwordless sudo, is required. */
export async function upgradeUnavailableReason(): Promise<string | null> {
  if (process.platform !== 'linux') return 'Automatic updates are available on Linux servers only.';
  if (process.getuid?.() === 0) return null;
  const sudo = await new Promise<boolean>((resolve) => {
    const child = spawn('sudo', ['-n', 'true'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
  return sudo ? null : 'ServerHub runs without root rights (and without passwordless sudo): run the command on the server.';
}

function append(chunk: string): void {
  // Progress bars redraw lines with carriage returns and ANSI codes: keep the last state of each line.
  const clean = chunk.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); // eslint-disable-line no-control-regex
  for (const raw of clean.split('\n')) {
    const line = raw.split('\r').filter(Boolean).pop()?.trimEnd();
    if (line) state.log.push(line);
  }
  if (state.log.length > MAX_LOG_LINES) state.log.splice(0, state.log.length - MAX_LOG_LINES);
}

export async function startUpgrade(username: string): Promise<UpgradeState> {
  if (state.running) throw new CopilotError('An Ollama update is already running.', 409);
  const reason = await upgradeUnavailableReason();
  if (reason) throw new CopilotError(reason, 409);
  Object.assign(state, {
    running: true, startedAt: new Date().toISOString(), finishedAt: null, startedBy: username, ok: null, error: null,
    fromVersion: await serverVersion(), toVersion: null, log: [`$ curl -fsSL ${INSTALL_SCRIPT_URL} | sh`],
  });
  console.info(`[ServerHub] Ollama update started by ${username} (from ${state.fromVersion ?? 'unknown version'})`);
  void run().catch((error: unknown) => finish(false, error instanceof Error ? error.message : 'The update failed.'));
  return upgradeState();
}

function finish(ok: boolean, error: string | null): void {
  Object.assign(state, { running: false, finishedAt: new Date().toISOString(), ok, error });
  if (error) append(`✗ ${error}`);
  console.info(`[ServerHub] Ollama update ${ok ? `finished (${state.fromVersion} → ${state.toVersion})` : `failed: ${error}`}`);
}

async function run(): Promise<void> {
  const response = await fetch(INSTALL_SCRIPT_URL, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!response?.ok) throw new Error(`Unable to download the install script (${response ? `HTTP ${response.status}` : 'network error'}).`);
  const script = await response.text();
  if (!script.startsWith('#!')) throw new Error('The downloaded install script is not a shell script.');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'serverhub-ollama-'));
  const file = path.join(directory, 'install.sh');
  try {
    await writeFile(file, script, { mode: 0o700 });
    const [command, args] = process.getuid?.() === 0 ? ['sh', [file]] : ['sudo', ['-n', 'sh', file]];
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(command, args, { env: { ...process.env, LC_ALL: 'C', TERM: 'dumb' }, stdio: ['ignore', 'pipe', 'pipe'] });
      const timer = setTimeout(() => { append('✗ Timed out after 20 minutes.'); child.kill('SIGTERM'); }, TIMEOUT_MS);
      child.stdout.on('data', (data: Buffer) => append(data.toString()));
      child.stderr.on('data', (data: Buffer) => append(data.toString()));
      child.on('error', (error) => { clearTimeout(timer); reject(error); });
      child.on('exit', (exitCode) => { clearTimeout(timer); resolve(exitCode); });
    });
    if (code !== 0) throw new Error(`The install script exited with code ${code}.`);
    // The service restarts at the end of the script: wait for the new server to answer.
    for (let attempt = 0; attempt < 30 && !state.toVersion; attempt += 1) {
      state.toVersion = await serverVersion();
      if (!state.toVersion) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!state.toVersion) throw new Error('Ollama was updated but does not answer yet: check its service (systemctl status ollama).');
    append(`✓ Ollama ${state.toVersion} is running.`);
    finish(true, null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
