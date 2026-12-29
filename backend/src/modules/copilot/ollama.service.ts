import { environmentFetch } from '../connections/network';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { CopilotError, agentRuntime } from './agents.service';
import { DEFAULT_BASE_URLS } from './providers';

/**
 * Ollama administration for the Copilot: detection (server, CLI, systemd service, host resources), installed and
 * loaded models, model updates (local manifest digest vs. the registry's), pulls with progress, deletion, details,
 * and the latest Ollama release.
 */
/** `environmentId` null: the server's own monitoring, for no environment in particular. */
export type OllamaTarget = { environmentId: string | null; baseUrl: string; apiKey: string };
export type OllamaModel = {
  name: string; size: number; digest: string; modifiedAt: string;
  family: string | null; parameterSize: string | null; quantization: string | null; format: string | null;
};
export type OllamaRunning = { name: string; size: number; sizeVram: number; expiresAt: string | null; contextLength: number | null };
export type OllamaStatus = {
  baseUrl: string; local: boolean; reachable: boolean; error: string | null; latencyMs: number | null;
  version: string | null; latestVersion: string | null; updateAvailable: boolean | null; releaseUrl: string | null;
  cli: { path: string; version: string | null } | null;
  service: 'active' | 'inactive' | 'failed' | 'unknown' | null;
  host: { cpus: number; memoryBytes: number; freeMemoryBytes: number; platform: string } | null;
  models: OllamaModel[]; running: OllamaRunning[];
};
export type ModelUpdate = { name: string; status: 'up-to-date' | 'update-available' | 'unknown'; reason?: string };

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0']);
const REGISTRY = 'registry.ollama.ai';
const MANIFEST_ACCEPT = 'application/vnd.docker.distribution.manifest.v2+json';
const RELEASE_CACHE_MS = 6 * 3_600_000;
let releaseCache: { at: number; version: string | null; url: string | null } | null = null;

