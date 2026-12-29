import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-copilot-test-'));
process.chdir(temporaryDirectory);
let server: Server;
let fake: Server;
let origin: string;
let fakeOrigin: string;
let secret: string;
let environmentId: string;
let closeDb: () => void;
const errors: unknown[] = [];
const seen: Array<{ path: string; body: any; authorization?: string }> = []; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fake model server speaking the Ollama (/api/*) and OpenAI (/v1/*) streaming protocols. */
function startFake(): Promise<void> {
  fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      seen.push({ path: req.url ?? '', body, authorization: req.headers.authorization });
      if (req.url === '/api/tags') { res.end(JSON.stringify({ models: [{ name: 'llama3:8b' }, { name: 'qwen2:7b' }] })); return; }
      if (req.url === '/install.sh') { res.end('#!/bin/sh\necho ">>> Installing ollama to /usr/local"\nprintf "\\033[1m####   25%%\\r##########  100%%\\033[0m\\n"\necho ">>> The Ollama API is now available at 127.0.0.1:11434."\n'); return; }
      if (req.url === '/api/version') { res.end(JSON.stringify({ version: '0.15.6' })); return; }
      if (req.url === '/api/ps') { res.end(JSON.stringify({ models: [{ name: 'llama3:8b', size: 5e9, size_vram: 0, expires_at: '2030-01-01T00:00:00Z' }] })); return; }
      if (req.url === '/api/show') { res.end(JSON.stringify({ details: { family: 'llama', parameter_size: '8B' }, model_info: { 'llama.context_length': 8192 }, capabilities: ['completion'] })); return; }
      if (req.url === '/api/delete') { res.statusCode = body.model === 'llama3:8b' ? 200 : 404; res.end('{}'); return; }
      if (req.url === '/api/pull') {
        res.setHeader('content-type', 'application/x-ndjson');
        if (body.model === 'missing:1b') { res.end(`${JSON.stringify({ error: 'pull model manifest: file does not exist' })}\n`); return; }
        for (const event of [{ status: 'pulling manifest' }, { status: 'pulling abc', digest: 'sha256:abc', total: 100, completed: 50 }, { status: 'pulling abc', digest: 'sha256:abc', total: 100, completed: 100 }, { status: 'success' }]) res.write(`${JSON.stringify(event)}\n`);
        res.end();
        return;
      }
      if (req.url === '/v1/models') {
        if (req.headers.authorization !== 'Bearer sk-good') { res.statusCode = 401; res.end(JSON.stringify({ error: { message: 'bad key' } })); return; }
        res.end(JSON.stringify({ data: [{ id: 'gpt-test' }] })); return;
      }
      if (req.url === '/api/chat') {
        const last = body.messages[body.messages.length - 1].content as string;
        if (last === 'fail') { res.statusCode = 404; res.end(JSON.stringify({ error: `model "${body.model}" not found` })); return; }
        res.setHeader('content-type', 'application/x-ndjson');
        if (last.endsWith('slow')) {
          res.write(`${JSON.stringify({ message: { content: 'partial ' }, done: false })}\n`);
          const timer = setInterval(() => res.write(`${JSON.stringify({ message: { content: '.' }, done: false })}\n`), 20);
          res.on('close', () => clearInterval(timer));
          return;
        }
        res.write(`${JSON.stringify({ message: { content: 'Hello' }, done: false })}\n`);
        res.write(`${JSON.stringify({ message: { content: ' world' }, done: false })}\n`);
        res.end(`${JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 })}\n`);
        return;
      }
      if (req.url === '/v1/chat/completions') {
        res.setHeader('content-type', 'text/event-stream');
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Bon' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'jour' }, finish_reason: 'stop' }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 2 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((resolve) => fake.listen(0, '127.0.0.1', () => { fakeOrigin = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; resolve(); }));
}

before(async () => {
  await startFake();
  process.env.OLLAMA_INSTALL_SCRIPT_URL = `${fakeOrigin}/install.sh`;
  process.env.OLLAMA_SYSTEM_URL = fakeOrigin;
  process.env.OLLAMA_UPDATE_CHECK = 'off';
  const { copilotRouter } = await import('../src/modules/copilot/copilot.routes');
  const { config } = await import('../src/config/env');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  for (const username of ['Alice', 'Bob', 'Carol']) await createUser(username, 'password', 'none');
  const actor = { username: 'Alice', is_admin: false };
  environmentId = environments.createEnvironment({ ...actor, is_admin: true }, { name: 'AI', description: '', color: '#3b82f6', banner: null, apps: null }).id;
  environments.addMember(actor, environmentId, 'Bob', 'member');
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/copilot', requireAuth, requireEnvironment, copilotRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 500) errors.push(error);
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/copilot`;
});
after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (fake) { fake.closeAllConnections(); await new Promise<void>((resolve) => fake.close(() => resolve())); }
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
  assert.deepEqual(errors, []);
});

const headers = (user: string | null, isAdmin = false) => ({
  'Content-Type': 'application/json', 'X-Environment-Id': environmentId,
  ...(user ? { Authorization: `Bearer ${jwt.sign({ username: isAdmin ? 'admin' : user, is_admin: isAdmin }, secret)}` } : {}),
});
async function request<T>(user: string | null, route: string, method = 'GET', body?: unknown, expected = 200): Promise<T> {
  const response = await fetch(`${origin}${route}`, { method, headers: headers(user), body: body === undefined ? undefined : JSON.stringify(body) });
  const envelope = await response.json() as { success: boolean; data: T; error?: string };
  assert.equal(response.status, expected, JSON.stringify(envelope));
  return envelope.data;
}
type Event = { event: string; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function chat(user: string, conversationId: string, body: unknown, abortAfterFirstDelta = false): Promise<Event[]> {
  const controller = new AbortController();
  const response = await fetch(`${origin}/conversations/${conversationId}/messages`, { method: 'POST', headers: headers(user), body: JSON.stringify(body), signal: controller.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
  const events: Event[] = [];
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index); buffer = buffer.slice(index + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
        const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null');
        events.push({ event, data });
        if (abortAfterFirstDelta && event === 'delta') { controller.abort(); await reader.cancel().catch(() => undefined); return events; }
      }
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') throw error;
  }
  return events;
}

type Agent = { id: string; name: string; provider: string; hasApiKey: boolean; enabled: boolean; models: string[] };

test('only environment administrators manage agents; API keys are never returned', async () => {
  await request(null, '/agents', 'GET', undefined, 401);
  await request('Bob', '/agents', 'POST', { name: 'X', provider: 'ollama', defaultModel: 'llama3:8b' }, 403);
  await request('Carol', '/agents', 'GET', undefined, 403);
  await request('Alice', '/agents', 'POST', { name: 'Claude', provider: 'anthropic', defaultModel: 'claude-sonnet-5-5' }, 400);
  await request('Alice', '/agents', 'POST', { name: 'Bad', provider: 'ollama', defaultModel: 'm', baseUrl: 'file:///etc' }, 400);
  const agent = await request<Agent & { apiKey?: string }>('Alice', '/agents', 'POST', {
    name: 'OpenAI', provider: 'openai', baseUrl: `${fakeOrigin}/v1`, defaultModel: 'gpt-test', apiKey: 'sk-good',
  }, 201);
  assert.equal(agent.hasApiKey, true);
  assert.equal(agent.apiKey, undefined);
  const listed = await request<Array<Agent & { apiKey?: string }>>('Bob', '/agents');
  assert.equal(listed.length, 1);
  assert.equal(listed[0].apiKey, undefined);
  // The stored key is reused by tests; a draft with a wrong key fails with the provider's message.
  assert.deepEqual((await request<{ models: string[] }>('Alice', `/agents/${agent.id}/test`, 'POST', {})).models, ['gpt-test']);
  const failure = await fetch(`${origin}/agents/test`, { method: 'POST', headers: headers('Alice'), body: JSON.stringify({ provider: 'openai', baseUrl: `${fakeOrigin}/v1`, apiKey: 'sk-bad' }) });
  assert.equal(failure.status, 424);
  assert.match((await failure.json() as { error: string }).error, /bad key/);
  // Renaming keeps the key; an empty key removes it.
  assert.equal((await request<Agent>('Alice', `/agents/${agent.id}`, 'PATCH', { name: 'OpenAI 2' })).hasApiKey, true);
  assert.equal((await request<Agent>('Alice', `/agents/${agent.id}`, 'PATCH', { apiKey: '' })).hasApiKey, false);
  await request('Alice', `/agents/${agent.id}`, 'PATCH', { apiKey: 'sk-good' });
});

test('chat streams answers, keeps history and logs provider token counts', async () => {
  const ollama = await request<Agent>('Alice', '/agents', 'POST', {
    name: 'Local', provider: 'ollama', baseUrl: fakeOrigin, defaultModel: 'llama3:8b', systemPrompt: 'Be brief.',
  }, 201);
  assert.deepEqual(await request<string[]>('Alice', `/agents/${ollama.id}/models`), ['llama3:8b', 'qwen2:7b']);
  // Agents are opaque to members: a name only, never the provider, address or model behind it.
  await request('Bob', `/agents/${ollama.id}/models`, 'GET', undefined, 403);
  const seenByMember = await request<Array<Record<string, unknown>>>('Bob', '/agents');
  assert.ok(seenByMember.length > 0 && seenByMember.every((agent) => Object.keys(agent).sort().join() === 'enabled,id,name'));
  const conversation = await request<{ id: string; title: string }>('Bob', '/conversations', 'POST', { agentId: ollama.id }, 201);
  await request('Alice', `/conversations/${conversation.id}`, 'GET', undefined, 404);

  const events = await chat('Bob', conversation.id, { content: 'Say hello', model: 'some-other-model' });
  assert.deepEqual(events.map((event) => event.event), ['start', 'delta', 'delta', 'done']);
  assert.equal(events[3].data.message.content, 'Hello world');
  assert.equal(events[3].data.message.inputTokens, 12);
  assert.equal(events[3].data.message.outputTokens, 3);
  assert.equal(events[3].data.message.estimated, false);
  assert.deepEqual(seen.at(-1)?.body.messages, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Say hello' }]);
  assert.equal(seen.at(-1)?.body.model, 'llama3:8b', 'the agent\'s model is used, whatever the client asks');
  assert.equal(events[0].data.agent.provider, undefined);
  assert.equal(events[3].data.message.model, null);

  // A second turn with another agent and model sends the whole history.
  const openai = (await request<Agent[]>('Alice', '/agents')).find((agent) => agent.provider === 'openai')!;
  const second = await chat('Bob', conversation.id, { content: 'En français', agentId: openai.id });
  assert.equal(second.at(-1)?.data.message.content, 'Bonjour');
  assert.equal(seen.at(-1)?.authorization, 'Bearer sk-good');
  assert.deepEqual(seen.at(-1)?.body.messages.map((message: { role: string }) => message.role), ['user', 'assistant', 'user']);
  assert.deepEqual(seen.at(-1)?.body.stream_options, { include_usage: true });

  const detail = await request<{ conversation: { title: string; agentId: string; model: string }; messages: Array<{ role: string }> }>('Bob', `/conversations/${conversation.id}`);
  assert.equal(detail.conversation.title, 'Say hello');
  assert.equal(detail.conversation.agentId, openai.id);
  assert.equal(detail.conversation.model, null);
  assert.equal(seen.at(-1)?.body.model, 'gpt-test');
  assert.equal(detail.messages.length, 4);

  // Provider failures are streamed as an error and saved; stopping keeps the partial answer.
  const failed = await chat('Bob', conversation.id, { content: 'fail', agentId: ollama.id });
  assert.equal(failed.at(-1)?.event, 'error');
  assert.match(failed.at(-1)?.data.error, /^Local could not answer/);
  assert.doesNotMatch(JSON.stringify(failed.at(-1)?.data), /not found|llama3|127\.0\.0\.1/);
  await new Promise<void>((resolve, reject) => {
    const url = new URL(`${origin}/conversations/${conversation.id}/messages`);
    const outgoing = http.request(url, { method: 'POST', headers: headers('Bob') }, (incoming) => {
      incoming.on('data', (chunk: Buffer) => { if (chunk.toString().includes('event: delta')) { outgoing.destroy(); resolve(); } });
    });
    outgoing.on('error', (error) => { if (!outgoing.destroyed) reject(error); });
    outgoing.end(JSON.stringify({ content: 'slow', agentId: ollama.id }));
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const messages = (await request<{ messages: Array<{ status: string; content: string }> }>('Bob', `/conversations/${conversation.id}`)).messages;
  assert.equal(messages.at(-1)?.status, 'aborted');
  assert.match(messages.at(-1)?.content ?? '', /^partial/);

  // Usage: personal by default, the whole environment for administrators only.
  const usage = await request<any>('Bob', '/usage?bucket=hour&groupBy=model'); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(usage.range.groupBy, 'agent', 'members only see usage by agent');
  assert.deepEqual(usage.byModel, []);
  assert.ok(usage.recent.every((row: { model: string; provider: string }) => row.model === '' && row.provider === ''));
  assert.equal(usage.totals.calls, 4);
  assert.equal(usage.totals.errors, 1);
  assert.ok(usage.totals.inputTokens >= 32);
  assert.ok(usage.series.every((row: { bucket: string }) => /^\d{4}-\d\d-\d\dT\d\d:00$/.test(row.bucket)));
  await request('Bob', '/usage?scope=environment', 'GET', undefined, 403);
  const environment = await request<any>('Alice', '/usage?scope=environment'); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual(environment.byUser.map((row: { owner: string }) => row.owner), ['bob']);
  assert.deepEqual(environment.byModel.map((row: { model: string }) => row.model).sort(), ['gpt-test', 'llama3:8b']);
  assert.equal((await request<any>('Alice', '/usage')).totals.calls, 0); // eslint-disable-line @typescript-eslint/no-explicit-any

  // Disabled agents refuse new messages; deleting a conversation removes it.
  await request('Alice', `/agents/${ollama.id}`, 'PATCH', { enabled: false });
  await request('Bob', `/conversations/${conversation.id}/messages`, 'POST', { content: 'hi', agentId: ollama.id }, 409);
  await request('Bob', `/conversations/${conversation.id}`, 'DELETE');
  assert.deepEqual(await request('Bob', '/conversations'), []);
});

test('Ollama administration: status, details, pulls with progress, deletion, administrators only', async () => {
  const query = `?baseUrl=${encodeURIComponent(fakeOrigin)}`;
  await request('Bob', `/ollama/status${query}`, 'GET', undefined, 403);
  const status = await request<any>('Alice', `/ollama/status${query}`); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(status.reachable, true);
  assert.equal(status.version, '0.15.6');
  assert.equal(status.local, true);
  assert.deepEqual(status.models.map((model: { name: string }) => model.name), ['llama3:8b', 'qwen2:7b']);
  assert.equal(status.running[0].name, 'llama3:8b');
  const down = await request<any>('Alice', '/ollama/status?baseUrl=http%3A%2F%2F127.0.0.1%3A9'); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(down.reachable, false);
  assert.match(down.error, /not reachable/);
  await request('Alice', '/ollama/status?baseUrl=ftp%3A%2F%2Fx', 'GET', undefined, 400);

  const details = await request<{ contextLength: number; parameterSize: string }>('Alice', '/ollama/show', 'POST', { baseUrl: fakeOrigin, model: 'llama3:8b' });
  assert.equal(details.contextLength, 8192);
  await request('Alice', '/ollama/show', 'POST', { baseUrl: fakeOrigin, model: 'bad name!' }, 400);

  const pull = async (model: string) => {
    const response = await fetch(`${origin}/ollama/pull`, { method: 'POST', headers: headers('Alice'), body: JSON.stringify({ baseUrl: fakeOrigin, model }) });
    return (await response.text()).split('\n\n').filter(Boolean).map((block) => /^event: (.*)$/m.exec(block)?.[1]);
  };
  const events = await pull('tinyllama:1b');
  assert.equal(events[0], 'progress');
  assert.equal(events.at(-1), 'done');
  assert.deepEqual(await pull('missing:1b'), ['error']);

  await request('Alice', '/ollama/delete', 'POST', { baseUrl: fakeOrigin, model: 'llama3:8b' });
  await request('Alice', '/ollama/delete', 'POST', { baseUrl: fakeOrigin, model: 'other:1b' }, 404);
  // Models hosted outside the Ollama registry are not checked.
  const { parseModelName, compareVersions } = await import('../src/modules/copilot/ollama.service');
  assert.deepEqual(parseModelName('hf.co/org/model:Q4'), { host: 'hf.co', namespace: 'org', model: 'model', tag: 'Q4' });
  assert.deepEqual(parseModelName('llama3.2'), { host: 'registry.ollama.ai', namespace: 'library', model: 'llama3.2', tag: 'latest' });
  assert.equal(compareVersions('0.40.24', '0.15.6'), 1);
  assert.equal(compareVersions('0.15.6', '0.15.6'), 0);
});

test('updating the system Ollama: server administrators only, one run at a time, with its log', async () => {
  const call = async (isAdmin: boolean, method: string, expected: number) => {
    const response = await fetch(`${origin}/ollama/upgrade`, { method, headers: headers('Alice', isAdmin) });
    assert.equal(response.status, expected);
    return (await response.json() as { data: any }).data; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  // An environment administrator is not a server administrator.
  await call(false, 'POST', 403);
  const asEnvironmentAdmin = await request<any>('Alice', `/ollama/status?baseUrl=${encodeURIComponent(fakeOrigin)}`); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(asEnvironmentAdmin.upgrade.available, false);
  assert.match(asEnvironmentAdmin.upgrade.reason, /server administrators/);
  const other = await request<any>('Alice', '/ollama/status?baseUrl=http%3A%2F%2F10.0.0.9%3A11434'); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(other.upgrade.state, null);

  const started = await call(true, 'POST', 202);
  assert.equal(started.running, true);
  await call(true, 'POST', 409);
  let state = started;
  for (let attempt = 0; attempt < 50 && state.running; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    state = await call(true, 'GET', 200);
  }
  assert.equal(state.ok, true, state.error);
  assert.equal(state.toVersion, '0.15.6');
  assert.equal(state.startedBy, 'admin');
  assert.ok(state.log.includes('>>> Installing ollama to /usr/local'));
  assert.ok(state.log.includes('##########  100%'), state.log.join('\n'));
  assert.ok(!state.log.some((line: string) => line.includes('\u001b')));
});

test('System Monitoring reads this server\'s Ollama: models by size, loaded models and memory', async () => {
  const { getOllamaMonitorStatus } = await import('../src/modules/monitoring/ollama.monitor');
  const status = await getOllamaMonitorStatus();
  assert.equal(status.available, true);
  if (!status.available) return;
  assert.equal(status.version, '0.15.6');
  assert.deepEqual(status.models.map((model) => model.name).sort(), ['llama3:8b', 'qwen2:7b']);
  assert.ok(status.models.every((model, index) => index === 0 || status.models[index - 1].size >= model.size), 'largest first');
  assert.equal(status.diskBytes, status.models.reduce((total, model) => total + model.size, 0));
  assert.deepEqual(status.running.map((model) => model.name), ['llama3:8b']);
  assert.equal(status.loadedBytes, 5e9);
  assert.equal(status.vramBytes, 0);
  assert.equal(JSON.stringify(status).includes('127.0.0.1'), false, 'no address in the monitoring payload');
});

test('Claude Code CLI agents: server administrators set them up, answers stream from a sandboxed run', async () => {
  const cli = path.join(temporaryDirectory, 'claude');
  const argsFile = path.join(temporaryDirectory, 'claude-args.json');
  writeFileSync(cli, `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'pro', email: 'someone@example.com' })); process.exit(0); }
