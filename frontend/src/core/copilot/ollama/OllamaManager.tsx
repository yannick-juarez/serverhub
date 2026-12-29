import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { SiOllama } from "react-icons/si";
import { LuCircleArrowUp, LuCheck, LuChevronDown, LuChevronRight, LuCopy, LuDownload, LuExternalLink, LuRefreshCw, LuTrash2, LuX } from "react-icons/lu";
import {
  checkOllamaUpdates, deleteOllamaModel, fetchOllamaModel, fetchOllamaStatus, fetchOllamaUpgrade, pullOllamaModel, startOllamaUpgrade,
  type OllamaModelDetails, type OllamaUpgradeState, type OllamaModelUpdate, type OllamaPullProgress, type OllamaSource, type OllamaStatus,
} from "../../../api/copilot";
import { copyText } from "../../../ui/clipboard";
import Button from "../../../ui/Button";
import Badge from "../../../ui/Badge";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import ProgressBar from "../../../ui/ProgressBar";
import { useToaster } from "../../../ui/toaster-context";
import { formatBytes } from "./format";

const INSTALL_COMMAND = "curl -fsSL https://ollama.com/install.sh | sh";
const inputClass = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-100 outline-none focus:border-white/25";

function relative(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (Number.isNaN(days)) return "";
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

function Command({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-white/10 bg-black/50 px-3 py-1.5 font-mono text-xs text-slate-200">
    <span className="min-w-0 flex-1 truncate">{command}</span>
    <button type="button" aria-label="Copy command" className="shrink-0 rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
      onClick={() => { void copyText(command).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }); }}>
      {copied ? <LuCheck className="h-3.5 w-3.5" /> : <LuCopy className="h-3.5 w-3.5" />}
    </button>
  </div>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0">
    <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
    <dd className="mt-0.5 truncate text-sm text-slate-200">{children}</dd>
  </div>;
}

/** Live state of an Ollama server, polled while shown. */
export function useOllamaStatus(source: OllamaSource | null, pollMs = 15_000) {
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const key = source ? `${source.agentId ?? ""}|${source.baseUrl ?? ""}` : "";
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const current = sourceRef.current;
    if (!current) return;
    setLoading(true);
    try {
      const next = await fetchOllamaStatus(current, signal);
      setStatus(next);
      setError("");
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError(err instanceof Error ? err.message : "Unable to reach the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!key) { setStatus(null); return; }
    setStatus(null);
    const controller = new AbortController();
    void refresh(controller.signal);
    const timer = pollMs ? window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, pollMs) : 0;
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [key, pollMs, refresh]);

  return { status, error, loading, refresh };
}