/** The Ollama server of a saved agent, or an explicit base URL (draft, default local server). */
export function resolveTarget(environmentId: string, source: { agentId?: unknown; baseUrl?: unknown }): OllamaTarget {
  if (typeof source.agentId === 'string' && source.agentId) {
    const { agent, runtime } = agentRuntime(environmentId, source.agentId);
    if (agent.provider !== 'ollama') throw new CopilotError('This agent is not an Ollama agent.');
    return { environmentId, baseUrl: runtime.baseUrl, apiKey: runtime.apiKey };
  }
  const raw = typeof source.baseUrl === 'string' && source.baseUrl.trim() ? source.baseUrl.trim() : DEFAULT_BASE_URLS.ollama;
  let url: URL;
  try { url = new URL(raw); } catch { throw new CopilotError('Invalid Ollama URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || raw.length > 500) throw new CopilotError('The Ollama URL must use HTTP or HTTPS.');
  return { environmentId, baseUrl: raw.replace(/\/+$/, ''), apiKey: '' };
}

function isLocal(baseUrl: string): boolean {
  try { return LOCAL_HOSTS.has(new URL(baseUrl).hostname); } catch { return false; }
}
/** The system Ollama (CLI and systemd service) listens on 11434: another local port is another instance. */
export function isSystemInstance(baseUrl: string): boolean {
  try { return isLocal(baseUrl) && new URL(baseUrl).port === '11434'; } catch { return false; }
}
const hostResources = () => ({ cpus: os.cpus().length, memoryBytes: os.totalmem(), freeMemoryBytes: os.freemem(), platform: `${os.type()} ${os.arch()}` });

async function ollama<T>(target: OllamaTarget, path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  let response: Response;
  try {
    response = await environmentFetch(target.environmentId, `${target.baseUrl}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {}), ...(init.headers ?? {}) },
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    const cause = (error as Error & { cause?: { code?: string } }).cause;
    throw new CopilotError(`Ollama is not reachable at ${target.baseUrl} (${cause?.code ?? (error as Error).message}).`, 502);
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let detail = text.slice(0, 300);
    try { detail = (JSON.parse(text) as { error?: string }).error ?? detail; } catch { /* plain text */ }
    throw new CopilotError(`Ollama answered ${response.status}${detail ? `: ${detail}` : ''}`, response.status === 404 ? 404 : 502);
  }
  return response.json() as Promise<T>;
}

function run(command: string, args: string[], timeoutMs = 3000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, env: { ...process.env, LC_ALL: 'C' } }, (error, stdout) => {
      resolve(error && !stdout ? null : String(stdout).trim());
    });
  });
}

/** Ollama CLI and systemd service on this machine (only meaningful when the server is local). */
async function detectSystem(): Promise<Pick<OllamaStatus, 'cli' | 'service' | 'host'>> {
  const [path, cliVersion, service] = await Promise.all([
    run('which', ['ollama']),
    run('ollama', ['--version']),
    process.platform === 'linux' ? run('systemctl', ['is-active', 'ollama']) : Promise.resolve(null),
  ]);
  const version = cliVersion ? /(\d+\.\d+\.\d+[\w.-]*)/.exec(cliVersion)?.[1] ?? null : null;
  return {
    cli: path ? { path, version } : null,
    service: service === 'active' || service === 'inactive' || service === 'failed' ? service : service === null ? null : 'unknown',
    host: hostResources(),
  };
}

/** Latest Ollama release (GitHub), cached for 6 hours. Disabled with OLLAMA_UPDATE_CHECK=off. */
async function latestRelease(): Promise<{ version: string | null; url: string | null }> {
  if (process.env.OLLAMA_UPDATE_CHECK === 'off') return { version: null, url: null };
  if (releaseCache && Date.now() - releaseCache.at < RELEASE_CACHE_MS) return releaseCache;
  try {
    const response = await fetch('https://api.github.com/repos/ollama/ollama/releases/latest', {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'serverhub' }, signal: AbortSignal.timeout(5000),
    });
    const body = response.ok ? await response.json() as { tag_name?: string; html_url?: string } : {};
    releaseCache = { at: Date.now(), version: body.tag_name?.replace(/^v/, '') ?? null, url: body.html_url ?? null };
  } catch {
    releaseCache = { at: Date.now() - RELEASE_CACHE_MS + 600_000, version: null, url: null }; // retry in 10 minutes
  }
  return releaseCache;
}

export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => value.split(/[.-]/).map((part) => Number.parseInt(part, 10)).map((part) => Number.isNaN(part) ? 0 : part);
  const [left, right] = [parse(a), parse(b)];
  for (let index = 0; index < Math.max(left.length, right.length, 3); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

type Tags = { models?: Array<{ name: string; model?: string; size?: number; digest?: string; modified_at?: string; details?: { family?: string; parameter_size?: string; quantization_level?: string; format?: string } }> };
type Ps = { models?: Array<{ name: string; size?: number; size_vram?: number; expires_at?: string; context_length?: number }> };

export async function status(target: OllamaTarget): Promise<OllamaStatus> {
  const local = isLocal(target.baseUrl);
  const started = Date.now();
  const [system, release, server] = await Promise.all([
    isSystemInstance(target.baseUrl) ? detectSystem() : Promise.resolve({ cli: null, service: null, host: local ? hostResources() : null }),
    latestRelease(),
    (async () => {
      try {
        const { version } = await ollama<{ version?: string }>(target, '/api/version', {}, 4000);
        const latencyMs = Date.now() - started;
        const [tags, ps] = await Promise.all([ollama<Tags>(target, '/api/tags'), ollama<Ps>(target, '/api/ps').catch(() => ({} as Ps))]);
        return { version: version ?? null, latencyMs, tags, ps, error: null };
      } catch (error) {
        return { version: null, latencyMs: null, tags: {} as Tags, ps: {} as Ps, error: (error as Error).message };
      }
    })(),
  ]);
  const version = server.version;
  return {
    baseUrl: target.baseUrl, local, reachable: server.error === null, error: server.error, latencyMs: server.latencyMs,
    version, latestVersion: release.version, releaseUrl: release.url,
    updateAvailable: version && release.version ? compareVersions(release.version, version) > 0 : null,
    ...system,
    models: (server.tags.models ?? []).map((model) => ({
      name: model.name ?? model.model ?? '', size: model.size ?? 0, digest: model.digest ?? '', modifiedAt: model.modified_at ?? '',
      family: model.details?.family ?? null, parameterSize: model.details?.parameter_size ?? null,
      quantization: model.details?.quantization_level ?? null, format: model.details?.format ?? null,
    })).filter((model) => model.name).sort((a, b) => a.name.localeCompare(b.name)),
    running: (server.ps.models ?? []).map((model) => ({
      name: model.name, size: model.size ?? 0, sizeVram: model.size_vram ?? 0, expiresAt: model.expires_at ?? null, contextLength: model.context_length ?? null,
    })),
  };
}

/** `name[:tag]`, `namespace/name[:tag]` or `host/namespace/name[:tag]`. */
export function parseModelName(name: string): { host: string; namespace: string; model: string; tag: string } | null {
  const match = /^(?:([a-z0-9.-]+\.[a-z]{2,}(?::\d+)?)\/)?(?:([a-z0-9._-]+)\/)?([a-z0-9._-]+)(?::([\w.-]+))?$/i.exec(name.trim());
  if (!match) return null;
  return { host: match[1] ?? REGISTRY, namespace: match[2] ?? 'library', model: match[3], tag: match[4] ?? 'latest' };
}

export function validModelName(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300 || !parseModelName(value)) throw new CopilotError('Invalid model name (expected name:tag).');
  return value.trim();
}

/** Compares each installed model's manifest digest with the registry's: a different digest means a newer build. */
export async function checkModelUpdates(target: OllamaTarget, names?: string[]): Promise<ModelUpdate[]> {
  const installed = (await ollama<Tags>(target, '/api/tags')).models ?? [];
  const selected = installed.filter((model) => !names?.length || names.includes(model.name));
  const check = async (model: (typeof installed)[number]): Promise<ModelUpdate> => {
    const parsed = parseModelName(model.name);
    if (!parsed) return { name: model.name, status: 'unknown', reason: 'Unrecognized model name.' };
    if (parsed.host !== REGISTRY) return { name: model.name, status: 'unknown', reason: `Hosted on ${parsed.host}: not checked.` };
    try {
      const response = await fetch(`https://${REGISTRY}/v2/${parsed.namespace}/${parsed.model}/manifests/${parsed.tag}`, {
        headers: { accept: MANIFEST_ACCEPT }, signal: AbortSignal.timeout(8000),
      });
      if (response.status === 404) return { name: model.name, status: 'unknown', reason: 'No longer in the registry.' };
      if (!response.ok) return { name: model.name, status: 'unknown', reason: `Registry answered ${response.status}.` };
      const digest = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
      return { name: model.name, status: digest === model.digest ? 'up-to-date' : 'update-available' };
    } catch (error) {
      return { name: model.name, status: 'unknown', reason: (error as Error).name === 'TimeoutError' ? 'Registry timeout.' : 'Registry unreachable.' };
    }
  };
  const results: ModelUpdate[] = [];
  for (let index = 0; index < selected.length; index += 4) results.push(...await Promise.all(selected.slice(index, index + 4).map(check)));
  return results;
}

