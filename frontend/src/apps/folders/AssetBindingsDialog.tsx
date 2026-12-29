import { useEffect, useMemo, useState } from "react";
import { HiOutlineLink, HiOutlinePencilSquare, HiOutlinePlus, HiOutlineTrash, HiOutlineXMark } from "react-icons/hi2";
import Modal from "../../ui/Modal";
import Button from "../../ui/Button";
import Input from "../../components/Input";
import {
  CONDITION_OPERATORS, createAssetBinding, deleteAssetBinding, describeWhere, fetchAssetBindings, previewBindingMatch, updateAssetBinding,
  type AssetBinding, type AssetBindingInput, type AssetKind, type BindingCondition, type BindingMatch, type BindingTarget,
} from "../../api/assets";
import { fetchGraphLocationSources, fetchGraphOrbitSources } from "../../api/graphs";

type Source = { graphId: string; nodeId: string; name: string };
type Draft = AssetBindingInput & { id?: string };

/** Columns a where clause usually tests, per kind of data (any other column of the rows can be typed). */
const COLUMNS: Record<BindingTarget, string[]> = {
  orbits: ["name", "noradId", "cosparId", "category", "orbitClass", "description", "inclination", "periodMinutes", "apogeeKm", "perigeeKm"],
  locations: ["label", "category", "description", "key", "latitude", "longitude"],
};
const TARGET_LABELS: Record<BindingTarget, string> = { orbits: "Objects in orbit", locations: "Locations" };
const sourceKey = (source: { graphId?: string; nodeId?: string }) => source.graphId && source.nodeId ? `${source.graphId}:${source.nodeId}` : "";

/**
 * Joins a 3D model or an image of Assets to data rows: the rows of Orbits or Locations outputs that pass a where clause.
 * Globe draws the asset on each joined object. The preview runs the clause on the live rows of the sources.
 */
