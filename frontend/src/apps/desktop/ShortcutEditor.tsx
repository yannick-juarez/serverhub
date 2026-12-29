import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { HiOutlineArrowUturnUp, HiOutlineDocument, HiOutlineFolder } from "react-icons/hi2";
import Input from "../../components/Input";
import { getAssetsRoot, listServerDirectory, type ServerFileEntry } from "../../api/files";
import type { DesktopItem, DesktopItemKind } from "../../api/desktop";
import { fetchGraph, fetchGraphCatalog, fetchGraphs, type GraphSummary } from "../../api/graphs";
import { useEnvironments } from "../../core/environments/context";
import { environmentApps } from "../../core/environments/apps";
import Alert from "../../ui/Alert";
import Button from "../../ui/Button";
import Modal from "../../ui/Modal";
import ScrollArea from "../../ui/ScrollArea";
import SegmentedControl from "../../ui/SegmentedControl";
import Select from "../../ui/Select";
import { apps } from "../index";
import { GraphOutputIcon } from "../graph/icons";
import { definitionsOf } from "../graph/model";
import { graphOpenings, parseGraphTarget, resolveGraphOpening, type GraphOpening } from "./graphs";
import ShortcutIcon from "./ShortcutIcon";
import { TILE_COLORS, hostOf, normalizeTarget } from "./shortcuts";

export type ShortcutDraft = Pick<DesktopItem, "kind" | "label" | "target" | "color">;

const selectClass = "w-full rounded-md border border-white/10 bg-zinc-900 px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-white/30";
const kinds: Array<{ value: DesktopItemKind; label: string }> = [
  { value: "link", label: "Link" }, { value: "app", label: "App" }, { value: "file", label: "File" }, { value: "folder", label: "Folder" },
  { value: "graph", label: "Graph" },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-2 text-xs text-gray-300">{label}{children}</label>;
}

const baseName = (path: string): string => path.replace(/\/+$/, "").split("/").pop() || path;
const parentOf = (path: string): string => path.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";

