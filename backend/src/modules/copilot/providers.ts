/**
 * Copilot providers: one adapter per API family, all streaming.
 *
 * - `anthropic`: Claude Messages API (api.anthropic.com), API key required.
 * - `openai`: any OpenAI-compatible Chat Completions API (OpenAI, Mistral, Groq, OpenRouter, LM Studio, vLLM…).
 * - `ollama`: a local or remote Ollama server (native /api/chat).
 *
 * Token counts come from the provider when it reports them; otherwise they are estimated (~4 characters per token)
 * and flagged `estimated`.
 */

import { environmentFetch } from '../connections/network';

export type ProviderKind = 'anthropic' | 'openai' | 'ollama' | 'claude-cli';
export const PROVIDER_KINDS: readonly ProviderKind[] = ['anthropic', 'openai', 'ollama', 'claude-cli'];

export const DEFAULT_BASE_URLS: Record<ProviderKind, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  ollama: 'http://127.0.0.1:11434',
  // Runs the Claude Code CLI installed on this server: no address.
  'claude-cli': '',
};

export type ChatMessage = { role: 'user' | 'assistant'; content: string };
export type AgentRuntime = { environmentId: string; provider: ProviderKind; baseUrl: string; apiKey: string };
export type ChatRequest = { model: string; system: string; messages: ChatMessage[]; maxTokens?: number };
export type StreamResult = { inputTokens: number; outputTokens: number; estimated: boolean; stopReason: string | null };

export class ProviderError extends Error {
  constructor(message: string, public readonly statusCode = 502) { super(message); }
}

const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 4096;

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

function base(agent: AgentRuntime): string {
  return (agent.baseUrl || DEFAULT_BASE_URLS[agent.provider]).replace(/\/+$/, '');
}

function headers(agent: AgentRuntime): Record<string, string> {
  if (agent.provider === 'anthropic') {
    return { 'content-type': 'application/json', 'x-api-key': agent.apiKey, 'anthropic-version': ANTHROPIC_VERSION };
  }
  return { 'content-type': 'application/json', ...(agent.apiKey ? { authorization: `Bearer ${agent.apiKey}` } : {}) };
}

async function call(environmentId: string, url: string, init: RequestInit, label: string): Promise<Response> {
  let response: Response;
  try {
    response = await environmentFetch(environmentId, url, init);
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    const cause = (error as Error & { cause?: { code?: string; message?: string } }).cause;
    throw new ProviderError(`${label} unreachable (${cause?.code ?? cause?.message ?? (error as Error).message}).`);
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let detail = text.slice(0, 500);
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      detail = (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ?? parsed.message ?? detail;
    } catch { /* plain text */ }
    throw new ProviderError(`${label} answered ${response.status}${detail ? `: ${detail}` : ''}`, response.status === 401 || response.status === 403 ? 424 : 502);
  }
  return response;
}

async function* lines(body: ReadableStream<Uint8Array> | null): AsyncGenerator<string> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        yield buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield buffer;
  } finally {
    reader.releaseLock();
  }
}

function json(line: string): Record<string, any> | null { // eslint-disable-line @typescript-eslint/no-explicit-any
  try { return JSON.parse(line); } catch { return null; }
}

const LABELS: Record<ProviderKind, string> = { anthropic: 'Anthropic', openai: 'OpenAI-compatible API', ollama: 'Ollama', 'claude-cli': 'Claude Code' };

