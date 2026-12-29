import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LuMailCheck, LuRotateCcw, LuSparkles } from "react-icons/lu";
import { fetchAgentModels, isConfiguredAgent, type CopilotAgentEntry } from "../../api/copilot";
import { fetchGraphRuns, fetchLoopState, resetLoop, type GraphRun, type LoopState } from "../../api/graphs";
import Button from "../../ui/Button";
import ScrollArea from "../../ui/ScrollArea";

const inputClass = "w-full rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-gray-100 outline-none transition placeholder:text-gray-600 focus:border-white/40";
const panelClass = "space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3";
const MAX_CHIPS = 40;

/** Text with holes: a click on a column inserts {column} where the cursor is. */
export function TemplateInput({ label, value, columns, lines = 1, placeholder, onChange }: {
  label: string; value: string; columns: string[]; lines?: number; placeholder?: string; onChange: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const insert = (name: string) => {
    const element = field.current;
    const [start, end] = [element?.selectionStart ?? value.length, element?.selectionEnd ?? value.length];
    const hole = `{${name}}`;
    onChange(value.slice(0, start) + hole + value.slice(end));
    requestAnimationFrame(() => { element?.focus(); element?.setSelectionRange(start + hole.length, start + hole.length); });
  };
  const shared = { ref: field, value, placeholder, "aria-label": label, className: `${inputClass} ${lines > 1 ? "resize-y leading-relaxed" : ""}` };
  const names = [...columns.slice(0, MAX_CHIPS), ...(lines > 1 && columns.length ? ["row"] : [])];
  return <>
    {lines > 1 ? <textarea {...shared} rows={lines} onChange={(event) => onChange(event.target.value)} />
      : <input {...shared} onChange={(event) => onChange(event.target.value)} />}
    {names.length > 0 ? <div role="group" aria-label={`Insert a value in ${label}`} className="mt-1.5 flex flex-wrap gap-1">
      {names.map((name) => <button key={name} type="button" onClick={() => insert(name)} title={name === "row" ? "Every column of the row, one per line" : `Insert the value of ${name}`}
        className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] hover:bg-white/10 ${value.includes(`{${name}}`) ? "border-white/40 bg-white/10 text-white" : "border-white/10 bg-white/5 text-gray-300"}`}>{`{${name}}`}</button>)}
    </div> : <p className="mt-1 text-[11px] text-gray-500">Connect a node and run the graph to insert its columns.</p>}
  </>;
}

const modelsCache = new Map<string, Promise<string[]>>();

/** The model of an agent's answers: chosen by the administrators of the environment, whose choice members cannot see. */
export function AgentModelSelect({ agent, value, onChange }: { agent?: CopilotAgentEntry; value: string; onChange: (value: string | undefined) => void }) {
  const configured = agent && isConfiguredAgent(agent) ? agent : undefined;
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const id = configured?.id;
  useEffect(() => {
    setModels([]); setError("");
    if (!id) return;
    let cancelled = false;
    if (!modelsCache.has(id)) modelsCache.set(id, fetchAgentModels(id));
    modelsCache.get(id)!.then((list) => { if (!cancelled) setModels(list); })
      .catch((reason: unknown) => { modelsCache.delete(id); if (!cancelled) setError(reason instanceof Error ? reason.message : "The models could not be listed."); });
    return () => { cancelled = true; };
  }, [id]);
  if (!agent) return <p className="text-[11px] text-gray-500">Choose an agent first.</p>;
  if (!configured) return <p className="text-[11px] text-gray-500">{value ? "Chosen by an administrator." : "The agent's own model. Administrators can choose another one."}</p>;
  const options = [...new Set([...configured.models, ...models, ...(value ? [value] : [])])];
  return <>
    <select aria-label="Model" className={inputClass} value={value} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">{`Agent's model${configured.defaultModel ? ` (${configured.defaultModel})` : ""}`}</option>
      {options.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
    {error && <p className="mt-1 text-[11px] text-amber-200">{error}</p>}
  </>;
}

/** Asks the agent about the first row, to adjust the prompt before a real run. */
export function AgentTest({ disabled, onTest }: { disabled: boolean; onTest: () => Promise<{ prompt: string; answer: string }> }) {
  const [state, setState] = useState<{ busy: boolean; error: string; result: { prompt: string; answer: string } | null }>({ busy: false, error: "", result: null });
  const ask = () => {
    setState({ busy: true, error: "", result: null });
    onTest().then((result) => setState({ busy: false, error: "", result }))
      .catch((reason: unknown) => setState({ busy: false, error: reason instanceof Error ? reason.message : "The agent did not answer.", result: null }));
  };
  return <div className={panelClass}>
    <p className="text-xs text-gray-300">Agents are asked by real runs only: the preview shows a placeholder until then.</p>
    <Button className="w-full" variant="secondary" loading={state.busy} disabled={disabled} onClick={ask}><LuSparkles className="h-3.5 w-3.5" />Test on the first row</Button>
    {state.error && <p role="alert" className="text-xs text-rose-300">{state.error}</p>}
    {state.result && ([["Prompt sent", state.result.prompt], ["Answer", state.result.answer]] as const).map(([title, text]) => <div key={title}>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{title}</p>
      <ScrollArea label={title} className="max-h-48 rounded-md border border-white/10 bg-black/40" contentClassName="p-2" inertia={false}>
        <p className="whitespace-pre-wrap break-words text-xs text-gray-200">{text}</p>
      </ScrollArea>
    </div>)}
  </div>;
}

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "short", timeStyle: "short" });

/** What a loop remembers of the rows it handled, and the last real run of the graph. `version` changes after each run. */
export function LoopMemory({ graphId, nodeId, version }: { graphId: string; nodeId: string; version: number }) {
  const [state, setState] = useState<LoopState | null>(null);
  const [last, setLast] = useState<GraphRun | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [loop, { runs }] = await Promise.all([fetchLoopState(graphId, nodeId), fetchGraphRuns(graphId)]);
      setState(loop); setLast(runs[0] ?? null); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The state of this loop could not be read."); }
  }, [graphId, nodeId]);
  useEffect(() => { void load(); }, [load, version]);
  const forget = async (failedOnly: boolean) => {
    if (!failedOnly && !window.confirm("Start again from the first row? The next run handles every row again, including those that already created something.")) return;
    setBusy(true);
    try { await resetLoop(graphId, nodeId, failedOnly); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The loop could not be reset."); }
    finally { setBusy(false); }
  };
  const failures = state ? state.failed + state.partial : 0;
  return <div className={panelClass}>
    <p className="text-xs text-gray-300">{!state ? "Loading…" : state.done || failures ? `${state.done.toLocaleString()} row${state.done === 1 ? "" : "s"} handled${failures ? ` · ${failures} failed` : ""}` : "No row handled yet."}</p>
    {last && <p className="text-[11px] text-gray-500">Last real run: {when(last.startedAt)}{last.source === "schedule" ? ", by itself" : `, by ${last.by}`}{last.error ? ` · ${last.error}` : ""}</p>}
    {state?.errors.map((item) => <p key={`${item.at}-${item.label}`} className="break-words text-[11px] text-rose-300"><span className="font-semibold">{item.label}</span>: {item.error}</p>)}
    {!!state?.partial && <p className="text-[11px] text-amber-200">{state.partial} failed after something was written: retrying may write it twice.</p>}
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    {!!(state?.done || failures) && <div className="flex flex-wrap gap-1.5">
      {failures > 0 && <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void forget(true); }}><LuRotateCcw className="h-3.5 w-3.5" />Allow failed rows again</Button>}
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void forget(false); }}>Start again from the first row</Button>
    </div>}
  </div>;
}

/** Where the messages of a Mail action wait. */
export function ReviewLink() {
  const navigate = useNavigate();
  return <div className={panelClass}>
    <p className="text-xs text-gray-300">Messages wait in Mail, under To review, until someone reads, changes and sends them.</p>
    <Button className="w-full" variant="secondary" onClick={() => navigate("/mail?review=1")}><LuMailCheck className="h-3.5 w-3.5" />Open To review</Button>
  </div>;
}