/** One line for forms: is Ollama reachable at this address, which version, how many models. */
export function OllamaDetection({ status, error, loading, onRefresh }: { status: OllamaStatus | null; error: string; loading: boolean; onRefresh: () => void }) {
  const tone = !status ? "border-white/10 bg-white/[0.03] text-slate-400" : status.reachable ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-100" : "border-rose-400/30 bg-rose-500/10 text-rose-100";
  return <div role="status" className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${tone}`}>
    <span aria-hidden="true" className={`mt-1 h-2 w-2 shrink-0 rounded-full ${!status ? "bg-slate-500" : status.reachable ? "bg-emerald-400" : "bg-rose-400"}`} />
    <div className="min-w-0 flex-1">
      {!status && (error ? <span className="text-rose-200">{error}</span> : <span>Detecting Ollama…</span>)}
      {status?.reachable && <span>Ollama {status.version} detected · {status.models.length} model{status.models.length === 1 ? "" : "s"} installed{status.latencyMs !== null ? ` · ${status.latencyMs} ms` : ""}
        {status.updateAvailable ? <span className="text-amber-200"> · update {status.latestVersion} available</span> : null}</span>}
      {status && !status.reachable && <span>
        {!status.local || !status.baseUrl.endsWith(":11434") ? "Ollama is not reachable at this address." : status.cli ? "Ollama is installed on this server but not running." : "Ollama is not installed on this server."}
      </span>}
    </div>
    <button type="button" onClick={onRefresh} aria-label="Detect again" title="Detect again" className="shrink-0 rounded p-0.5 hover:bg-white/10">
      <LuRefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} />
    </button>
  </div>;
}

/** "Update now" for this server's Ollama: confirmation, then the install log until the new version answers. */
function OllamaUpgrade({ status, summary, onFinished }: { status: OllamaStatus; summary: ReactNode; onFinished: () => void }) {
  const toaster = useToaster();
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [state, setState] = useState<OllamaUpgradeState | null>(status.upgrade.state?.running ? status.upgrade.state : null);
  const logRef = useRef<HTMLPreElement>(null);
  const running = state?.running ?? false;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      void fetchOllamaUpgrade().then((next) => {
        setState(next);
        if (!next.running) {
          if (next.ok) toaster.success(`Ollama ${next.toVersion ?? ""} installed`, { description: next.fromVersion ? `Updated from ${next.fromVersion}` : undefined });
          else toaster.error("Ollama update failed", { description: next.error ?? undefined });
          onFinished();
        }
      }).catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, onFinished, toaster]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [state?.log.length]);

  const start = async () => {
    setStarting(true);
    try { setState(await startOllamaUpgrade()); setConfirming(false); }
    catch (err) { toaster.error("Unable to start the update", { description: err instanceof Error ? err.message : undefined }); setConfirming(false); }
    finally { setStarting(false); }
  };

  return <>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="min-w-0 flex-1">{summary}</p>
      {status.upgrade.available && <Button size="sm" onClick={() => setConfirming(true)} disabled={running} loading={running}><LuDownload className="h-3.5 w-3.5" />{running ? "Updating…" : `Update to ${status.latestVersion}`}</Button>}
    </div>
    {!status.upgrade.available && status.upgrade.reason && status.local && <p className="mt-2 text-[11px] text-slate-500">{status.upgrade.reason}</p>}
    {state && <div className="mt-3">
      <p className="mb-1 flex items-center gap-2 text-[11px] text-slate-400">
        {state.running ? <span className="h-2 w-2 animate-pulse rounded-full bg-amber-300 motion-reduce:animate-none" /> : <span className={`h-2 w-2 rounded-full ${state.ok ? "bg-emerald-400" : "bg-rose-400"}`} />}
        {state.running ? `Updating since ${state.startedAt ? new Date(state.startedAt).toLocaleTimeString() : "…"} — keeps running if you leave this page` : state.ok ? `Updated ${state.fromVersion ?? ""} → ${state.toVersion ?? ""}` : state.error}
      </p>
      <pre ref={logRef} aria-label="Update log" className="max-h-48 overflow-auto rounded-lg border border-white/10 bg-black/60 p-2 font-mono text-[11px] leading-relaxed text-slate-300">{state.log.join("\n")}</pre>
    </div>}
    <ConfirmDialog open={confirming} title={`Update Ollama to ${status.latestVersion}?`} loading={starting} confirmLabel="Update now"
      description={`ServerHub runs the official install script on this server as root: curl -fsSL https://ollama.com/install.sh | sh. It replaces the Ollama binary (${status.version} → ${status.latestVersion}), keeps your models and restarts the Ollama service, which interrupts answers being generated for a few seconds.`}
      onCancel={() => setConfirming(false)} onConfirm={() => { void start(); }} />
  </>;
}

type Pull = { model: string; progress: OllamaPullProgress | null; error: string | null; controller: AbortController; startedAt: number };

