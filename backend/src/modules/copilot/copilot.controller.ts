import type { Request, Response } from 'express';
import { canSet, environmentIdOf } from '../../middleware/environment';
import * as agents from './agents.service';
import * as conversations from './conversations.service';
import { streamChat, ProviderError } from './providers';
import * as ollama from './ollama.service';
import * as upgrade from './ollama.upgrade';
import { claudeCliStatus } from './claude-cli';

const { CopilotError } = agents;

function owner(req: Request): string {
  if (!req.user) throw new CopilotError('Authentication required.', 401);
  return req.user.username;
}
function object(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CopilotError('A JSON object is required.');
  return value as Record<string, unknown>;
}

// ── Agents ────────────────────────────────────────────────────────────────────

/**
 * Agents are opaque to members: they choose an agent by its name ("Fast", "Reason"…) and never see which provider,
 * address or model is behind it. Environment administrators, who configure agents, see everything.
 */
const canManage = (req: Request): boolean => canSet(req, 'sources');
const opaqueMessage = <T extends { model: string | null }>(req: Request, message: T): T => canManage(req) ? message : { ...message, model: null };
const opaqueError = (agentName: string) => `${agentName} could not answer. Try again, or ask an administrator of this environment if it keeps failing.`;

export function listAgents(req: Request, res: Response): void {
  const list = agents.listAgents(environmentIdOf(req));
  res.json({ success: true, data: canManage(req) ? list : list.map(({ id, name, enabled }) => ({ id, name, enabled })) });
}
/**
 * A Claude Code agent answers with the account the server's CLI is signed in with (often a personal Claude
 * subscription): only server administrators create or change one. Environment administrators can still remove it.
 */
function guardClaudeCli(req: Request, existingProvider?: string): void {
  const provider = req.body && typeof req.body === 'object' ? (req.body as { provider?: unknown }).provider : undefined;
  if ((provider === 'claude-cli' || existingProvider === 'claude-cli') && !req.user?.is_admin) {
    throw new CopilotError('Only server administrators can set up Claude Code agents: they use the account Claude Code is signed in with on this server.', 403);
  }
}
export async function claudeCli(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await claudeCliStatus() });
}
export function createAgent(req: Request, res: Response): void {
  guardClaudeCli(req);
  res.status(201).json({ success: true, data: agents.createAgent(environmentIdOf(req), req.body) });
}
export function updateAgent(req: Request, res: Response): void {
  guardClaudeCli(req, agents.getAgent(environmentIdOf(req), req.params.agentId).provider);
  res.json({ success: true, data: agents.updateAgent(environmentIdOf(req), req.params.agentId, req.body) });
}
export function deleteAgent(req: Request, res: Response): void {
  agents.deleteAgent(environmentIdOf(req), req.params.agentId);
  res.json({ success: true, message: 'Agent deleted' });
}
export async function testAgent(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await agents.testAgent(environmentIdOf(req), req.params.agentId, req.body) });
}
export async function agentModels(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await agents.agentModels(environmentIdOf(req), req.params.agentId) });
}

// ── Conversations ─────────────────────────────────────────────────────────────

export function listConversations(req: Request, res: Response): void {
  res.json({ success: true, data: conversations.listConversations(environmentIdOf(req), owner(req)).map((item) => opaqueMessage(req, item)) });
}
export function getConversation(req: Request, res: Response): void {
  const conversation = conversations.getConversation(environmentIdOf(req), owner(req), req.params.id);
  const messages = conversations.listMessages(conversation.id).map((message) => canManage(req) ? message
    : { ...opaqueMessage(req, message), error: message.status === 'error' ? opaqueError(message.agentName ?? 'The agent') : message.error });
  res.json({ success: true, data: { conversation: opaqueMessage(req, conversation), messages } });
}
export function createConversation(req: Request, res: Response): void {
  res.status(201).json({ success: true, data: conversations.createConversation(environmentIdOf(req), owner(req), object(req.body)) });
}
export function updateConversation(req: Request, res: Response): void {
  res.json({ success: true, data: conversations.updateConversation(environmentIdOf(req), owner(req), req.params.id, object(req.body)) });
}
export function deleteConversation(req: Request, res: Response): void {
  conversations.deleteConversation(environmentIdOf(req), owner(req), req.params.id);
  res.json({ success: true, message: 'Conversation deleted' });
}

/**
 * Sends a user message and streams the answer as Server-Sent Events:
 * `start` (the saved user message), `delta` ({ text }) fragments, then `done` (the saved assistant message) or `error`.
 * Closing the request stops the model; the partial answer and its usage are still saved.
 */