/** Streams one assistant answer, calling `onDelta` with each text fragment. Rejects with AbortError when `signal` aborts. */
export async function streamChat(agent: AgentRuntime, request: ChatRequest, onDelta: (text: string) => void, signal?: AbortSignal): Promise<StreamResult> {
  if (agent.provider === 'claude-cli') return (await import('./claude-cli')).streamClaudeCli(request, onDelta, signal);
  const label = LABELS[agent.provider];
  let output = '';
  const emit = (text: unknown) => {
    if (typeof text === 'string' && text) { output += text; onDelta(text); }
  };
  const promptChars = request.system.length + request.messages.reduce((sum, message) => sum + message.content.length, 0);
  let input: number | null = null;
  let outputTokens: number | null = null;
  let stopReason: string | null = null;

  if (agent.provider === 'anthropic') {
    if (!agent.apiKey) throw new ProviderError('This agent has no API key.', 424);
    const response = await call(agent.environmentId, `${base(agent)}/v1/messages`, {
      method: 'POST', headers: headers(agent), signal,
      body: JSON.stringify({
        model: request.model, max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS, stream: true,
        ...(request.system ? { system: request.system } : {}),
        messages: request.messages,
      }),
    }, label);
    for await (const line of lines(response.body)) {
      if (!line.startsWith('data:')) continue;
      const event = json(line.slice(5).trim());
      if (!event) continue;
      if (event.type === 'message_start') {
        const usage = event.message?.usage ?? {};
        input = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
        outputTokens = usage.output_tokens ?? null;
      } else if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        emit(event.delta.text);
      } else if (event.type === 'message_delta') {
        if (typeof event.usage?.output_tokens === 'number') outputTokens = event.usage.output_tokens;
        stopReason = event.delta?.stop_reason ?? stopReason;
      } else if (event.type === 'error') {
        throw new ProviderError(`${label}: ${event.error?.message ?? 'stream error'}`);
      }
    }
  } else if (agent.provider === 'openai') {
    const messages = [...(request.system ? [{ role: 'system', content: request.system }] : []), ...request.messages];
    const send = (withUsage: boolean) => call(agent.environmentId, `${base(agent)}/chat/completions`, {
      method: 'POST', headers: headers(agent), signal,
      body: JSON.stringify({
        model: request.model, messages, stream: true,
        ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
        ...(withUsage ? { stream_options: { include_usage: true } } : {}),
      }),
    }, label);
    let response: Response;
    try {
      response = await send(true);
    } catch (error) {
      // Some compatible servers reject the optional usage report: retry without it (tokens are then estimated).
      if (!(error instanceof ProviderError) || !/stream_options/i.test(error.message)) throw error;
      response = await send(false);
    }
    for await (const line of lines(response.body)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      const chunk = json(data);
      if (!chunk) continue;
      if (chunk.error) throw new ProviderError(`${label}: ${chunk.error.message ?? chunk.error}`);
      const choice = chunk.choices?.[0];
      emit(choice?.delta?.content);
      if (choice?.finish_reason) stopReason = choice.finish_reason;
      if (chunk.usage) {
        input = chunk.usage.prompt_tokens ?? input;
        outputTokens = chunk.usage.completion_tokens ?? outputTokens;
      }
    }
  } else {
    const messages = [...(request.system ? [{ role: 'system', content: request.system }] : []), ...request.messages];
    const response = await call(agent.environmentId, `${base(agent)}/api/chat`, {
      method: 'POST', headers: headers(agent), signal,
      body: JSON.stringify({ model: request.model, messages, stream: true }),
    }, label);
    for await (const line of lines(response.body)) {
      const chunk = json(line);
      if (!chunk) continue;
      if (chunk.error) throw new ProviderError(`${label}: ${chunk.error}`);
      emit(chunk.message?.content);
      if (chunk.done) {
        input = chunk.prompt_eval_count ?? input;
        outputTokens = chunk.eval_count ?? outputTokens;
        stopReason = chunk.done_reason ?? 'stop';
      }
    }
  }

  const estimated = input === null || outputTokens === null;
  return {
    inputTokens: input ?? Math.ceil(promptChars / 4),
    outputTokens: outputTokens ?? estimateTokens(output),
    estimated,
    stopReason,
  };
}

/** Models offered by the provider (also used as a connection test). */
export async function listModels(agent: AgentRuntime, signal?: AbortSignal): Promise<string[]> {
  if (agent.provider === 'claude-cli') {
    const cli = await import('./claude-cli');
    const status = await cli.claudeCliStatus();
    if (!status.installed) throw new ProviderError('Claude Code is not installed on this server.', 424);
    if (status.error) throw new ProviderError(`Claude Code does not start: ${status.error}`, 424);
    if (status.loggedIn === false) throw new ProviderError('Claude Code is not signed in on this server: run "claude" there to sign in.', 424);
    return cli.CLAUDE_CLI_MODELS;
  }
  const label = LABELS[agent.provider];
  if (agent.provider === 'anthropic' && !agent.apiKey) throw new ProviderError('An API key is required.', 400);
  const url = agent.provider === 'anthropic' ? `${base(agent)}/v1/models?limit=100`
    : agent.provider === 'openai' ? `${base(agent)}/models` : `${base(agent)}/api/tags`;
  const response = await call(agent.environmentId, url, { headers: headers(agent), signal }, label);
  const body = await response.json().catch(() => null) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string; model?: string }> } | null;
  const ids = agent.provider === 'ollama'
    ? (body?.models ?? []).map((model) => model.name ?? model.model)
    : (body?.data ?? []).map((model) => model.id);
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && !!id))].sort();
}