/** Lists a folder of Assets; picking an entry fills the path. */
function PathBrowser({ kind, value, onPick }: { kind: "file" | "folder"; value: string; onPick: (path: string) => void }) {
  const [directory, setDirectory] = useState<string | null>(null);
  const [root, setRoot] = useState("/");
  const [entries, setEntries] = useState<ServerFileEntry[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void getAssetsRoot().then((serverRoot) => {
      if (cancelled) return;
      setRoot(serverRoot);
      const start = (value === serverRoot || value.startsWith(`${serverRoot}/`)) ? (kind === "folder" ? value : parentOf(value)) : serverRoot;
      setDirectory(start);
    }, (reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Files are not available."); });
    return () => { cancelled = true; };
    // Only on open: later picks move the browser themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  useEffect(() => {
    if (!directory) return;
    let cancelled = false;
    setError("");
    void listServerDirectory(directory).then((list) => {
      if (!cancelled) setEntries([...list].sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name, undefined, { numeric: true })));
    }, (reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "This folder cannot be read."); });
    return () => { cancelled = true; };
  }, [directory]);

  if (error && !directory) return <p className="text-xs text-gray-500">{error}</p>;
  return (
    <div className="rounded-md border border-white/10">
      <div className="flex items-center gap-2 border-b border-white/10 px-2 py-1.5 text-[11px] text-gray-400">
        <button type="button" className="rounded p-1 hover:bg-white/10 disabled:opacity-40" aria-label="Parent folder"
          disabled={!directory || directory === root} onClick={() => directory && setDirectory(parentOf(directory))}>
          <HiOutlineArrowUturnUp className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-0 truncate font-mono">{directory ?? "…"}</span>
        {kind === "folder" && directory && <Button type="button" size="sm" variant="secondary" className="ml-auto" onClick={() => onPick(directory)}>Use this folder</Button>}
      </div>
      <ScrollArea label="Files of Assets" className="max-h-48" contentClassName="p-1">
        {error ? <p className="p-2 text-xs text-red-300">{error}</p> : !entries.length ? <p className="p-2 text-xs text-gray-500">Empty folder.</p> : (
          <ul>
            {entries.filter((entry) => kind === "file" || entry.isDirectory).map((entry) => (
              <li key={entry.path}>
                <button type="button" aria-pressed={value === entry.path}
                  onClick={() => entry.isDirectory ? setDirectory(entry.path) : onPick(entry.path)}
                  onDoubleClick={() => { if (entry.isDirectory && kind === "folder") onPick(entry.path); }}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-white/10 ${value === entry.path ? "bg-white/10 text-white" : "text-gray-300"}`}>
                  {entry.isDirectory ? <HiOutlineFolder className="h-4 w-4 shrink-0 text-sky-300" /> : <HiOutlineDocument className="h-4 w-4 shrink-0 text-gray-400" />}
                  <span className="truncate">{entry.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </div>
  );
}

/** Chooses a graph, then what opens it: Graph itself, or the app of one of its outputs. `onPick` gives the name to suggest. */
function GraphFields({ value, onPick }: { value: string; onPick: (target: string, name: string) => void }) {
  const { isAppEnabled } = useEnvironments();
  const [graphs, setGraphs] = useState<GraphSummary[] | null>(null);
  const [openings, setOpenings] = useState<{ graphId: string; list: GraphOpening[] } | null>(null);
  const [error, setError] = useState("");
  const { graphId } = parseGraphTarget(value);

  useEffect(() => {
    let cancelled = false;
    fetchGraphs().then((list) => { if (!cancelled) setGraphs(list); },
      (reason: unknown) => { if (!cancelled) { setGraphs([]); setError(reason instanceof Error ? reason.message : "Graphs are not available."); } });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!graphId) return;
    let cancelled = false;
    setError("");
    Promise.all([fetchGraph(graphId), fetchGraphCatalog()]).then(([graph, catalog]) => {
      if (!cancelled) setOpenings({ graphId, list: graphOpenings(graph, definitionsOf(catalog)) });
    }, (reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "This graph cannot be read."); });
    return () => { cancelled = true; };
  }, [graphId]);

  const graphName = graphs?.find((graph) => graph.id === graphId)?.name ?? "";
  const ready = openings?.graphId === graphId;
  const list = ready ? openings.list.filter((opening) => isAppEnabled(opening.appId)) : [];
  const iconOf = (appId: string) => apps.find((app) => app.id === appId)?.icon;
  // A shortcut to an output that is gone keeps showing its target, so it can be changed.
  const current = parseGraphTarget(value).appId ? (ready ? resolveGraphOpening(value, list)?.target : undefined) ?? value : value;
  function pickOpening(target: string) {
    const opening = list.find((item) => item.target === target);
    const single = !opening || list.filter((item) => item.appId === opening.appId).length === 1 || target.endsWith(":*");
    onPick(target, single ? graphName : opening.name);
  }
  return <>
    <Select label="Graph" showLabel className="w-full" searchable placeholder={graphs === null ? "Loading…" : graphs.length ? "Choose a graph…" : "No graph yet"}
      disabled={!graphs?.length} value={graphName ? graphId : graphId ? `Unavailable (${graphId})` : null}
      options={(graphs ?? []).map((graph) => ({
        value: graph.id, label: graph.name, keywords: graph.description, icon: <GraphOutputIcon outputs={graph.outputs} />,
        description: graph.outputs.length ? graph.outputs.join(", ") : "No output",
      }))}
      onChange={(id) => onPick(id, graphs?.find((graph) => graph.id === id)?.name ?? "")} />
    {graphId && <Select label="Open in" showLabel className="w-full" value={!ready && current !== graphId ? "Loading…" : current} disabled={!ready}
      options={[
        { value: graphId, label: "Graph", description: "Edit the graph", icon: iconOf("graph") },
        ...list.map((opening) => ({ value: opening.target, label: opening.app, description: opening.name, icon: iconOf(opening.appId) })),
        ...(ready && current !== graphId && !list.some((opening) => opening.target === current) ? [{ value: current, label: "Unavailable output", disabled: true }] : []),
      ]}
      onChange={pickOpening} />}
    {error && <p className="text-xs text-red-300">{error}</p>}
  </>;
}

export default function ShortcutEditor({ initial, editing, onClose, onSave }: {
  initial: ShortcutDraft; editing: boolean; onClose: () => void; onSave: (draft: ShortcutDraft) => void;
}) {
  const { isAppEnabled } = useEnvironments();
  const [form, setForm] = useState<ShortcutDraft>(initial);
  const [labelTouched, setLabelTouched] = useState(editing);
  const [error, setError] = useState("");
  const availableApps = environmentApps.filter((app) => app.id !== "desktop" && isAppEnabled(app.id));

  /** Suggests a name from the target while the user has not typed one. */
  function setTarget(target: string, kind = form.kind, name?: string) {
    let label = form.label;
    if (!labelTouched) {
      if (name !== undefined) label = name.slice(0, 80);
      else if (kind === "app") label = availableApps.find((app) => app.id === target)?.label ?? "";
      else if (kind === "link") label = target.trim() ? hostOf(/^[a-z]+:/i.test(target.trim()) ? target.trim() : `https://${target.trim()}`) : "";
      else label = target.trim() ? baseName(target.trim()) : "";
    }
    setForm({ ...form, kind, target, label });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const normalized = normalizeTarget(form.kind, form.target);
    if ("error" in normalized) { setError(normalized.error); return; }
    const label = form.label.trim();
    if (!label) { setError("Give the shortcut a name."); return; }
    onSave({ ...form, label: label.slice(0, 80), target: normalized.target });
  }

  const preview: DesktopItem = { ...form, id: "preview", parentId: null, grid: { col: 0, row: 0 }, free: { x: 0, y: 0 } };
  return (
    <Modal open title={editing ? "Edit shortcut" : "New shortcut"} size="sm" onClose={onClose}>
      {error && <Alert tone="danger" title={error} />}
      <form onSubmit={submit} className="space-y-5">
        <div className="flex items-center gap-4">
          <ShortcutIcon item={preview} size={56} />
          <SegmentedControl label="Shortcut type" hideLabel value={form.kind} options={kinds}
            onChange={(kind) => { setError(""); setTarget(kind === "app" ? availableApps[0]?.id ?? "" : "", kind); }} />
        </div>

        {form.kind === "link" && <Field label="Address">
          <Input autoFocus inputMode="url" maxLength={2048} value={form.target} placeholder="https://example.com"
            onChange={(event) => setTarget(event.target.value)} />
        </Field>}
        {form.kind === "app" && <Field label="Application">
          <select className={selectClass} value={form.target} onChange={(event) => setTarget(event.target.value)}>
            {!availableApps.some((app) => app.id === form.target) && <option value={form.target}>{form.target ? `Unavailable (${form.target})` : "Choose…"}</option>}
            {availableApps.map((app) => <option key={app.id} value={app.id}>{app.label}</option>)}
          </select>
        </Field>}
        {(form.kind === "file" || form.kind === "folder") && <>
          <Field label="Path on the server">
            <Input maxLength={2048} value={form.target} placeholder={form.kind === "file" ? "/srv/data/report.pdf" : "/srv/data"} onChange={(event) => setTarget(event.target.value)} />
          </Field>
          <PathBrowser kind={form.kind} value={form.target} onPick={(path) => setTarget(path)} />
        </>}

        {form.kind === "graph" && <GraphFields value={form.target} onPick={(target, name) => { setError(""); setTarget(target, "graph", name); }} />}

        <Field label="Name">
          <Input maxLength={80} value={form.label} placeholder="Shortcut name"
            onChange={(event) => { setLabelTouched(true); setForm({ ...form, label: event.target.value }); }} />
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-xs text-gray-300">Color</legend>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={form.color === null} onClick={() => setForm({ ...form, color: null })}
              className={`h-7 rounded-md border px-2 text-[11px] ${form.color === null ? "border-white text-white" : "border-white/15 text-gray-400 hover:border-white/40"}`}>Auto</button>
            {Object.entries(TILE_COLORS).map(([value, color]) => (
              <button key={value} type="button" aria-label={color.label} title={color.label} aria-pressed={form.color === value}
                onClick={() => setForm({ ...form, color: value })}
                className={`h-7 w-7 rounded-md border-2 ${color.swatch} ${form.color === value ? "border-white" : "border-transparent opacity-70 hover:opacity-100"}`} />
            ))}
          </div>
        </fieldset>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit">{editing ? "Save" : "Add to desktop"}</Button>
        </div>
      </form>
    </Modal>
  );
}