export async function sendMessage(req: Request, res: Response): Promise<void> {
  const environmentId = environmentIdOf(req);
  const user = owner(req);
  const conversation = conversations.getConversation(environmentId, user, req.params.id);
  const body = object(req.body);
  if (typeof body.content !== 'string' || !body.content.trim() || body.content.length > conversations.MAX_MESSAGE_LENGTH) {
    throw new CopilotError(`Message: non-empty text of at most ${conversations.MAX_MESSAGE_LENGTH.toLocaleString('en')} characters is required.`);
  }
  const agentId = typeof body.agentId === 'string' ? body.agentId : conversation.agentId;
  if (!agentId) throw new CopilotError('Choose an agent.');
  const { agent, runtime } = agents.agentRuntime(environmentId, agentId);
  if (!agent.enabled) throw new CopilotError(`Agent "${agent.name}" is disabled.`, 409);
  // An agent is a name for one model: the client cannot pick another one.
  const model = agent.defaultModel;

  const history = conversations.listMessages(conversation.id)
    .filter((message) => message.status !== 'error' && message.content.trim())
    .map((message) => ({ role: message.role, content: message.content }));
  const content = body.content.trim();
  const userMessage = conversations.addMessage(conversation.id, {
    role: 'user', content, agentId: agent.id, agentName: agent.name, model,
    inputTokens: 0, outputTokens: 0, estimated: false, status: 'ok', error: null, durationMs: null,
  });
  conversations.touchConversation(conversation.id, {
    title: conversation.messageCount === 0 ? content.replace(/\s+/g, ' ').slice(0, 80) : undefined, agentId: agent.id, model,
  });
  // The provider expects alternating turns: merge consecutive same-role messages (e.g. after a failed answer).
  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const turn of [...history, { role: 'user' as const, content }].slice(-conversations.HISTORY_LIMIT)) {
    const last = turns[turns.length - 1];
    if (last && last.role === turn.role) last.content += `\n\n${turn.content}`;
    else turns.push({ ...turn });
  }
  while (turns.length && turns[0].role !== 'user') turns.shift();

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const send = (event: string, data: unknown) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  send('start', { userMessage: opaqueMessage(req, userMessage), agent: { id: agent.id, name: agent.name } });

  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });
  const started = Date.now();
  let answer = '';
  const save = (status: 'ok' | 'error' | 'aborted', usage: { inputTokens: number; outputTokens: number; estimated: boolean }, error: string | null) => {
    const durationMs = Date.now() - started;
    conversations.logUsage({
      environmentId, owner: user, agentId: agent.id, agentName: agent.name, provider: agent.provider, model,
      conversationId: conversation.id, ...usage, durationMs, status,
    });
    return conversations.addMessage(conversation.id, {
      role: 'assistant', content: answer, agentId: agent.id, agentName: agent.name, model, ...usage, status, error, durationMs,
    });
  };

  try {
    const usage = await streamChat(runtime, { model, system: agent.systemPrompt, messages: turns }, (text) => {
      answer += text;
      send('delta', { text });
    }, controller.signal);
    send('done', { message: opaqueMessage(req, save('ok', usage, null)) });
  } catch (error) {
    const estimate = {
      inputTokens: Math.ceil((agent.systemPrompt.length + turns.reduce((sum, turn) => sum + turn.content.length, 0)) / 4),
      outputTokens: Math.ceil(answer.length / 4), estimated: true,
    };
    if (controller.signal.aborted) {
      save('aborted', estimate, 'Stopped');
    } else {
      const message = error instanceof ProviderError || error instanceof Error ? error.message : 'The model call failed.';
      // Nothing was generated: the provider probably did not bill input tokens either.
      const saved = save('error', answer ? estimate : { ...estimate, inputTokens: 0 }, message);
      if (canManage(req)) send('error', { error: message, message: saved });
      else {
        console.warn(`[ServerHub] Copilot agent "${agent.name}" failed: ${message}`);
        send('error', { error: opaqueError(agent.name), message: { ...opaqueMessage(req, saved), error: opaqueError(agent.name) } });
      }
    }
  } finally {
    res.end();
  }
}

// ── Usage ─────────────────────────────────────────────────────────────────────

