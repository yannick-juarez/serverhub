import { lazy, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { HiOutlineSparkles } from "react-icons/hi2";
import { LuPlus } from "react-icons/lu";
import { deleteAgent, fetchAgents, isConfiguredAgent, testAgent, type CopilotAgent, type CopilotAgentEntry, type ProviderKind } from "../../../api/copilot";
import { AiAgentEditor, AiAgentsSection } from "../../../apps/sources/AiAgents";
import { useEnvironments } from "../../environments/context";
import SegmentedControl from "../../../ui/SegmentedControl";
import Button from "../../../ui/Button";
import EmptyState from "../../../ui/EmptyState";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import { useToaster } from "../../../ui/toaster-context";
import type { SettingsSectionDefinition } from "../types";

const CopilotUsage = lazy(() => import("../../copilot/CopilotUsage"));
const OllamaManager = lazy(() => import("../../copilot/ollama/OllamaManager"));
const LOCAL_OLLAMA = "http://127.0.0.1:11434";

type Tab = "agents" | "ollama" | "usage";

/** Settings → Copilot: the environment's AI agents (administrators manage them) and token usage. */
function CopilotSettingsSection() {
  const { canSet } = useEnvironments();
  const canManage = canSet("sources");
  const toaster = useToaster();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "usage" ? "usage" : params.get("tab") === "ollama" ? "ollama" : "agents";
  const setTab = (next: Tab) => setParams(next === "agents" ? {} : { tab: next }, { replace: true });
  // Ollama server managed in the "Ollama" view: an Ollama agent's, the local default or another address.
  const [ollamaChoice, setOllamaChoice] = useState<string>("");
  const [customUrl, setCustomUrl] = useState("");
  const [appliedCustomUrl, setAppliedCustomUrl] = useState("");
  const [agents, setAgents] = useState<CopilotAgentEntry[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ provider: ProviderKind; initial?: CopilotAgent } | null>(null);
  const [removing, setRemoving] = useState<CopilotAgent | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const load = async () => {
    try { setAgents(await fetchAgents()); setError(""); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load agents."); setAgents((current) => current ?? []); }
  };
  useEffect(() => { void load(); }, []);

  // The Copilot links here (?add=agent) to add a first agent.
  useEffect(() => {
    if (params.get("add") !== "agent") return;
    if (canManage) setEditing({ provider: "anthropic" });
    setParams({}, { replace: true });
  }, [params, canManage, setParams]);

  const check = async (agent: CopilotAgent) => {
    setPendingId(agent.id);
    try {
      const result = await testAgent(agent.id);
      toaster.success(`${agent.name} reachable`, { description: `${result.models.length} models · ${result.durationMs} ms` });
    } catch (err) {
      toaster.error(`${agent.name} unreachable`, { description: err instanceof Error ? err.message : undefined });
    } finally { setPendingId(null); }
  };
  const remove = async () => {
    if (!removing) return;
    setPendingId(removing.id);
    try {
      await deleteAgent(removing.id);
      setAgents((previous) => (previous ?? []).filter((item) => item.id !== removing.id));
      toaster.success("Agent removed");
    } catch (err) {
      toaster.error("Removal failed", { description: err instanceof Error ? err.message : undefined });
    } finally { setPendingId(null); setRemoving(null); }
  };

  const ollamaAgents = (agents ?? []).filter(isConfiguredAgent).filter((agent) => agent.provider === "ollama");
  const choice = ollamaChoice || (ollamaAgents[0] ? `agent:${ollamaAgents[0].id}` : "local");
  const ollamaSource = choice.startsWith("agent:") ? { agentId: choice.slice(6) } : choice === "custom" ? (appliedCustomUrl ? { baseUrl: appliedCustomUrl } : null) : { baseUrl: LOCAL_OLLAMA };

  return <>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Copilot</h2>
        <p className="mt-1 text-xs text-gray-400">AI agents available in the Copilot (dock button or Ctrl+.) and the tokens they consume.</p>
      </div>
      {tab === "agents" && canManage && <Button onClick={() => setEditing({ provider: "anthropic" })}><LuPlus className="h-4 w-4" />Add agent</Button>}
    </div>
    <SegmentedControl label="Copilot settings view" hideLabel className="mt-4" value={tab} onChange={setTab}
      options={[{ value: "agents", label: "Agents" }, { value: "ollama", label: "Ollama" }, { value: "usage", label: "Usage" }]} />

    {tab === "agents" && <div className="mt-4 space-y-3">
      {!canManage && <p className="text-xs text-gray-400">Your group cannot add or change agents.</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error} <button type="button" className="underline" onClick={() => { void load(); }}>Retry</button></p>}
      {agents === null && <p className="text-xs text-gray-400">Loading agents…</p>}
      {agents !== null && agents.length === 0 && !error && <EmptyState icon={<HiOutlineSparkles />} title="No agent yet"
        description="Connect Claude (Anthropic API key), an OpenAI-compatible API (OpenAI, Mistral, Groq, OpenRouter, Gemini, LM Studio…) or a local Ollama."
        action={canManage ? <Button onClick={() => setEditing({ provider: "anthropic" })}><LuPlus className="h-4 w-4" />Add agent</Button> : undefined} />}
      {agents && <AiAgentsSection hideHeading agents={agents} canManage={canManage} pendingId={pendingId}
        onEdit={(agent) => setEditing({ provider: agent.provider, initial: agent })}
        onTest={(agent) => { void check(agent); }} onDelete={setRemoving} />}
    </div>}

    {tab === "ollama" && <div className="mt-4 space-y-4">
      {!canManage ? <p className="text-xs text-gray-400">Your group cannot manage Ollama.</p> : <>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-[260px]">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">Server</span>
            <select className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-gray-100 outline-none focus:border-white/25 [&>option]:bg-zinc-900"
              value={choice} onChange={(event) => setOllamaChoice(event.target.value)}>
              {ollamaAgents.map((agent) => <option key={agent.id} value={`agent:${agent.id}`}>{agent.name} · {agent.baseUrl || LOCAL_OLLAMA}</option>)}
              {!ollamaAgents.some((agent) => (agent.baseUrl || LOCAL_OLLAMA) === LOCAL_OLLAMA) && <option value="local">This server · {LOCAL_OLLAMA}</option>}
              <option value="custom">Other address…</option>
            </select>
          </label>
          {choice === "custom" && <form className="flex min-w-[260px] flex-1 gap-2" onSubmit={(event) => { event.preventDefault(); setAppliedCustomUrl(customUrl.trim()); }}>
            <input className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 font-mono text-sm text-gray-100 outline-none focus:border-white/25"
              value={customUrl} onChange={(event) => setCustomUrl(event.target.value)} placeholder="http://192.168.1.20:11434" aria-label="Ollama address" />
            <Button type="submit" variant="secondary" disabled={!customUrl.trim()}>Connect</Button>
          </form>}
        </div>
        {ollamaSource && <Suspense fallback={<p className="text-xs text-gray-400">Loading…</p>}><OllamaManager source={ollamaSource} /></Suspense>}
      </>}
    </div>}

    {tab === "usage" && <div className="-mx-3 mt-1">
      <Suspense fallback={<p className="p-3 text-xs text-gray-400">Loading usage…</p>}><CopilotUsage canManage={canManage} wide /></Suspense>
    </div>}

    {editing && <AiAgentEditor {...editing} onClose={() => setEditing(null)} onSaved={(saved) => {
      setAgents((previous) => (previous ?? []).some((item) => item.id === saved.id) ? (previous ?? []).map((item) => item.id === saved.id ? saved : item) : [...(previous ?? []), saved]);
      setEditing(null);
      toaster.success("Agent saved", { description: "Available in the Copilot" });
    }} />}
    <ConfirmDialog open={!!removing} title="Remove AI agent?" tone="danger" loading={!!pendingId}
      description={`Remove "${removing?.name ?? ""}" and its saved API key? Conversations and usage history are kept.`}
      confirmLabel="Remove agent" onCancel={() => setRemoving(null)} onConfirm={() => { void remove(); }} />
  </>;
}

export const settingsSection: SettingsSectionDefinition = {
  available: ({ appAccess }) => appAccess("copilot") !== "none",
  key: "copilot",
  label: "Copilot",
  description: "AI agents, models and token usage",
  component: CopilotSettingsSection,
  icon: HiOutlineSparkles,
  color: {
    border: "border-fuchsia-500/70",
    background: "bg-fuchsia-500/40",
    hover: { border: "hover:border-fuchsia-400/30", background: "hover:bg-fuchsia-400/30" },
    idle: { border: "border-fuchsia-500/20", background: "bg-fuchsia-500/10" },
  },
  order: 15,
  parameters: [
    { label: "AI agents", find: "Agents", keywords: "claude anthropic openai ollama mistral groq llm model api key claude code cli" },
    { label: "Add agent", keywords: "new provider" },
    { label: "Token usage", find: "Usage", keywords: "tokens consumption monitoring cost statistics" },
    { label: "Ollama models", find: "Ollama", keywords: "local llm download pull update install models server" },
  ],
};
