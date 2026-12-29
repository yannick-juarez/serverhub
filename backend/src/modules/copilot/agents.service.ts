import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { decryptCredentials, encryptCredentials } from '../connections/credentials';
import { DEFAULT_BASE_URLS, PROVIDER_KINDS, listModels, type AgentRuntime, type ProviderKind } from './providers';

/**
 * Copilot agents: AI providers registered in Sources, per environment, by its administrators.
 * Every member can chat with an enabled agent; the API key is encrypted at rest and never returned.
 */
export class CopilotError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

export type Agent = {
  id: string; name: string; provider: ProviderKind; baseUrl: string; defaultModel: string; models: string[];
  systemPrompt: string; enabled: boolean; hasApiKey: boolean; createdAt: string; updatedAt: string;
};
type AgentInput = Omit<Agent, 'id' | 'hasApiKey' | 'createdAt' | 'updatedAt'> & { apiKey: string };
type Row = {
  id: string; environment_id: string; name: string; provider: ProviderKind; base_url: string; default_model: string;
  models: string; system_prompt: string; secret: string | null; enabled: number; created_at: string; updated_at: string;
};

let initializedDb: ReturnType<typeof getDb> | undefined;
export function agentsDb(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS ai_agents (
        id TEXT PRIMARY KEY,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        name TEXT NOT NULL, provider TEXT NOT NULL, base_url TEXT NOT NULL DEFAULT '',
        default_model TEXT NOT NULL, models TEXT NOT NULL DEFAULT '[]', system_prompt TEXT NOT NULL DEFAULT '',
        secret TEXT, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_agents_env ON ai_agents(environment_id);
    `);
    initializedDb = connection;
  }
  return connection;
}

const secretContext = (environmentId: string, id: string) => `ai-agent:${environmentId}:${id}`;

function apiKeyOf(row: Row): string {
  if (!row.secret) return '';
  try {
    const value = decryptCredentials(row.secret, secretContext(row.environment_id, row.id)) as { apiKey?: unknown };
    return typeof value.apiKey === 'string' ? value.apiKey : '';
  } catch {
    throw new CopilotError(`The API key of "${row.name}" cannot be decrypted (the server credential key changed): enter it again in Sources.`, 409);
  }
}

function fromRow(row: Row): Agent {
  let models: string[] = [];
  try { models = JSON.parse(row.models); } catch { /* keep empty */ }
  return {
    id: row.id, name: row.name, provider: row.provider, baseUrl: row.base_url, defaultModel: row.default_model,
    models: Array.isArray(models) ? models.filter((model) => typeof model === 'string') : [],
    systemPrompt: row.system_prompt, enabled: row.enabled === 1, hasApiKey: Boolean(row.secret),
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function text(value: unknown, field: string, max: number, required: boolean): string {
  if (value === undefined || value === null) {
    if (required) throw new CopilotError(`${field} is required.`);
    return '';
  }
  if (typeof value !== 'string' || value.length > max || value.includes('\0') || (required && !value.trim())) {
    throw new CopilotError(`${field}: text of at most ${max} characters is required.`);
  }
  return value.trim();
}

function validate(value: unknown, previous?: AgentInput): AgentInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CopilotError('A JSON object is required.');
  const allowed = ['name', 'provider', 'baseUrl', 'defaultModel', 'models', 'systemPrompt', 'enabled', 'apiKey'];
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => !allowed.includes(key))) throw new CopilotError('Unsupported agent field.');
  const merged: Record<string, unknown> = { ...previous, ...body };
  const provider = merged.provider as ProviderKind;
  if (!PROVIDER_KINDS.includes(provider)) throw new CopilotError('Provider must be anthropic, openai, ollama or claude-cli.');
  // Claude Code runs on this server with its own sign-in: no address, no key.
  const baseUrl = provider === 'claude-cli' ? '' : text(merged.baseUrl, 'Base URL', 500, false);
  if (baseUrl) {
    let url: URL;
    try { url = new URL(baseUrl); } catch { throw new CopilotError('Base URL is not a valid URL.'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new CopilotError('Base URL must use HTTP or HTTPS.');
  }
  const models = merged.models ?? [];
  if (!Array.isArray(models) || models.length > 100 || models.some((model) => typeof model !== 'string' || !model.trim() || model.length > 200)) {
    throw new CopilotError('Models: a list of at most 100 model names is required.');
  }
  if (merged.enabled !== undefined && typeof merged.enabled !== 'boolean') throw new CopilotError('Enabled must be a boolean.');
  const apiKey = merged.apiKey === undefined || provider === 'claude-cli' ? '' : text(merged.apiKey, 'API key', 2000, false);
  if (provider === 'anthropic' && !apiKey) throw new CopilotError('An Anthropic API key is required.');
  return {
    name: text(merged.name, 'Name', 120, true), provider, baseUrl,
    defaultModel: text(merged.defaultModel, 'Default model', 200, true),
    models: [...new Set((models as string[]).map((model) => model.trim()))],
    systemPrompt: text(merged.systemPrompt, 'System prompt', 20_000, false),
    enabled: merged.enabled === undefined ? true : merged.enabled as boolean, apiKey,
  };
}

function row(environmentId: string, id: string): Row {
  const found = agentsDb().prepare('SELECT * FROM ai_agents WHERE environment_id = ? AND id = ?').get(environmentId, id) as Row | undefined;
  if (!found) throw new CopilotError('Agent not found in this environment.', 404);
  return found;
}

export function listAgents(environmentId: string): Agent[] {
  return (agentsDb().prepare('SELECT * FROM ai_agents WHERE environment_id = ? ORDER BY created_at').all(environmentId) as Row[]).map(fromRow);
}

export function getAgent(environmentId: string, id: string): Agent {
  return fromRow(row(environmentId, id));
}

/** The agent with its decrypted key, for server-side calls only. */
export function agentRuntime(environmentId: string, id: string): { agent: Agent; runtime: AgentRuntime } {
  const found = row(environmentId, id);
  return { agent: fromRow(found), runtime: { environmentId, provider: found.provider, baseUrl: found.base_url || DEFAULT_BASE_URLS[found.provider], apiKey: apiKeyOf(found) } };
}

function storedInput(found: Row): AgentInput {
  const agent = fromRow(found);
  return {
    name: agent.name, provider: agent.provider, baseUrl: agent.baseUrl, defaultModel: agent.defaultModel, models: agent.models,
    systemPrompt: agent.systemPrompt, enabled: agent.enabled, apiKey: apiKeyOf(found),
  };
}

export function createAgent(environmentId: string, payload: unknown): Agent {
  const input = validate(payload);
  const id = newId();
  const now = new Date().toISOString();
  agentsDb().prepare(`INSERT INTO ai_agents (id, environment_id, name, provider, base_url, default_model, models, system_prompt, secret, enabled, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, environmentId, input.name, input.provider, input.baseUrl, input.defaultModel, JSON.stringify(input.models), input.systemPrompt,
    input.apiKey ? encryptCredentials({ apiKey: input.apiKey }, secretContext(environmentId, id)) : null, input.enabled ? 1 : 0, now, now,
  );
  return getAgent(environmentId, id);
}

/** Absent `apiKey` keeps the stored key; an empty string removes it. */
export function updateAgent(environmentId: string, id: string, payload: unknown): Agent {
  const found = row(environmentId, id);
  const input = validate(payload, storedInput(found));
  agentsDb().prepare(`UPDATE ai_agents SET name = ?, provider = ?, base_url = ?, default_model = ?, models = ?, system_prompt = ?, secret = ?, enabled = ?, updated_at = ?
    WHERE environment_id = ? AND id = ?`).run(
    input.name, input.provider, input.baseUrl, input.defaultModel, JSON.stringify(input.models), input.systemPrompt,
    input.apiKey ? encryptCredentials({ apiKey: input.apiKey }, secretContext(environmentId, id)) : null,
    input.enabled ? 1 : 0, new Date().toISOString(), environmentId, id,
  );
  return getAgent(environmentId, id);
}

export function deleteAgent(environmentId: string, id: string): void {
  row(environmentId, id);
  agentsDb().prepare('DELETE FROM ai_agents WHERE environment_id = ? AND id = ?').run(environmentId, id);
}

/** Checks a saved agent (optionally with unsaved changes) or a draft: lists its models. */
export async function testAgent(environmentId: string, id: string | undefined, payload: unknown): Promise<{ models: string[]; durationMs: number }> {
  const input = id ? validate(payload ?? {}, storedInput(row(environmentId, id))) : validate({ name: 'test', defaultModel: 'test', ...(payload as object) });
  const started = Date.now();
  const signal = AbortSignal.timeout(15_000);
  const models = await listModels({ environmentId, provider: input.provider, baseUrl: input.baseUrl || DEFAULT_BASE_URLS[input.provider], apiKey: input.apiKey }, signal);
  return { models, durationMs: Date.now() - started };
}

/** Models of an agent for the chat picker: those configured, else those the provider lists. */
export async function agentModels(environmentId: string, id: string): Promise<string[]> {
  const { agent, runtime } = agentRuntime(environmentId, id);
  const configured = [...new Set([agent.defaultModel, ...agent.models])];
  if (agent.models.length) return configured;
  try {
    return [...new Set([agent.defaultModel, ...(await listModels(runtime, AbortSignal.timeout(10_000)))])];
  } catch {
    return configured;
  }
}
