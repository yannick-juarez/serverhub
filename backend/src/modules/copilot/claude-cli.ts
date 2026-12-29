import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ChatRequest, StreamResult } from './providers';
import { ProviderError } from './providers';

/**
 * Claude Code CLI (`claude -p`) as a Copilot provider: the server runs the CLI with the account it is signed in
 * with (Claude subscription or API key), so no key is stored in ServerHub.
 *
 * Each answer is a fresh, sandboxed run: no tools (no shell, no file access), no MCP servers, no slash commands or
 * skills, no settings or CLAUDE.md files, an empty temporary working directory and no saved session. The agent's
 * instructions replace Claude Code's own system prompt, so the CLI answers as a plain chat model.
 */
const run = promisify(execFile);
const ANSWER_TIMEOUT_MS = 10 * 60_000;
/** Model aliases the CLI resolves to the latest model of each family. Full model names work too. */
export const CLAUDE_CLI_MODELS = ['sonnet', 'opus', 'haiku', 'fable'];

export type ClaudeCliStatus = {
  installed: boolean; path: string | null; version: string | null;
  loggedIn: boolean | null; authMethod: string | null; subscriptionType: string | null; error: string | null;
};

/** The CLI binary: CLAUDE_CLI_PATH, the PATH, or the default per-user install (absent from service PATHs). */
export async function findClaudeCli(): Promise<string | null> {
  if (process.env.CLAUDE_CLI_PATH) return existsSync(process.env.CLAUDE_CLI_PATH) ? process.env.CLAUDE_CLI_PATH : null;
  try {
    const { stdout } = await run('which', ['claude'], { timeout: 3000 });
    if (stdout.trim()) return stdout.trim();
  } catch { /* not on the PATH */ }
  for (const candidate of [path.join(os.homedir(), '.local/bin/claude'), path.join(os.homedir(), '.claude/local/claude'), '/usr/local/bin/claude']) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Installed version and sign-in state; only non-identifying fields of `claude auth status` are kept. */
export async function claudeCliStatus(): Promise<ClaudeCliStatus> {
  const binary = await findClaudeCli();
  const empty = { loggedIn: null, authMethod: null, subscriptionType: null };
  if (!binary) return { installed: false, path: null, version: null, ...empty, error: null };
  let version: string | null = null;
  try {
    const { stdout } = await run(binary, ['--version'], { timeout: 10_000 });
    version = stdout.trim().split(/\s+/)[0] || null;
  } catch (error) {
    return { installed: true, path: binary, version: null, ...empty, error: error instanceof Error ? error.message.split('\n')[0] : 'The CLI does not start.' };
  }
  try {
    const { stdout } = await run(binary, ['auth', 'status', '--json'], { timeout: 15_000 });
    const auth = JSON.parse(stdout) as { loggedIn?: boolean; authMethod?: string; subscriptionType?: string };
    return { installed: true, path: binary, version, loggedIn: auth.loggedIn === true, authMethod: auth.authMethod ?? null, subscriptionType: auth.subscriptionType ?? null, error: null };
  } catch (error) {
    // `auth status` exits non-zero when signed out, with the JSON on stdout.
    const stdout = (error as { stdout?: string }).stdout;
    try {
      const auth = JSON.parse(stdout ?? '') as { loggedIn?: boolean; authMethod?: string };
      return { installed: true, path: binary, version, loggedIn: auth.loggedIn === true, authMethod: auth.authMethod ?? null, subscriptionType: null, error: null };
    } catch {
      return { installed: true, path: binary, version, ...empty, error: null };
    }
  }
}

/** The CLI takes one prompt: earlier turns are given as a transcript, followed by the message to answer. */
export function cliPrompt(messages: ChatRequest['messages']): string {
  const last = messages[messages.length - 1];
  if (messages.length <= 1) return last?.content ?? '';
  const transcript = messages.slice(0, -1)
    .map((message) => `<${message.role}>\n${message.content}\n</${message.role}>`).join('\n');
  return `<conversation>\n${transcript}\n</conversation>\n\nContinue the conversation above: reply to this message.\n\n${last.content}`;
}

export async function streamClaudeCli(request: ChatRequest, onDelta: (text: string) => void, signal?: AbortSignal): Promise<StreamResult> {
  const binary = await findClaudeCli();
  if (!binary) throw new ProviderError('Claude Code is not installed on this server.', 424);
  if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
  const directory = await mkdtemp(path.join(os.tmpdir(), 'serverhub-claude-'));
  const args = [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--setting-sources', '', '--no-session-persistence',
    '--model', request.model,
    '--system-prompt', request.system.trim() || 'You are a helpful assistant.',
  ];
  try {
    return await new Promise<StreamResult>((resolve, reject) => {
      const child = spawn(binary, args, { cwd: directory, env: { ...process.env, NO_COLOR: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
      let buffer = '';
      let stderr = '';
      let streamed = false;
      let result: { usage?: Record<string, number>; is_error?: boolean; result?: string; subtype?: string; stop_reason?: string } | null = null;
      let aborted = false;
      const abort = () => { aborted = true; child.kill('SIGTERM'); };
      signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => { stderr += '\nTimed out after 10 minutes.'; child.kill('SIGTERM'); }, ANSWER_TIMEOUT_MS);

      const handle = (line: string) => {
        let event: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
        try { event = JSON.parse(line); } catch { return; }
        if (event.type === 'stream_event' && event.event?.type === 'content_block_delta' && event.event.delta?.type === 'text_delta') {
          streamed = true;
          onDelta(String(event.event.delta.text ?? ''));
        } else if (event.type === 'assistant' && !streamed) {
          // Without partial messages (older CLIs), the text arrives in whole assistant messages.
          for (const block of event.message?.content ?? []) if (block.type === 'text' && block.text) onDelta(String(block.text));
        } else if (event.type === 'result') {
          result = event;
        }
      };
      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        let index: number;
        while ((index = buffer.indexOf('\n')) >= 0) { handle(buffer.slice(0, index).trim()); buffer = buffer.slice(index + 1); }
      });
      child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4000); });
      child.on('error', (error) => { clearTimeout(timer); reject(new ProviderError(`Claude Code could not start: ${error.message}`)); });
      child.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (buffer.trim()) handle(buffer.trim());
        if (aborted) return reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        const final = result as typeof result;
        if (!final || final.is_error || code !== 0) {
          const detail = (final?.is_error && final.result) || stderr.trim().split('\n').filter(Boolean).pop() || `exit code ${code}`;
          const signedOut = /log ?in|logged out|authenticat|oauth|api key/i.test(detail);
          return reject(new ProviderError(signedOut ? `Claude Code is not signed in on this server (run "claude" there to sign in): ${detail}` : `Claude Code failed: ${detail}`, signedOut ? 424 : 502));
        }
        const usage = final.usage ?? {};
        resolve({
          // Cached prompt tokens are still input tokens of the request.
          inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
          outputTokens: usage.output_tokens ?? 0, estimated: !final.usage, stopReason: final.stop_reason ?? final.subtype ?? null,
        });
      });
      child.stdin.end(cliPrompt(request.messages));
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