/** Ollama administration: server state and updates, installed models (details, updates, deletion) and downloads. */
export default function OllamaManager({ source }: { source: OllamaSource }) {
  const toaster = useToaster();
  const { status, error, loading, refresh } = useOllamaStatus(source);
  const [updates, setUpdates] = useState<Record<string, OllamaModelUpdate>>({});
  const [checking, setChecking] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, OllamaModelDetails | "loading" | { error: string }>>({});
  const [removing, setRemoving] = useState<string | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const [pull, setPull] = useState<Pull | null>(null);
  const [modelName, setModelName] = useState("");
  const sourceKey = `${source.agentId ?? ""}|${source.baseUrl ?? ""}`;

  useEffect(() => { setUpdates({}); setDetails({}); setExpanded(null); }, [sourceKey]);

  const checkUpdates = async () => {
    setChecking(true);
    try {
      const result = await checkOllamaUpdates(source);
      setUpdates(Object.fromEntries(result.map((entry) => [entry.name, entry])));
      const available = result.filter((entry) => entry.status === "update-available").length;
      toaster.show({ title: available ? `${available} model update${available === 1 ? "" : "s"} available` : "All models are up to date", status: available ? "info" : "success" });
    } catch (err) {
      toaster.error("Update check failed", { description: err instanceof Error ? err.message : undefined });
    } finally { setChecking(false); }
  };

  const toggleDetails = async (name: string) => {
    if (expanded === name) { setExpanded(null); return; }
    setExpanded(name);
    if (details[name] && details[name] !== "loading" && !("error" in (details[name] as object))) return;
    setDetails((previous) => ({ ...previous, [name]: "loading" }));
    try {
      const result = await fetchOllamaModel(source, name);
      setDetails((previous) => ({ ...previous, [name]: result }));
    } catch (err) {
      setDetails((previous) => ({ ...previous, [name]: { error: err instanceof Error ? err.message : "Unable to read this model." } }));
    }
  };

  const startPull = async (name: string) => {
    const model = name.trim();
    if (!model || pull) return;
    const controller = new AbortController();
    setPull({ model, progress: null, error: null, controller, startedAt: Date.now() });
    try {
      await pullOllamaModel(source, model, (progress) => setPull((current) => current && current.model === model ? { ...current, progress } : current), controller.signal);
      toaster.success(`${model} ready`, { description: "Available in the Copilot for Ollama agents" });
      setPull(null);
      setModelName("");
      setUpdates((previous) => { const next = { ...previous }; delete next[model]; return next; });
      void refresh();
    } catch (err) {
      if (controller.signal.aborted) { setPull(null); toaster.show({ title: `Download of ${model} cancelled`, status: "info" }); return; }
      setPull((current) => current ? { ...current, error: err instanceof Error ? err.message : "Download failed." } : current);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusyDelete(true);
    try {
      await deleteOllamaModel(source, removing);
      toaster.success(`${removing} deleted`);
      void refresh();
    } catch (err) {
      toaster.error("Deletion failed", { description: err instanceof Error ? err.message : undefined });
    } finally { setBusyDelete(false); setRemoving(null); }
  };

  const percent = pull?.progress?.total ? Math.round(((pull.progress.completed ?? 0) / pull.progress.total) * 100) : null;
  const elapsed = pull ? (Date.now() - pull.startedAt) / 1000 : 0;
  const speed = pull?.progress?.completed && elapsed > 1 ? pull.progress.completed / elapsed : null;

  return <div className="space-y-5">
    {/* Server */}
    <section aria-label="Ollama server" className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/10"><SiOllama className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            Ollama {status?.version ?? ""}
            {status && (status.reachable ? <Badge tone="success">Running</Badge> : <Badge tone="danger">Not reachable</Badge>)}
            {status?.updateAvailable && <Badge tone="warning">Update {status.latestVersion} available</Badge>}
            {status?.reachable && status.updateAvailable === false && <Badge>Latest version</Badge>}
          </p>
          <p className="truncate font-mono text-xs text-slate-500">{status?.baseUrl ?? source.baseUrl ?? "…"}{status?.latencyMs != null ? ` · ${status.latencyMs} ms` : ""}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => { void refresh(); }} loading={loading}><LuRefreshCw className="h-3.5 w-3.5" />Refresh</Button>
      </div>
      {!status && error && <p role="alert" className="mt-3 text-xs text-rose-300">{error}</p>}
      {!status && !error && <p className="mt-3 text-xs text-slate-400">Detecting Ollama…</p>}
      {status && <>
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact label="Service">{status.service ? (status.service === "active" ? "systemd · active" : `systemd · ${status.service}`) : status.local ? (!status.baseUrl.endsWith(":11434") ? "Other local instance" : "No systemd unit") : "Remote server"}</Fact>
          <Fact label="CLI">{status.cli ? <span title={status.cli.path} className="font-mono">{status.cli.path}</span> : "—"}</Fact>
          <Fact label="Host">{status.host ? `${status.host.cpus} CPU · ${formatBytes(status.host.memoryBytes)} RAM` : "—"}</Fact>
          <Fact label="Free memory">{status.host ? formatBytes(status.host.freeMemoryBytes) : "—"}</Fact>
        </dl>
        {!status.reachable && <div className="mt-4 rounded-lg border border-rose-400/20 bg-rose-500/5 p-3 text-xs text-slate-300">
          <p className="text-rose-200">{status.error}</p>
          {status.local && !status.cli && status.baseUrl.endsWith(":11434") && <><p className="mt-2">Install Ollama on this server (Linux), then refresh:</p><Command command={INSTALL_COMMAND} /></>}
          {status.local && status.cli && status.service && status.service !== "active" && <><p className="mt-2">Ollama is installed but its service is {status.service}. Start it:</p><Command command="sudo systemctl enable --now ollama" /></>}
          {!status.local && <p className="mt-2">Check the address and that the server accepts remote connections (OLLAMA_HOST=0.0.0.0 on that machine).</p>}
        </div>}
        {status.updateAvailable && <div className="mt-4 rounded-lg border border-amber-300/20 bg-amber-500/5 p-3 text-xs text-slate-300">
          <OllamaUpgrade status={status} onFinished={() => { void refresh(); }} summary={<>
            Ollama {status.latestVersion} is available (installed: {status.version}){status.local ? "" : " — update it on the machine that runs it"}.
            {status.releaseUrl && <> <a href={status.releaseUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-amber-200 underline underline-offset-2">Release notes <LuExternalLink className="h-3 w-3" /></a></>}
          </>} />
          {status.local && !status.upgrade.available && <Command command={INSTALL_COMMAND} />}
        </div>}
        {!status.updateAvailable && status.upgrade.state?.finishedAt && Date.now() - new Date(status.upgrade.state.finishedAt).getTime() < 10 * 60_000 &&
          <p className={`mt-3 text-xs ${status.upgrade.state.ok ? "text-emerald-300" : "text-rose-300"}`}>
            {status.upgrade.state.ok ? `Ollama updated ${status.upgrade.state.fromVersion ?? ""} → ${status.upgrade.state.toVersion ?? ""} by ${status.upgrade.state.startedBy}.` : `Last update failed: ${status.upgrade.state.error}`}
          </p>}
        {status.running.length > 0 && <div className="mt-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Loaded in memory</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {status.running.map((model) => <li key={model.name} className="rounded-full border border-emerald-400/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs text-emerald-100">
              {model.name} · {formatBytes(model.size)}{model.sizeVram ? ` (${Math.round((model.sizeVram / model.size) * 100)}% GPU)` : " · CPU"}
              {model.expiresAt ? ` · unloads ${new Date(model.expiresAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : ""}
            </li>)}
          </ul>
        </div>}
      </>}
    </section>

    {/* Installed models */}
    {status?.reachable && <section aria-label="Installed models">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Installed models</h3>
          <p className="text-xs text-slate-500">{status.models.length} model{status.models.length === 1 ? "" : "s"} · {formatBytes(status.models.reduce((sum, model) => sum + model.size, 0))} on disk</p>
        </div>
        {status.models.length > 0 && <Button size="sm" variant="secondary" loading={checking} onClick={() => { void checkUpdates(); }}><LuCircleArrowUp className="h-3.5 w-3.5" />Check for updates</Button>}
      </div>
      {status.models.length === 0 && <p className="rounded-xl border border-dashed border-white/15 px-3 py-6 text-center text-xs text-slate-500">No model yet: download one below.</p>}
      <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/10">
        {status.models.map((model) => {
          const update = updates[model.name];
          const running = status.running.some((entry) => entry.name === model.name);
          const detail = details[model.name];
          const open = expanded === model.name;
          return <li key={model.name}>
            <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <button type="button" onClick={() => { void toggleDetails(model.name); }} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                {open ? <LuChevronDown className="h-4 w-4 shrink-0 text-slate-500" /> : <LuChevronRight className="h-4 w-4 shrink-0 text-slate-500" />}
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-sm text-slate-100">{model.name}</span>
                    {running && <Badge tone="success">Loaded</Badge>}
                    {update?.status === "update-available" && <Badge tone="warning">Update available</Badge>}
                    {update?.status === "up-to-date" && <Badge>Up to date</Badge>}
                    {update?.status === "unknown" && <span title={update.reason}><Badge>Not checked</Badge></span>}
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    {[model.parameterSize, model.quantization, model.family].filter(Boolean).join(" · ")} · {formatBytes(model.size)} · updated {relative(model.modifiedAt)}
                  </span>
                </span>
              </button>
              {update?.status === "update-available" && <Button size="sm" disabled={!!pull} onClick={() => { void startPull(model.name); }}><LuDownload className="h-3.5 w-3.5" />Update</Button>}
              <button type="button" aria-label={`Delete ${model.name}`} title="Delete" disabled={!!pull && pull.model === model.name}
                className="rounded-md p-1.5 text-slate-500 hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-40" onClick={() => setRemoving(model.name)}>
                <LuTrash2 className="h-4 w-4" />
              </button>
            </div>
            {open && <div className="border-t border-white/5 bg-black/30 px-10 py-3 text-xs text-slate-300">
              {detail === "loading" && <p className="text-slate-400">Loading details…</p>}
              {detail && typeof detail === "object" && "error" in detail && <p className="text-rose-300">{detail.error}</p>}
              {detail && typeof detail === "object" && !("error" in detail) && <div className="space-y-2">
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Fact label="Context">{detail.contextLength ? `${detail.contextLength.toLocaleString()} tokens` : "—"}</Fact>
                  <Fact label="Capabilities">{detail.capabilities.join(", ") || "—"}</Fact>
                  <Fact label="Format">{[detail.format, detail.quantization].filter(Boolean).join(" · ") || "—"}</Fact>
                  <Fact label="Digest"><span className="font-mono" title={model.digest}>{model.digest.slice(0, 12)}</span></Fact>
                </dl>
                {detail.parameters && <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/40 p-2 font-mono text-[11px] text-slate-400">{detail.parameters}</pre>}
                {detail.license && <p className="line-clamp-2 text-slate-500">License: {detail.license.trim()}</p>}
                {update?.status !== "update-available" && <Button size="sm" variant="secondary" disabled={!!pull} onClick={() => { void startPull(model.name); }}><LuDownload className="h-3.5 w-3.5" />Download again</Button>}
              </div>}
            </div>}
          </li>;
        })}
      </ul>
    </section>}

    {/* Download */}
    {status?.reachable && <section aria-label="Download a model">
      <h3 className="text-sm font-semibold">Download a model</h3>
      <p className="text-xs text-slate-500">Any model of the <a className="underline underline-offset-2 hover:text-white" href="https://ollama.com/library" target="_blank" rel="noreferrer noopener">Ollama library</a> by its name and tag as shown on ollama.com, e.g. <span className="font-mono">qwen2.5:7b</span>.</p>
      <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); void startPull(modelName); }}>
        <input className={`${inputClass} font-mono`} value={modelName} onChange={(event) => setModelName(event.target.value)} placeholder="name:tag" aria-label="Model to download" disabled={!!pull} />
        <Button type="submit" disabled={!modelName.trim() || !!pull}><LuDownload className="h-3.5 w-3.5" />Download</Button>
      </form>

      {pull && <div role="status" className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono text-slate-100">{pull.model}</span>
          <span className="min-w-0 flex-1 truncate text-slate-400">{pull.error ? "" : pull.progress?.status ?? "Starting…"}</span>
          {!pull.error && percent !== null && <span className="tabular-nums text-slate-300">{percent}%{pull.progress?.total ? ` · ${formatBytes(pull.progress.completed ?? 0)} / ${formatBytes(pull.progress.total)}` : ""}{speed ? ` · ${formatBytes(speed)}/s` : ""}</span>}
          {pull.error
            ? <button type="button" aria-label="Dismiss" className="rounded p-1 text-slate-400 hover:bg-white/10" onClick={() => setPull(null)}><LuX className="h-3.5 w-3.5" /></button>
            : <Button size="sm" variant="secondary" onClick={() => pull.controller.abort()}>Cancel</Button>}
        </div>
        {!pull.error && <ProgressBar className="mt-2" size="sm" hideLabel value={percent ?? 0} label={`Downloading ${pull.model}`} />}
        {pull.error && <p role="alert" className="mt-1 text-xs text-rose-300">{pull.error}</p>}
      </div>}

    </section>}

    <ConfirmDialog open={!!removing} title="Delete model?" tone="danger" loading={busyDelete}
      description={`Delete ${removing ?? ""} from the Ollama server? It frees its disk space; agents using it will fail until it is downloaded again.`}
      confirmLabel="Delete model" onCancel={() => setRemoving(null)} onConfirm={() => { void remove(); }} />
  </div>;
}
