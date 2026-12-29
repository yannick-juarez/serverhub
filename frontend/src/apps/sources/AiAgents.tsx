import { useCallback, useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { SiAnthropic, SiOllama } from "react-icons/si";
import { HiOutlineCpuChip, HiOutlineSparkles } from "react-icons/hi2";
import { LuPencil, LuPlugZap, LuRefreshCw, LuTerminal, LuTrash2 } from "react-icons/lu";
import { getMe } from "../../api/settings";
import { createAgent, fetchClaudeCliStatus, isConfiguredAgent, testAgent, updateAgent, PROVIDER_LABELS, type ClaudeCliStatus, type CopilotAgent, type CopilotAgentEntry, type CopilotAgentInput, type ProviderKind } from "../../api/copilot";
import Button from "../../ui/Button";
import Modal from "../../ui/Modal";
import { useToaster } from "../../ui/toaster-context";
import Toggle from "../../ui/Toggle";
import Badge from "../../ui/Badge";
import { OllamaDetection, useOllamaStatus } from "../../core/copilot/ollama/OllamaManager";
import { formatBytes } from "../../core/copilot/ollama/format";
import { ContextMenuArea, ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import PasswordField from "../../ui/PasswordField";

const inputClass = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-100 outline-none focus:border-white/25";
const labelClass = "mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400";

export const AI_PROVIDERS: Array<{ id: ProviderKind; title: string; description: string }> = [
  { id: "anthropic", title: "Claude (Anthropic)", description: "Claude models through the Anthropic API, with your API key." },
  { id: "openai", title: "OpenAI-compatible API", description: "OpenAI, Mistral, Groq, OpenRouter, Gemini, LM Studio, vLLM…" },
  { id: "ollama", title: "Ollama (local)", description: "Models running on this server or your network with Ollama." },
  { id: "claude-cli", title: "Claude Code (CLI)", description: "The Claude Code CLI installed on this server, with the account it is signed in with." },
];

const DEFAULTS: Record<ProviderKind, { name: string; baseUrl: string; model: string; suggestions: string[] }> = {
  anthropic: { name: "Claude", baseUrl: "", model: "claude-sonnet-5-5", suggestions: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] },
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "", suggestions: [] },
  ollama: { name: "Ollama", baseUrl: "http://127.0.0.1:11434", model: "llama3.2", suggestions: [] },
  "claude-cli": { name: "Claude Code", baseUrl: "", model: "sonnet", suggestions: ["sonnet", "opus", "haiku", "fable"] },
};
const CLAUDE_CLI_INSTALL = "curl -fsSL https://claude.ai/install.sh | bash";

