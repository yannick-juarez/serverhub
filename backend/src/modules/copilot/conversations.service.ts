import { newId } from '../storage/ids';
import { agentsDb, CopilotError } from './agents.service';

/** Copilot conversations are personal (per user and environment); usage is logged per model call. */
export const MAX_MESSAGE_LENGTH = 100_000;
/** Messages sent back to the model as context (most recent first kept). */
export const HISTORY_LIMIT = 40;

export type Conversation = {
  id: string; title: string; agentId: string | null; model: string | null;
  createdAt: string; updatedAt: string; messageCount: number;
};
export type Message = {
  id: string; role: 'user' | 'assistant'; content: string; agentId: string | null; agentName: string | null; model: string | null;
  inputTokens: number; outputTokens: number; estimated: boolean; status: 'ok' | 'error' | 'aborted'; error: string | null;
  durationMs: number | null; createdAt: string;
};
export type UsageEntry = {
  environmentId: string; owner: string; agentId: string | null; agentName: string; provider: string; model: string;
  conversationId: string | null; inputTokens: number; outputTokens: number; estimated: boolean; durationMs: number;
  status: 'ok' | 'error' | 'aborted';
};

let initializedDb: ReturnType<typeof agentsDb> | undefined;
function db(): ReturnType<typeof agentsDb> {
  const connection = agentsDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS ai_conversations (
        id TEXT PRIMARY KEY,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        owner TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', agent_id TEXT, model TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_conversations_scope ON ai_conversations(environment_id, owner, updated_at);
      CREATE TABLE IF NOT EXISTS ai_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL, content TEXT NOT NULL, agent_id TEXT, agent_name TEXT, model TEXT,
        input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, estimated INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ok', error TEXT, duration_ms INTEGER, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation ON ai_messages(conversation_id, created_at);
      CREATE TABLE IF NOT EXISTS ai_usage (
        id TEXT PRIMARY KEY,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        owner TEXT NOT NULL, agent_id TEXT, agent_name TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        conversation_id TEXT, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, estimated INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_usage_scope ON ai_usage(environment_id, created_at);
    `);
    initializedDb = connection;
  }
  return connection;
}

const ownerKey = (owner: string) => owner.trim().toLowerCase();
const CONVERSATION = `c.id, c.title, c.agent_id AS agentId, c.model, c.created_at AS createdAt, c.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) AS messageCount`;
type MessageRow = Omit<Message, 'estimated'> & { estimated: number };
const MESSAGE = `id, role, content, agent_id AS agentId, agent_name AS agentName, model, input_tokens AS inputTokens,
  output_tokens AS outputTokens, estimated, status, error, duration_ms AS durationMs, created_at AS createdAt`;
const fromMessageRow = (row: MessageRow): Message => ({ ...row, estimated: row.estimated === 1 });

export function listConversations(environmentId: string, owner: string): Conversation[] {
  return db().prepare(`SELECT ${CONVERSATION} FROM ai_conversations c WHERE c.environment_id = ? AND c.owner = ? ORDER BY c.updated_at DESC LIMIT 500`)
    .all(environmentId, ownerKey(owner)) as Conversation[];
}

export function getConversation(environmentId: string, owner: string, id: string): Conversation {
  const row = db().prepare(`SELECT ${CONVERSATION} FROM ai_conversations c WHERE c.environment_id = ? AND c.owner = ? AND c.id = ?`)
    .get(environmentId, ownerKey(owner), id) as Conversation | undefined;
  if (!row) throw new CopilotError('Conversation not found.', 404);
  return row;
}

export function listMessages(conversationId: string): Message[] {
  return (db().prepare(`SELECT ${MESSAGE} FROM ai_messages WHERE conversation_id = ? ORDER BY created_at, rowid`).all(conversationId) as MessageRow[]).map(fromMessageRow);
}

function optionalId(value: unknown, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new CopilotError(`Invalid ${field}.`);
  return value.trim();
}

function title(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 200) throw new CopilotError('Title: at most 200 characters.');
  return value.trim();
}

export function createConversation(environmentId: string, owner: string, body: Record<string, unknown>): Conversation {
  const id = newId();
  const now = new Date().toISOString();
  db().prepare(`INSERT INTO ai_conversations (id, environment_id, owner, title, agent_id, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, environmentId, ownerKey(owner), title(body.title) ?? '', optionalId(body.agentId, 'agent') ?? null, optionalId(body.model, 'model') ?? null, now, now);
  return getConversation(environmentId, owner, id);
}

export function updateConversation(environmentId: string, owner: string, id: string, body: Record<string, unknown>): Conversation {
  const previous = getConversation(environmentId, owner, id);
  const next = {
    title: title(body.title) ?? previous.title,
    agentId: optionalId(body.agentId, 'agent') === undefined ? previous.agentId : optionalId(body.agentId, 'agent') ?? null,
    model: optionalId(body.model, 'model') === undefined ? previous.model : optionalId(body.model, 'model') ?? null,
  };
  db().prepare('UPDATE ai_conversations SET title = ?, agent_id = ?, model = ?, updated_at = ? WHERE id = ?')
    .run(next.title, next.agentId, next.model, new Date().toISOString(), id);
  return getConversation(environmentId, owner, id);
}

export function deleteConversation(environmentId: string, owner: string, id: string): void {
  getConversation(environmentId, owner, id);
  db().prepare('DELETE FROM ai_conversations WHERE id = ?').run(id);
}

export function addMessage(conversationId: string, message: Omit<Message, 'id' | 'createdAt'>): Message {
  const id = newId();
  const createdAt = new Date().toISOString();
  db().prepare(`INSERT INTO ai_messages (id, conversation_id, role, content, agent_id, agent_name, model, input_tokens, output_tokens, estimated, status, error, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, conversationId, message.role, message.content, message.agentId, message.agentName, message.model,
    message.inputTokens, message.outputTokens, message.estimated ? 1 : 0, message.status, message.error, message.durationMs, createdAt,
  );
  return { ...message, id, createdAt };
}

export function touchConversation(id: string, patch: { title?: string; agentId: string; model: string }): void {
  const now = new Date().toISOString();
  if (patch.title !== undefined) {
    db().prepare("UPDATE ai_conversations SET title = CASE WHEN title = '' THEN ? ELSE title END, agent_id = ?, model = ?, updated_at = ? WHERE id = ?")
      .run(patch.title, patch.agentId, patch.model, now, id);
  } else {
    db().prepare('UPDATE ai_conversations SET agent_id = ?, model = ?, updated_at = ? WHERE id = ?').run(patch.agentId, patch.model, now, id);
  }
}

export function logUsage(entry: UsageEntry): void {
  db().prepare(`INSERT INTO ai_usage (id, environment_id, owner, agent_id, agent_name, provider, model, conversation_id, input_tokens, output_tokens, estimated, duration_ms, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    newId(), entry.environmentId, ownerKey(entry.owner), entry.agentId, entry.agentName, entry.provider, entry.model, entry.conversationId,
    entry.inputTokens, entry.outputTokens, entry.estimated ? 1 : 0, entry.durationMs, entry.status, new Date().toISOString(),
  );
}

// ── Usage reporting ───────────────────────────────────────────────────────────

export type UsageQuery = {
  from: string; to: string; bucket: 'hour' | 'day'; groupBy: 'agent' | 'model';
  /** Minutes to add to UTC so buckets follow the viewer's local time (e.g. 60 for UTC+1). */
  tzOffset: number;
  /** null: the whole environment (administrators). */
  owner: string | null;
};
type Totals = { calls: number; errors: number; inputTokens: number; outputTokens: number; estimatedCalls: number; durationMs: number };
export type UsageReport = {
  range: { from: string; to: string; bucket: 'hour' | 'day'; groupBy: 'agent' | 'model'; scope: 'me' | 'environment' };
  totals: Totals;
  series: Array<{ bucket: string; key: string; inputTokens: number; outputTokens: number; calls: number }>;
  byAgent: Array<Totals & { agentId: string | null; agentName: string; provider: string }>;
  byModel: Array<Totals & { model: string; provider: string }>;
  byUser: Array<Totals & { owner: string }>;
  recent: Array<{ createdAt: string; owner: string; agentName: string; provider: string; model: string; inputTokens: number; outputTokens: number; estimated: boolean; durationMs: number; status: string }>;
};

const TOTALS = `COUNT(*) AS calls, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors,
  COALESCE(SUM(input_tokens), 0) AS inputTokens, COALESCE(SUM(output_tokens), 0) AS outputTokens,
  SUM(estimated) AS estimatedCalls, COALESCE(SUM(duration_ms), 0) AS durationMs`;

export function usageReport(environmentId: string, query: UsageQuery): UsageReport {
  const where = `environment_id = @environmentId AND created_at >= @from AND created_at < @to${query.owner ? ' AND owner = @owner' : ''}`;
  const params = { environmentId, from: query.from, to: query.to, owner: query.owner ? ownerKey(query.owner) : null,
    shift: `${query.tzOffset >= 0 ? '+' : ''}${Math.trunc(query.tzOffset)} minutes` };
  const format = query.bucket === 'hour' ? '%Y-%m-%dT%H:00' : '%Y-%m-%d';
  const key = query.groupBy === 'agent' ? 'agent_name' : 'model';
  const fix = <T extends Partial<Totals>>(row: T): T => ({ ...row, errors: row.errors ?? 0, estimatedCalls: row.estimatedCalls ?? 0 });
  const connection = db();
  return {
    range: { from: query.from, to: query.to, bucket: query.bucket, groupBy: query.groupBy, scope: query.owner ? 'me' : 'environment' },
    totals: fix(connection.prepare(`SELECT ${TOTALS} FROM ai_usage WHERE ${where}`).get(params) as Totals),
    series: connection.prepare(`SELECT strftime('${format}', created_at, @shift) AS bucket, ${key} AS key,
      SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens, COUNT(*) AS calls
      FROM ai_usage WHERE ${where} GROUP BY bucket, key ORDER BY bucket, key`).all(params) as UsageReport['series'],
    byAgent: (connection.prepare(`SELECT agent_id AS agentId, agent_name AS agentName, provider, ${TOTALS}
      FROM ai_usage WHERE ${where} GROUP BY agent_id, agent_name, provider ORDER BY inputTokens + outputTokens DESC`).all(params) as UsageReport['byAgent']).map(fix),
    byModel: (connection.prepare(`SELECT model, provider, ${TOTALS}
      FROM ai_usage WHERE ${where} GROUP BY model, provider ORDER BY inputTokens + outputTokens DESC`).all(params) as UsageReport['byModel']).map(fix),
    byUser: query.owner ? [] : (connection.prepare(`SELECT owner, ${TOTALS}
      FROM ai_usage WHERE ${where} GROUP BY owner ORDER BY inputTokens + outputTokens DESC`).all(params) as UsageReport['byUser']).map(fix),
    recent: (connection.prepare(`SELECT created_at AS createdAt, owner, agent_name AS agentName, provider, model, input_tokens AS inputTokens,
      output_tokens AS outputTokens, estimated, duration_ms AS durationMs, status
      FROM ai_usage WHERE ${where} ORDER BY created_at DESC LIMIT 50`).all(params) as Array<Omit<UsageReport['recent'][number], 'estimated'> & { estimated: number }>)
      .map((row) => ({ ...row, estimated: row.estimated === 1 })),
  };
}
