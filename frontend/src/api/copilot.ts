import { apiRequest, apiStream } from "./http";

export type ProviderKind = "anthropic" | "openai" | "ollama" | "claude-cli";

export type CopilotAgent = {
  id: string; name: string; provider: ProviderKind; baseUrl: string; defaultModel: string; models: string[];
  systemPrompt: string; enabled: boolean; hasApiKey: boolean; createdAt: string; updatedAt: string;
};
/** What a member sees of an agent: only its name. The provider and model behind it are hidden from them. */
export type CopilotAgentSummary = Pick<CopilotAgent, "id" | "name" | "enabled">;
/** Administrators of the environment receive the whole configuration, members the summary. */
export type CopilotAgentEntry = CopilotAgent | CopilotAgentSummary;
export const isConfiguredAgent = (agent: CopilotAgentEntry): agent is CopilotAgent => "provider" in agent;
/** `apiKey`: absent keeps the stored key, "" removes it. */
export type CopilotAgentInput = Partial<Omit<CopilotAgent, "id" | "hasApiKey" | "createdAt" | "updatedAt">> & { apiKey?: string };

export type CopilotConversation = {
  id: string; title: string; agentId: string | null; model: string | null; createdAt: string; updatedAt: string; messageCount: number;
};
export type CopilotMessage = {
  id: string; role: "user" | "assistant"; content: string; agentId: string | null; agentName: string | null; model: string | null;
  inputTokens: number; outputTokens: number; estimated: boolean; status: "ok" | "error" | "aborted"; error: string | null;
  durationMs: number | null; createdAt: string;
};

type Totals = { calls: number; errors: number; inputTokens: number; outputTokens: number; estimatedCalls: number; durationMs: number };
export type CopilotUsage = {
  range: { from: string; to: string; bucket: "hour" | "day"; groupBy: "agent" | "model"; scope: "me" | "environment" };
  totals: Totals;
  series: Array<{ bucket: string; key: string; inputTokens: number; outputTokens: number; calls: number }>;
  byAgent: Array<Totals & { agentId: string | null; agentName: string; provider: string }>;
  byModel: Array<Totals & { model: string; provider: string }>;
  byUser: Array<Totals & { owner: string }>;
  recent: Array<{ createdAt: string; owner: string; agentName: string; provider: string; model: string; inputTokens: number; outputTokens: number; estimated: boolean; durationMs: number; status: string }>;
};

export const fetchAgents = (): Promise<CopilotAgentEntry[]> => apiRequest("/copilot/agents");
export const createAgent = (body: CopilotAgentInput): Promise<CopilotAgent> => apiRequest("/copilot/agents", { method: "POST", body });
export const updateAgent = (id: string, body: CopilotAgentInput): Promise<CopilotAgent> => apiRequest(`/copilot/agents/${id}`, { method: "PATCH", body });
export const deleteAgent = (id: string): Promise<void> => apiRequest(`/copilot/agents/${id}`, { method: "DELETE" });
/** Lists the provider's models: a saved agent (with optional unsaved changes) or a draft. */
export const testAgent = (id: string | null, body: CopilotAgentInput = {}): Promise<{ models: string[]; durationMs: number }> =>
  apiRequest(id ? `/copilot/agents/${id}/test` : "/copilot/agents/test", { method: "POST", body });
export const fetchAgentModels = (id: string): Promise<string[]> => apiRequest(`/copilot/agents/${id}/models`);

export const fetchConversations = (): Promise<CopilotConversation[]> => apiRequest("/copilot/conversations");
export const fetchConversation = (id: string): Promise<{ conversation: CopilotConversation; messages: CopilotMessage[] }> =>
  apiRequest(`/copilot/conversations/${id}`);
export const createConversation = (body: { title?: string; agentId?: string | null; model?: string | null } = {}): Promise<CopilotConversation> =>
  apiRequest("/copilot/conversations", { method: "POST", body });
export const updateConversation = (id: string, body: { title?: string; agentId?: string | null; model?: string | null }): Promise<CopilotConversation> =>
  apiRequest(`/copilot/conversations/${id}`, { method: "PATCH", body });
export const deleteConversation = (id: string): Promise<void> => apiRequest(`/copilot/conversations/${id}`, { method: "DELETE" });

export const fetchUsage = (params: { from: string; to: string; bucket: "hour" | "day"; groupBy: "agent" | "model"; scope: "me" | "environment" }): Promise<CopilotUsage> => {
  const query = new URLSearchParams({ ...params, tzOffset: String(-new Date().getTimezoneOffset()) });
  return apiRequest(`/copilot/usage?${query}`);
};

export type ChatStreamHandlers = {
  onStart?: (data: { userMessage: CopilotMessage; agent: { id: string; name: string } }) => void;
  onDelta: (text: string) => void;
  onDone: (message: CopilotMessage) => void;
  onError: (error: string, message?: CopilotMessage) => void;
};

/** Sends a message and reads the streamed answer (Server-Sent Events). Abort `signal` to stop the model. */
export async function sendMessage(conversationId: string, body: { content: string; agentId: string }, handlers: ChatStreamHandlers, signal?: AbortSignal): Promise<void> {
  const response = await apiStream(`/copilot/conversations/${conversationId}/messages`, { method: "POST", body, signal });
  if (!response.body) throw new Error("Streaming is not supported by this browser.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const dispatch = (block: string) => {
    const event = /^event: (.*)$/m.exec(block)?.[1];
    const raw = /^data: (.*)$/m.exec(block)?.[1];
    if (!event || raw === undefined) return;
    const data = JSON.parse(raw);
    if (event === "start") handlers.onStart?.(data);
    else if (event === "delta") handlers.onDelta(data.text);
    else if (event === "done") handlers.onDone(data.message);
    else if (event === "error") handlers.onError(data.error, data.message);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf("\n\n")) >= 0) {
      dispatch(buffer.slice(0, index));
      buffer = buffer.slice(index + 2);
    }
  }
  if (buffer.trim()) dispatch(buffer);
}