/** Claude Code on this server: detected version and sign-in, or how to install it. */
function ClaudeCliDetection({ status, error, onRefresh }: { status: ClaudeCliStatus | null; error: string; onRefresh: () => void }) {
  const ok = status?.installed && status.loggedIn !== false && !status.error;
  return <div className={`rounded-lg border px-3 py-2 text-xs ${!status && !error ? "border-white/10 text-slate-400" : ok ? "border-emerald-400/25 bg-emerald-500/5 text-emerald-100" : "border-amber-300/25 bg-amber-500/5 text-amber-100"}`}>
    <div className="flex items-center gap-2">
      <span className={`h-2 w-2 shrink-0 rounded-full ${!status ? "bg-slate-500" : ok ? "bg-emerald-400" : "bg-amber-300"}`} />
      <span className="min-w-0 flex-1">
        {error ? error : !status ? "Looking for Claude Code on this server…"
          : !status.installed ? "Claude Code is not installed on this server."
            : status.error ? `Claude Code does not start: ${status.error}`
              : status.loggedIn === false ? `Claude Code ${status.version ?? ""} is installed but not signed in.`
                : `Claude Code ${status.version ?? ""} detected${status.loggedIn ? ` · signed in${status.authMethod === "claude.ai" ? ` with a Claude${status.subscriptionType ? ` ${status.subscriptionType[0].toUpperCase()}${status.subscriptionType.slice(1)}` : ""} account` : status.authMethod ? ` (${status.authMethod})` : ""}` : ""}`}
      </span>
      <button type="button" aria-label="Detect again" title="Detect again" className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white" onClick={onRefresh}><LuRefreshCw className="h-3.5 w-3.5" /></button>
    </div>
    {status && !status.installed && <p className="mt-1.5 text-slate-400">Install it on the server with <code className="rounded bg-black/40 px-1 font-mono text-slate-200">{CLAUDE_CLI_INSTALL}</code>, then run <code className="rounded bg-black/40 px-1 font-mono text-slate-200">claude</code> once there to sign in.</p>}
    {status?.installed && status.loggedIn === false && <p className="mt-1.5 text-slate-400">Run <code className="rounded bg-black/40 px-1 font-mono text-slate-200">claude</code> on the server, as the user ServerHub runs as, to sign in.</p>}
  </div>;
}
const OPENAI_PRESETS = [
  { label: "OpenAI", url: "https://api.openai.com/v1" },
  { label: "Mistral", url: "https://api.mistral.ai/v1" },
  { label: "Groq", url: "https://api.groq.com/openai/v1" },
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1" },
  { label: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { label: "LM Studio", url: "http://127.0.0.1:1234/v1" },
];

export function AiProviderIcon({ provider, small = false }: { provider: ProviderKind; small?: boolean }) {
  const Icon = provider === "anthropic" ? SiAnthropic : provider === "ollama" ? SiOllama : provider === "claude-cli" ? LuTerminal : HiOutlineCpuChip;
  const color = provider === "anthropic" || provider === "claude-cli" ? "bg-orange-400/10 text-orange-200" : provider === "ollama" ? "bg-white/10 text-white" : "bg-violet-400/10 text-violet-200";
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-xl border border-white/10 ${small ? "h-9 w-9" : "h-12 w-12"} ${color}`}>
    <Icon className={small ? "h-4 w-4" : "h-6 w-6"} />
  </span>;
}

/** Creates or edits an AI agent usable in the Copilot. The API key is write-only: it is never sent back by the server. */
export function AiAgentEditor({ provider: initialProvider, initial, onClose, onSaved }: {
  provider: ProviderKind;
  initial?: CopilotAgent;
  onClose: () => void;
  onSaved: (agent: CopilotAgent) => void;
}) {
  const listId = useId();
  const [provider, setProvider] = useState<ProviderKind>(initial?.provider ?? initialProvider);
  const defaults = DEFAULTS[provider];
  const [name, setName] = useState(initial?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? DEFAULTS[initialProvider].baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [defaultModel, setDefaultModel] = useState(initial?.defaultModel ?? DEFAULTS[initialProvider].model);
    const [systemPrompt, setSystemPrompt] = useState(initial?.systemPrompt ?? "You are the ServerHub Copilot, a concise assistant for server operations, data and everyday work.");
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [available, setAvailable] = useState<string[]>(defaults.suggestions);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const toaster = useToaster();
  const [error, setError] = useState("");

  const [typedModel, setTypedModel] = useState(false);
  // Ollama: detect the server as its address is typed (debounced) and offer its installed models.
  const [detectUrl, setDetectUrl] = useState(baseUrl);
  useEffect(() => {
    const timer = window.setTimeout(() => setDetectUrl(baseUrl.trim()), 600);
    return () => window.clearTimeout(timer);
  }, [baseUrl]);
  const ollama = useOllamaStatus(provider === "ollama" ? { baseUrl: detectUrl || DEFAULTS.ollama.baseUrl } : null, 0);
  const installed = provider === "ollama" && ollama.status?.reachable ? ollama.status.models : null;
  const modelChoices = installed ? installed.map((model) => model.name) : available;
  useEffect(() => {
    // A new Ollama agent defaults to an installed model.
    if (!initial && installed?.length && !installed.some((model) => model.name === defaultModel)) setDefaultModel(installed[0].name);
  }, [installed, initial]); // eslint-disable-line react-hooks/exhaustive-deps
  // Claude Code: detect the CLI on the server; only server administrators may set up such an agent.
  const [cli, setCli] = useState<ClaudeCliStatus | null>(null);
  const [cliError, setCliError] = useState("");
  const [serverAdmin, setServerAdmin] = useState<boolean | null>(null);
  const detectCli = useCallback(() => {
    setCli(null); setCliError("");
    fetchClaudeCliStatus().then(setCli).catch((error: unknown) => setCliError(error instanceof Error ? error.message : "Detection failed."));
  }, []);
  useEffect(() => {
    if (provider !== "claude-cli") return;
    detectCli();
    getMe().then((me) => setServerAdmin(Boolean(me.is_admin))).catch(() => setServerAdmin(null));
  }, [provider, detectCli]);
  const cliBlocked = provider === "claude-cli" && (serverAdmin === false || !cli?.installed || cli.loggedIn === false || !!cli.error);

  const describe = (name: string) => {
    const model = installed?.find((item) => item.name === name);
    return model ? `${name} — ${[model.parameterSize, model.quantization].filter(Boolean).join(" ")} · ${formatBytes(model.size)}` : name;
  };

  const keyRequired = provider === "anthropic";
  const body = (): CopilotAgentInput => ({
    name: name.trim(), provider, baseUrl: baseUrl.trim(), defaultModel: defaultModel.trim(), systemPrompt, enabled,
    models: [],
    ...(removeKey ? { apiKey: "" } : apiKey || !initial ? { apiKey: apiKey.trim() } : {}),
  });

  const switchProvider = (next: ProviderKind) => {
    setProvider(next);
    if (!initial) {
      setBaseUrl(DEFAULTS[next].baseUrl);
      setDefaultModel(DEFAULTS[next].model);
    }
    setAvailable(DEFAULTS[next].suggestions);
    setError("");
  };

  const test = async () => {
    setBusy("test"); setError("");
    try {
      const { name: _name, defaultModel: model, ...draft } = body();
      void _name;
      const result = await testAgent(initial?.id ?? null, { ...draft, defaultModel: model || "test" });
      setAvailable(result.models.length ? result.models : defaults.suggestions);
      if (!defaultModel.trim() && result.models[0]) setDefaultModel(result.models[0]);
      toaster.success(`Connected in ${result.durationMs} ms`, { description: `${result.models.length} model${result.models.length === 1 ? "" : "s"} available` });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Connection failed.");
    } finally { setBusy(null); }
  };
  const save = async () => {
    setBusy("save"); setError("");
    try {
      onSaved(initial ? await updateAgent(initial.id, body()) : await createAgent(body()));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save this agent.");
    } finally { setBusy(null); }
  };
  const missingKey = keyRequired && (removeKey || (!apiKey.trim() && !initial?.hasApiKey));

  return <Modal open title={initial ? `Edit ${initial.name}` : "New AI agent"} size="md" busy={busy === "save"} onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Provider">
        {AI_PROVIDERS.map((item) => <button key={item.id} type="button" role="radio" aria-checked={provider === item.id}
          className={`flex items-center gap-2 rounded-xl border p-2.5 text-left transition ${provider === item.id ? "border-white/40 bg-white/10" : "border-white/10 bg-white/[0.03] hover:bg-white/5"}`}
          onClick={() => switchProvider(item.id)}>
          <AiProviderIcon provider={item.id} small />
          <span className="min-w-0 text-xs font-semibold text-slate-100">{item.title}</span>
        </button>)}
      </div>
      <div className={`grid gap-4 ${provider === "claude-cli" ? "" : "sm:grid-cols-2"}`}>
        <label className="block">
          <span className={labelClass}>Name</span>
          <input autoFocus className={inputClass} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} placeholder="e.g. Fast, Instruct, Reason" />
          <span className="mt-1 block text-[11px] text-slate-500">The only thing members see in the chat: the provider and the model stay hidden.</span>
        </label>
        {provider !== "claude-cli" && <label className="block">
          <span className={labelClass}>Base URL {provider === "anthropic" && <span className="normal-case text-slate-500">(optional)</span>}</span>
          <input className={inputClass} value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)}
            placeholder={provider === "anthropic" ? "https://api.anthropic.com" : DEFAULTS[provider].baseUrl} />
        </label>}
      </div>
      {provider === "claude-cli" && <div className="-mt-1 space-y-1.5">
        <ClaudeCliDetection status={cli} error={cliError} onRefresh={detectCli} />
        <p className="text-[11px] text-slate-500">
          Answers come from the Claude Code CLI of this server, with the account it is signed in with: usage counts against that account
          (its subscription limits, or its API billing). Each answer runs without tools: no shell, no file access, no MCP servers.
        </p>
        {serverAdmin === false && <p role="alert" className="text-[11px] text-amber-200">Only server administrators can set up a Claude Code agent.</p>}
      </div>}
      {provider === "openai" && <div className="-mt-2 flex flex-wrap gap-1.5" aria-label="Base URL presets">
        {OPENAI_PRESETS.map((preset) => <button key={preset.label} type="button" onClick={() => setBaseUrl(preset.url)}
          className={`rounded-full border px-2.5 py-0.5 text-[11px] ${baseUrl === preset.url ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-slate-400 hover:bg-white/5"}`}>{preset.label}</button>)}
      </div>}
      {provider === "ollama" && <div className="-mt-2 space-y-1.5">
        <OllamaDetection status={ollama.status} error={ollama.error} loading={ollama.loading} onRefresh={() => { void ollama.refresh(); }} />
        <p className="text-[11px] text-slate-500">
          The address is reached from the ServerHub server, not from your browser.
          {ollama.status?.reachable && ollama.status.models.length === 0 ? " No model is installed yet: " : " "}
          <Link to="/settings/copilot?tab=ollama" onClick={onClose} className="text-slate-300 underline underline-offset-2 hover:text-white">Manage Ollama models</Link>
        </p>
      </div>}
      {provider !== "claude-cli" && <div>
        <label className="block">
          <span className={labelClass}>API key {!keyRequired && <span className="normal-case text-slate-500">(optional)</span>}</span>
          <PasswordField noun="API key" autoComplete="new-password" inputClassName={inputClass} value={apiKey} disabled={removeKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={initial?.hasApiKey ? "•••••••• saved — type to replace" : provider === "anthropic" ? "sk-ant-…" : provider === "ollama" ? "Not needed for a local Ollama" : "sk-…"} />
        </label>
        <p className="mt-1 text-[11px] text-slate-500">Encrypted on the server and never shown again. Members of the environment use the agent without seeing the key.</p>
        {initial?.hasApiKey && !keyRequired && <label className="mt-1 flex items-center gap-2 text-xs text-slate-400">
          <input type="checkbox" checked={removeKey} onChange={(event) => setRemoveKey(event.target.checked)} /> Remove the saved key
        </label>}
      </div>}
      <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor={`${listId}-model`} className={labelClass.replace("mb-1 ", "")}>Model</label>
            {modelChoices.length > 0 && <button type="button" className="text-[11px] text-slate-500 underline hover:text-white" onClick={() => setTypedModel((value) => !value)}>
              {typedModel ? "Pick from the list" : "Type a name"}
            </button>}
          </div>
          {modelChoices.length > 0 && !typedModel
            ? <select id={`${listId}-model`} className={`${inputClass} font-mono [&>option]:bg-zinc-900`} value={defaultModel} onChange={(event) => setDefaultModel(event.target.value)}>
                {!modelChoices.includes(defaultModel) && <option value={defaultModel}>{defaultModel || "Choose a model"}{defaultModel ? " (not listed)" : ""}</option>}
                {modelChoices.map((model) => <option key={model} value={model}>{describe(model)}</option>)}
              </select>
            : <input id={`${listId}-model`} className={`${inputClass} font-mono`} value={defaultModel} onChange={(event) => setDefaultModel(event.target.value)}
                placeholder={provider === "openai" ? "Test the connection to list models" : defaults.model} />}
          {provider !== "ollama" && modelChoices.length === 0 && <p className="mt-1 text-[11px] text-slate-500">Test the connection to choose from the provider's models.</p>}
      </div>
      <label className="block">
        <span className={labelClass}>Instructions (system prompt)</span>
        <textarea rows={3} className={inputClass} value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} />
      </label>
      <Toggle checked={enabled} onChange={setEnabled} label="Available in the Copilot" description="Disabled agents keep their settings and usage history but cannot be chosen." />
      {error && <p role="alert" className="break-words text-sm text-rose-300">{error}</p>}
      <div className="flex justify-between gap-2">
        <Button variant="secondary" onClick={() => { void test(); }} loading={busy === "test"} disabled={!!busy || missingKey}><LuPlugZap className="h-3.5 w-3.5" />Test connection</Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy === "save"}>Cancel</Button>
          <Button type="submit" loading={busy === "save"} disabled={!name.trim() || !defaultModel.trim() || missingKey || cliBlocked}>{initial ? "Save" : "Add agent"}</Button>
        </div>
      </div>
    </form>
  </Modal>;
}

/** The environment's AI agents, shown in the Sources connections. */
export function AiAgentsSection({ agents, canManage, pendingId, onEdit, onTest, onDelete, hideHeading = false }: {
  /** Members receive names only (see CopilotAgentSummary): their cards show no configuration. */
  agents: CopilotAgentEntry[];
  hideHeading?: boolean;
  canManage: boolean;
  pendingId: string | null;
  onEdit: (agent: CopilotAgent) => void;
  onTest: (agent: CopilotAgent) => void;
  onDelete: (agent: CopilotAgent) => void;
}) {
  if (!agents.length) return null;
  return <section id="source-category-ai-agents" className="space-y-3">
    {!hideHeading && <div>
      <h2 className="text-lg font-semibold">AI Agents</h2>
      <p className="text-sm text-slate-400">Models available in the Copilot (dock button or Ctrl+.)</p>
    </div>}
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {agents.map((entry) => {
        const agent = isConfiguredAgent(entry) ? entry : null;
        const reason = canManage ? undefined : "Your group cannot change the sources";
        const items: ContextMenuItems = [
          { label: "Edit", icon: <LuPencil />, disabled: !agent, title: reason, onSelect: () => { if (agent) onEdit(agent); } },
          { label: "Test connection", icon: <LuPlugZap />, disabled: !agent, title: reason, onSelect: () => { if (agent) onTest(agent); } },
          { label: "Remove", icon: <LuTrash2 />, disabled: !agent, title: reason, onSelect: () => { if (agent) onDelete(agent); } },
        ];
        return <ContextMenuArea key={entry.id} items={items} label={`${entry.name} actions`}
          className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-black/40 p-4 shadow-[0_12px_30px_rgba(0,0,0,0.35)]">
          {agent ? <AiProviderIcon provider={agent.provider} small />
            : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-violet-300/30 bg-violet-500/10"><HiOutlineSparkles className="h-4 w-4 text-violet-200" /></span>}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-slate-100">{entry.name}</h3>
              {!entry.enabled && <Badge>Disabled</Badge>}
            </div>
            {agent
              ? <p className="truncate text-xs text-slate-400">{PROVIDER_LABELS[agent.provider]} · <span className="font-mono">{agent.defaultModel}</span>{agent.hasApiKey ? <span className="text-slate-500"> · key saved</span> : null}</p>
              : <p className="truncate text-xs text-slate-400">Available in the Copilot</p>}
          </div>
          {agent && canManage && <Button size="sm" variant="secondary" loading={pendingId === agent.id} onClick={() => onTest(agent)}>Test</Button>}
          <ContextMenuButton items={items} label={`${entry.name} actions`} />
        </ContextMenuArea>;
      })}
    </div>
  </section>;
}