export type PullProgress = { status: string; digest?: string; total?: number; completed?: number };

/** Downloads (or updates) a model, reporting Ollama's progress; rejects with AbortError when `signal` aborts. */
export async function pullModel(target: OllamaTarget, name: string, onProgress: (progress: PullProgress) => void, signal: AbortSignal): Promise<void> {
  let response: Response;
  try {
    response = await environmentFetch(target.environmentId, `${target.baseUrl}/api/pull`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', ...(target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {}) },
      body: JSON.stringify({ model: name, name, stream: true }),
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new CopilotError(`Ollama is not reachable at ${target.baseUrl}.`, 502);
  }
  if (!response.ok || !response.body) throw new CopilotError(`Ollama answered ${response.status}: ${(await response.text().catch(() => '')).slice(0, 300)}`, 502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let succeeded = false;
  const handle = (line: string) => {
    if (!line.trim()) return;
    let event: PullProgress & { error?: string };
    try { event = JSON.parse(line); } catch { return; }
    if (event.error) throw new CopilotError(`Ollama: ${event.error}`, 502);
    if (event.status === 'success') succeeded = true;
    onProgress({ status: event.status, digest: event.digest, total: event.total, completed: event.completed });
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) { handle(buffer.slice(0, index)); buffer = buffer.slice(index + 1); }
  }
  handle(buffer);
  if (!succeeded) throw new CopilotError('The download ended before it completed.', 502);
}

export async function deleteModel(target: OllamaTarget, name: string): Promise<void> {
  await environmentFetch(target.environmentId, `${target.baseUrl}/api/delete`, {
    method: 'DELETE', signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json', ...(target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {}) },
    body: JSON.stringify({ model: name, name }),
  }).then(async (response) => {
    if (response.status === 404) throw new CopilotError(`Model ${name} is not installed.`, 404);
    if (!response.ok) throw new CopilotError(`Ollama answered ${response.status}: ${(await response.text()).slice(0, 300)}`, 502);
  }, () => { throw new CopilotError(`Ollama is not reachable at ${target.baseUrl}.`, 502); });
}

export type ModelDetails = {
  name: string; family: string | null; parameterSize: string | null; quantization: string | null; format: string | null;
  contextLength: number | null; capabilities: string[]; parameters: string; license: string; modifiedAt: string | null;
};

export async function showModel(target: OllamaTarget, name: string): Promise<ModelDetails> {
  const body = await ollama<{
    details?: { family?: string; parameter_size?: string; quantization_level?: string; format?: string };
    model_info?: Record<string, unknown>; capabilities?: string[]; parameters?: string; license?: string; modified_at?: string;
  }>(target, '/api/show', { method: 'POST', body: JSON.stringify({ model: name, name }) }, 10_000);
  const contextKey = Object.keys(body.model_info ?? {}).find((key) => key.endsWith('.context_length'));
  const context = contextKey ? Number(body.model_info?.[contextKey]) : NaN;
  return {
    name, family: body.details?.family ?? null, parameterSize: body.details?.parameter_size ?? null,
    quantization: body.details?.quantization_level ?? null, format: body.details?.format ?? null,
    contextLength: Number.isFinite(context) ? context : null, capabilities: body.capabilities ?? [],
    parameters: (body.parameters ?? '').slice(0, 4000), license: (body.license ?? '').slice(0, 2000), modifiedAt: body.modified_at ?? null,
  };
}