let input = '';
process.stdin.on('data', (c) => input += c);
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify({ args, input, cwd: process.cwd() }));
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
  out({ type: 'system', subtype: 'init', tools: [], mcp_servers: [] });
  const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
  if (input.endsWith('slow')) { delta('partial'); setTimeout(() => {}, 60000); return; }
  if (input.endsWith('fail')) { out({ type: 'result', subtype: 'error', is_error: true, result: 'Invalid model' }); process.exit(1); }
  delta('Bon'); delta('jour');
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Bonjour', stop_reason: 'end_turn', usage: { input_tokens: 3, cache_creation_input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 7 } });
});
`);
  chmodSync(cli, 0o755);
  process.env.CLAUDE_CLI_PATH = cli;

  // Status: version and sign-in, never the account's e-mail.
  const status = await request<any>('Alice', '/claude-cli/status'); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(status.installed, true);
  assert.equal(status.version, '9.9.9');
  assert.equal(status.loggedIn, true);
  assert.equal(status.subscriptionType, 'pro');
  assert.equal(JSON.stringify(status).includes('example.com'), false);
  await request('Bob', '/claude-cli/status', 'GET', undefined, 403);

  // An environment administrator cannot set one up: it spends the server's Claude account.
  const body = { name: 'Reason', provider: 'claude-cli', defaultModel: 'sonnet', baseUrl: 'http://ignored', apiKey: 'ignored', systemPrompt: 'Be brief.' };
  const response = await fetch(`${origin}/agents`, { method: 'POST', headers: headers('Alice'), body: JSON.stringify(body) });
  assert.equal(response.status, 403);
  const created = await fetch(`${origin}/agents`, { method: 'POST', headers: headers('Alice', true), body: JSON.stringify(body) });
  assert.equal(created.status, 201);
  const agent = (await created.json() as { data: Agent }).data;
  assert.equal(agent.baseUrl, '');
  assert.equal(agent.hasApiKey, false);
  const patched = await fetch(`${origin}/agents/${agent.id}`, { method: 'PATCH', headers: headers('Alice'), body: JSON.stringify({ defaultModel: 'opus' }) });
  assert.equal(patched.status, 403);
  assert.deepEqual((await request<{ models: string[] }>('Alice', `/agents/${agent.id}/test`, 'POST', {})).models, ['sonnet', 'opus', 'haiku', 'fable']);

  // A member chats with it: streamed text, real token counts (cached input included), isolated run.
  const conversation = await request<{ id: string }>('Bob', '/conversations', 'POST', { agentId: agent.id }, 201);
  const events = await chat('Bob', conversation.id, { content: 'Salut', agentId: agent.id });
  assert.deepEqual(events.map((event) => event.event), ['start', 'delta', 'delta', 'done']);
  assert.equal(events[3].data.message.content, 'Bonjour');
  assert.equal(events[3].data.message.inputTokens, 123);
  assert.equal(events[3].data.message.outputTokens, 7);
  assert.equal(events[3].data.message.estimated, false);
  const run = JSON.parse(readFileSync(argsFile, 'utf8')) as { args: string[]; input: string; cwd: string };
  const flag = (name: string) => run.args[run.args.indexOf(name) + 1];
  assert.equal(flag('--tools'), '', 'no tools');
  assert.equal(flag('--setting-sources'), '');
  assert.equal(flag('--model'), 'sonnet');
  assert.equal(flag('--system-prompt'), 'Be brief.');
  for (const option of ['-p', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(run.args.includes(option), option);
  assert.equal(run.input, 'Salut');
  assert.match(run.cwd, /serverhub-claude-/);

  // The next turn carries the history as a transcript; failures and stops are handled like other providers.
  await chat('Bob', conversation.id, { content: 'Et encore', agentId: agent.id });
  const second = JSON.parse(readFileSync(argsFile, 'utf8')) as { input: string };
  assert.match(second.input, /<user>\nSalut\n<\/user>\n<assistant>\nBonjour\n<\/assistant>/);
  assert.ok(second.input.endsWith('Et encore'));
  const failed = await chat('Alice', (await request<{ id: string }>('Alice', '/conversations', 'POST', { agentId: agent.id }, 201)).id, { content: 'fail', agentId: agent.id });
  assert.equal(failed.at(-1)?.event, 'error');
  assert.match(failed.at(-1)?.data.error, /Claude Code failed: Invalid model/);
  await new Promise<void>((resolve, reject) => {
    const outgoing = http.request(new URL(`${origin}/conversations/${conversation.id}/messages`), { method: 'POST', headers: headers('Bob') }, (incoming) => {
      incoming.on('data', (chunk: Buffer) => { if (chunk.toString().includes('event: delta')) { outgoing.destroy(); resolve(); } });
    });
    outgoing.on('error', (error) => { if (!outgoing.destroyed) reject(error); });
    outgoing.end(JSON.stringify({ content: 'slow', agentId: agent.id }));
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const messages = (await request<{ messages: Array<{ status: string; content: string }> }>('Bob', `/conversations/${conversation.id}`)).messages;
  assert.equal(messages.at(-1)?.status, 'aborted');
  assert.equal(messages.at(-1)?.content, 'partial');
  delete process.env.CLAUDE_CLI_PATH;
});