export const PROVIDER_LABELS: Record<ProviderKind, string> = {
  anthropic: "Anthropic (Claude)", openai: "OpenAI-compatible", ollama: "Ollama (local)", "claude-cli": "Claude Code (CLI)",
};

/** Claude Code CLI on this server: installed version and sign-in state (no account details). */
export type ClaudeCliStatus = {
  installed: boolean; path: string | null; version: string | null;
  loggedIn: boolean | null; authMethod: string | null; subscriptionType: string | null; error: string | null;
};
export const fetchClaudeCliStatus = (): Promise<ClaudeCliStatus> => apiRequest("/copilot/claude-cli/status");

// ── Ollama administration ─────────────────────────────────────────────────────

/** A saved Ollama agent's server, or an explicit URL (draft / default local server). */
export type OllamaSource = { agentId?: string; baseUrl?: string };
export type OllamaModel = {
  name: string; size: number; digest: string; modifiedAt: string;
  family: string | null; parameterSize: string | null; quantization: string | null; format: string | null;
};
export type OllamaStatus = {
  baseUrl: string; local: boolean; reachable: boolean; error: string | null; latencyMs: number | null;
  version: string | null; latestVersion: string | null; updateAvailable: boolean | null; releaseUrl: string | null;
  cli: { path: string; version: string | null } | null;
  service: "active" | "inactive" | "failed" | "unknown" | null;
  host: { cpus: number; memoryBytes: number; freeMemoryBytes: number; platform: string } | null;
  models: OllamaModel[];
  running: Array<{ name: string; size: number; sizeVram: number; expiresAt: string | null; contextLength: number | null }>;
  /** Updating this server's Ollama from ServerHub (server administrators, system instance only). */
  upgrade: { available: boolean; reason: string | null; state: OllamaUpgradeState | null };
};
export type OllamaUpgradeState = {
  running: boolean; startedAt: string | null; finishedAt: string | null; startedBy: string | null;
  ok: boolean | null; error: string | null; fromVersion: string | null; toVersion: string | null; log: string[];
};
export type OllamaModelUpdate = { name: string; status: "up-to-date" | "update-available" | "unknown"; reason?: string };
export type OllamaModelDetails = {
  name: string; family: string | null; parameterSize: string | null; quantization: string | null; format: string | null;
  contextLength: number | null; capabilities: string[]; parameters: string; license: string; modifiedAt: string | null;
};
export type OllamaPullProgress = { status: string; digest?: string; total?: number; completed?: number };

const sourceQuery = (source: OllamaSource) => new URLSearchParams(Object.entries(source).filter(([, value]) => value) as Array<[string, string]>);
export const fetchOllamaStatus = (source: OllamaSource, signal?: AbortSignal): Promise<OllamaStatus> =>
  apiRequest(`/copilot/ollama/status?${sourceQuery(source)}`, { signal });
export const checkOllamaUpdates = (source: OllamaSource, models?: string[]): Promise<OllamaModelUpdate[]> =>
  apiRequest("/copilot/ollama/updates", { method: "POST", body: { ...source, models } });
export const fetchOllamaModel = (source: OllamaSource, model: string): Promise<OllamaModelDetails> =>
  apiRequest("/copilot/ollama/show", { method: "POST", body: { ...source, model } });
export const deleteOllamaModel = (source: OllamaSource, model: string): Promise<void> =>
  apiRequest("/copilot/ollama/delete", { method: "POST", body: { ...source, model } });

/** Downloads (or updates) a model; abort `signal` to cancel. Resolves when Ollama reports success. */
export async function pullOllamaModel(source: OllamaSource, model: string, onProgress: (progress: OllamaPullProgress) => void, signal?: AbortSignal): Promise<void> {
  const response = await apiStream("/copilot/ollama/pull", { method: "POST", body: { ...source, model }, signal });
  if (!response.body) throw new Error("Streaming is not supported by this browser.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let outcome: { ok: true } | { ok: false; error: string } | null = null;
  const dispatch = (block: string) => {
    const event = /^event: (.*)$/m.exec(block)?.[1];
    const raw = /^data: (.*)$/m.exec(block)?.[1];
    if (!event || raw === undefined) return;
    const data = JSON.parse(raw);
    if (event === "progress") onProgress(data);
    else if (event === "done") outcome = { ok: true };
    else if (event === "error") outcome = { ok: false, error: data.error };
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf("\n\n")) >= 0) { dispatch(buffer.slice(0, index)); buffer = buffer.slice(index + 2); }
  }
  if (buffer.trim()) dispatch(buffer);
  const result = outcome as { ok: true } | { ok: false; error: string } | null;
  if (!result) throw new Error("The download was interrupted.");
  if (!result.ok) throw new Error(result.error);
}

/** Starts the update of this server's Ollama (official install script); poll `fetchOllamaUpgrade` for its log. */
export const startOllamaUpgrade = (): Promise<OllamaUpgradeState> => apiRequest("/copilot/ollama/upgrade", { method: "POST" });
export const fetchOllamaUpgrade = (): Promise<OllamaUpgradeState> => apiRequest("/copilot/ollama/upgrade");