export function usage(req: Request, res: Response): void {
  const environmentId = environmentIdOf(req);
  const query = req.query;
  const scope = query.scope === 'environment' ? 'environment' : 'me';
  if (scope === 'environment' && !canManage(req)) throw new CopilotError('Only who manages the agents sees the usage of everybody.', 403);
  const date = (value: unknown, fallback: Date): string => {
    if (typeof value !== 'string' || !value) return fallback.toISOString();
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) throw new CopilotError('Invalid date.');
    return parsed.toISOString();
  };
  const to = date(query.to, new Date());
  const from = date(query.from, new Date(Date.parse(to) - 7 * 86_400_000));
  if (from >= to) throw new CopilotError('The start must be before the end.');
  const tzOffset = Number(query.tzOffset ?? 0);
  if (!Number.isFinite(tzOffset) || Math.abs(tzOffset) > 14 * 60) throw new CopilotError('Invalid time zone offset.');
  const report = conversations.usageReport(environmentId, {
    from, to, tzOffset,
    bucket: query.bucket === 'hour' ? 'hour' : 'day',
    groupBy: query.groupBy === 'model' && canManage(req) ? 'model' : 'agent',
    owner: scope === 'me' ? owner(req) : null,
  });
  res.json({
    success: true,
    data: canManage(req) ? report : {
      ...report, byModel: [],
      byAgent: report.byAgent.map((row) => ({ ...row, provider: '' })),
      recent: report.recent.map((row) => ({ ...row, provider: '', model: '' })),
    },
  });
}

// ── Ollama administration ─────────────────────────────────────────────────────

const source = (req: Request) => ({ ...req.query, ...(req.body && typeof req.body === 'object' ? req.body : {}) }) as Record<string, unknown>;

export async function ollamaStatus(req: Request, res: Response): Promise<void> {
  const target = ollama.resolveTarget(environmentIdOf(req), source(req));
  const status = await ollama.status(target);
  // Updating Ollama runs the install script as root: server administrators only, on the system instance.
  const system = target.baseUrl === upgrade.SYSTEM_OLLAMA.replace(/\/+$/, '') || ollama.isSystemInstance(target.baseUrl);
  const reason = !system ? 'Only the Ollama of this server (port 11434) can be updated from ServerHub.'
    : !req.user?.is_admin ? 'Only server administrators can update Ollama.'
      : await upgrade.upgradeUnavailableReason();
  res.json({ success: true, data: { ...status, upgrade: { available: system && reason === null, reason, state: system ? upgrade.upgradeState() : null } } });
}
function requirePlatformAdmin(req: Request): string {
  if (!req.user?.is_admin) throw new CopilotError('Only server administrators can update Ollama.', 403);
  return req.user.username;
}
export async function ollamaUpgradeStart(req: Request, res: Response): Promise<void> {
  res.status(202).json({ success: true, data: await upgrade.startUpgrade(requirePlatformAdmin(req)) });
}
export function ollamaUpgradeState(req: Request, res: Response): void {
  requirePlatformAdmin(req);
  res.json({ success: true, data: upgrade.upgradeState() });
}
export async function ollamaUpdates(req: Request, res: Response): Promise<void> {
  const body = source(req);
  const models = Array.isArray(body.models) ? body.models.filter((name): name is string => typeof name === 'string').slice(0, 200) : undefined;
  res.json({ success: true, data: await ollama.checkModelUpdates(ollama.resolveTarget(environmentIdOf(req), body), models) });
}
export async function ollamaShow(req: Request, res: Response): Promise<void> {
  const body = source(req);
  res.json({ success: true, data: await ollama.showModel(ollama.resolveTarget(environmentIdOf(req), body), ollama.validModelName(body.model)) });
}
export async function ollamaDelete(req: Request, res: Response): Promise<void> {
  const body = source(req);
  await ollama.deleteModel(ollama.resolveTarget(environmentIdOf(req), body), ollama.validModelName(body.model));
  res.json({ success: true, message: 'Model deleted' });
}
/** Streams the download as Server-Sent Events: `progress` events, then `done` or `error`. Closing the request cancels it. */
export async function ollamaPull(req: Request, res: Response): Promise<void> {
  const body = source(req);
  const target = ollama.resolveTarget(environmentIdOf(req), body);
  const model = ollama.validModelName(body.model);
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const send = (event: string, data: unknown) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });
  let last = 0;
  try {
    await ollama.pullModel(target, model, (progress) => {
      // At most ~10 progress events per second.
      const now = Date.now();
      if (progress.completed !== undefined && progress.completed !== progress.total && now - last < 100) return;
      last = now;
      send('progress', progress);
    }, controller.signal);
    send('done', { model });
  } catch (error) {
    if (!controller.signal.aborted) send('error', { error: error instanceof Error ? error.message : 'Download failed.' });
  } finally {
    res.end();
  }
}