export default function AssetBindingsDialog({ asset, kind, onClose, onChanged }: {
  /** Path inside Assets, e.g. models/iss/scene.gltf. */
  asset: string;
  kind: AssetKind;
  onClose: () => void;
  onChanged?: (message: string) => void;
}) {
  const [bindings, setBindings] = useState<AssetBinding[] | null>(null);
  const [sources, setSources] = useState<Record<BindingTarget, Source[]>>({ orbits: [], locations: [] });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ results: (BindingMatch & { source: string })[]; error?: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([fetchAssetBindings(asset), fetchGraphOrbitSources().catch(() => []), fetchGraphLocationSources().catch(() => [])])
      .then(([loaded, orbits, locations]) => {
        if (cancelled) return;
        setBindings(loaded);
        setSources({ orbits, locations });
      })
      .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Cannot load the bindings."); });
    return () => { cancelled = true; };
  }, [asset]);

  const blank = (): Draft => ({
    asset, target: "orbits", match: "all", conditions: [{ column: "name", operator: "contains", value: "" }],
    size: kind === "image" ? 32 : 48, scale: 1,
  });
  const edit = (binding?: AssetBinding) => {
    setPreview(null);
    setError("");
    setDraft(binding ? { id: binding.id, asset, target: binding.target, graphId: binding.graphId, nodeId: binding.nodeId, match: binding.match,
      conditions: binding.conditions.map((condition) => ({ ...condition })), size: binding.size, scale: binding.scale, label: binding.label } : blank());
  };
  const patch = (value: Partial<Draft>) => { setPreview(null); setDraft((current) => current ? { ...current, ...value } : current); };
  const patchCondition = (index: number, value: Partial<BindingCondition>) =>
    patch({ conditions: draft!.conditions.map((condition, position) => position === index ? { ...condition, ...value } : condition) });

  const targetSources = useMemo(() => draft ? sources[draft.target] : [], [draft, sources]);
  const previewSources = useMemo(() => !draft ? [] : draft.graphId ? targetSources.filter((source) => sourceKey(source) === sourceKey(draft)) : targetSources,
    [draft, targetSources]);

  const runPreview = async () => {
    if (!draft) return;
    setPreviewing(true);
    try {
      const results = await Promise.all(previewSources.map(async (source) => ({
        source: source.name, ...(await previewBindingMatch(source.graphId, source.nodeId, { match: draft.match, conditions: draft.conditions })),
      })));
      setPreview({ results });
    } catch (reason) {
      setPreview({ results: [], error: reason instanceof Error ? reason.message : "Preview failed." });
    } finally {
      setPreviewing(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const { id, ...input } = draft;
      const body = { ...input, graphId: input.graphId ?? "", nodeId: input.nodeId ?? "" };
      const saved = id ? await updateAssetBinding(id, body) : await createAssetBinding(body);
      setBindings((current) => id ? (current ?? []).map((item) => item.id === id ? saved : item) : [...(current ?? []), saved]);
      setDraft(null);
      onChanged?.(id ? "Binding saved" : "Asset joined to data");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Cannot save the binding.");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (binding: AssetBinding) => {
    setBusy(true);
    try {
      await deleteAssetBinding(binding.id);
      setBindings((current) => (current ?? []).filter((item) => item.id !== binding.id));
      if (draft?.id === binding.id) setDraft(null);
      onChanged?.("Binding removed");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Cannot remove the binding.");
    } finally {
      setBusy(false);
    }
  };

  const sourceName = (binding: Pick<AssetBinding, "target" | "graphId" | "nodeId">) => binding.graphId
    ? sources[binding.target].find((source) => sourceKey(source) === sourceKey(binding))?.name ?? "a deleted output"
    : `every ${TARGET_LABELS[binding.target].toLowerCase()} source`;
  const select = "rounded-md border border-white/15 bg-black px-2 py-1.5 text-xs text-neutral-200 focus-visible:outline focus-visible:outline-white/60";

  return <Modal open title="Join to data" size="md" busy={busy} onClose={onClose}
    headerContent={<span className="min-w-0 truncate text-xs text-neutral-400" title={asset}>{asset}</span>}>
    <p className="text-xs leading-relaxed text-neutral-400">
      Globe draws this {kind === "model" ? "3D model" : "image"} on every row of the chosen data that passes the where clause.
      Several rows at the same place (e.g. the modules of the ISS) each get one: narrow the clause to one of them.
    </p>
    {error && <p role="alert" className="rounded-md border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p>}

    {!draft && <section className="space-y-2">
      {bindings === null && !error && <p className="text-xs text-neutral-400">Loading…</p>}
      {bindings?.length === 0 && <p className="text-xs text-neutral-400">Not joined to any data yet.</p>}
      {bindings?.map((binding) => <div key={binding.id} className="flex items-start gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
        <HiOutlineLink aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" />
        <div className="min-w-0 flex-1 text-xs">
          <div className="font-medium text-neutral-100">{binding.label || `${TARGET_LABELS[binding.target]} where ${describeWhere(binding)}`}</div>
          <div className="mt-0.5 text-neutral-400">{binding.label ? `Where ${describeWhere(binding)} · ` : ""}{sourceName(binding)}</div>
        </div>
        <button type="button" onClick={() => edit(binding)} className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white" aria-label="Edit binding"><HiOutlinePencilSquare className="h-4 w-4" /></button>
        <button type="button" onClick={() => void remove(binding)} disabled={busy} className="rounded p-1 text-neutral-400 hover:bg-red-500/10 hover:text-red-300" aria-label="Remove binding"><HiOutlineTrash className="h-4 w-4" /></button>
      </div>)}
      <div className="flex justify-between gap-2 pt-1">
        <Button variant="secondary" onClick={onClose}>Close</Button>
        <Button onClick={() => edit()} disabled={bindings === null}><HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Join to data</Button>
      </div>
    </section>}

    {draft && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-neutral-400">Data
          <select className={`${select} mt-1 block w-full`} value={draft.target}
            onChange={(event) => { const target = event.target.value as BindingTarget; patch({ target, graphId: undefined, nodeId: undefined, conditions: [{ column: COLUMNS[target][0], operator: "contains", value: "" }] }); }}>
            <option value="orbits">{TARGET_LABELS.orbits}</option>
            <option value="locations">{TARGET_LABELS.locations}</option>
          </select>
        </label>
        <label className="block text-xs text-neutral-400">Source
          <select className={`${select} mt-1 block w-full`} value={sourceKey(draft)}
            onChange={(event) => { const source = targetSources.find((item) => sourceKey(item) === event.target.value); patch({ graphId: source?.graphId, nodeId: source?.nodeId }); }}>
            <option value="">Every source</option>
            {targetSources.map((source) => <option key={sourceKey(source)} value={sourceKey(source)}>{source.name}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 flex items-center gap-2 text-xs text-neutral-400">
          Where
          {draft.conditions.length > 1 && <select className={select} value={draft.match} aria-label="Combine conditions" onChange={(event) => patch({ match: event.target.value as "all" | "any" })}>
            <option value="all">all conditions hold (and)</option>
            <option value="any">any condition holds (or)</option>
          </select>}
        </legend>
        <datalist id="binding-columns">{COLUMNS[draft.target].map((column) => <option key={column} value={column} />)}</datalist>
        {draft.conditions.map((condition, index) => <div key={index} className="flex items-center gap-2">
          <input list="binding-columns" aria-label={`Column of condition ${index + 1}`} value={condition.column} onChange={(event) => patchCondition(index, { column: event.target.value })}
            className={`${select} w-36`} placeholder="column" />
          <select className={select} aria-label={`Operator of condition ${index + 1}`} value={condition.operator} onChange={(event) => patchCondition(index, { operator: event.target.value as BindingCondition["operator"] })}>
            {CONDITION_OPERATORS.map((operator) => <option key={operator.value} value={operator.value}>{operator.label}</option>)}
          </select>
          <input aria-label={`Value of condition ${index + 1}`} value={condition.value} onChange={(event) => patchCondition(index, { value: event.target.value })}
            placeholder={condition.operator === "in" ? "a, b, c" : condition.operator === "like" ? "STARLINK*" : condition.operator === "matches" ? "^ISS \\(ZARYA\\)$" : "value"} className={`${select} min-w-0 flex-1`} />
          <button type="button" onClick={() => patch({ conditions: draft.conditions.filter((_, position) => position !== index) })}
            className="rounded p-1 text-neutral-500 hover:bg-white/10 hover:text-white" aria-label={`Remove condition ${index + 1}`}><HiOutlineXMark className="h-4 w-4" /></button>
        </div>)}
        <button type="button" onClick={() => patch({ conditions: [...draft.conditions, { column: COLUMNS[draft.target][0], operator: "contains", value: "" }] })}
          className="flex items-center gap-1 text-xs text-violet-300 hover:text-violet-100"><HiOutlinePlus className="h-3.5 w-3.5" />Add a condition</button>
        {draft.conditions.length === 0 && <p className="text-[11px] text-amber-300">No condition: every row is joined.</p>}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-xs text-neutral-400">{kind === "model" ? "Minimum size (px)" : "Width (px)"}
          <Input type="number" min={4} max={512} value={String(draft.size)} onChange={(event) => patch({ size: Number(event.target.value) })} />
        </label>
        {kind === "model" && <label className="block text-xs text-neutral-400">Scale
          <Input type="number" min={0.001} step="any" value={String(draft.scale)} onChange={(event) => patch({ scale: Number(event.target.value) })} />
        </label>}
        <label className="block text-xs text-neutral-400">Name <span className="text-neutral-600">(optional)</span>
          <Input value={draft.label ?? ""} onChange={(event) => patch({ label: event.target.value })} placeholder="e.g. SpaceX Dragon" />
        </label>
      </div>

      <section className="space-y-2 rounded-lg border border-white/10 bg-white/[0.02] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-neutral-300">Preview</span>
          <Button size="sm" variant="secondary" loading={previewing} disabled={previewSources.length === 0} onClick={() => void runPreview()}>Check matches</Button>
        </div>
        {previewSources.length === 0 && <p className="text-[11px] text-neutral-500">No {TARGET_LABELS[draft.target].toLowerCase()} source yet: save a graph with that output first.</p>}
        {preview?.error && <p role="alert" className="text-[11px] text-red-300">{preview.error}</p>}
        {preview?.results.map((result) => <div key={result.source} className="text-[11px]">
          <div className={result.matched === 0 ? "text-amber-300" : result.matched > 1 ? "text-amber-200" : "text-emerald-300"}>
            {result.source}: {result.matched.toLocaleString()} of {result.total.toLocaleString()} row{result.total === 1 ? "" : "s"} joined
            {result.matched > 1 && " — one asset is drawn on each"}
          </div>
          {result.sample.length > 0 && <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto text-neutral-400">
            {result.sample.map((row, index) => <li key={`${row.id}-${index}`} className="truncate">{row.name} <span className="text-neutral-600">· {row.id}{row.detail ? ` · ${row.detail}` : ""}</span></li>)}
            {result.matched > result.sample.length && <li className="text-neutral-600">…and {(result.matched - result.sample.length).toLocaleString()} more</li>}
          </ul>}
        </div>)}
      </section>

      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={() => setDraft(null)} disabled={busy}>Back</Button>
        <Button type="submit" loading={busy} disabled={draft.conditions.some((condition) => !condition.column.trim())}>{draft.id ? "Save" : "Join"}</Button>
      </div>
    </form>}
  </Modal>;
}
