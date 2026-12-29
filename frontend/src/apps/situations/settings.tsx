import { useEffect, useState } from "react";
import { BiSolidMessageError } from "react-icons/bi";
import { HiOutlineChevronRight, HiOutlineFlag, HiOutlinePlus, HiOutlineTag, HiOutlineTrash, HiOutlineXMark, HiOutlineArrowPath } from "react-icons/hi2";
import { createSituationCategory, deleteSituationCategory, getSituations, updateSituationCategory, type Category, type CategoryInput, type CategoryKind, type SituationData } from "../../api/situations";
import { useEnvironments } from "../../core/environments/context";
import type { SettingsSectionDefinition } from "../../core/settings/types";
import Button from "../../ui/Button";
import Checkbox from "../../ui/Checkbox";
import ColorPicker from "../../ui/ColorPicker";
import Modal from "../../ui/Modal";
import ShortcutKey from "../../ui/ShortcutKey";
import { app } from "./app";
import { categoryBadgeColors, categoryColors } from "./colors";

const sections = [
  { kind: "priority", title: "Priorities", key: "priorities", icon: HiOutlineFlag, description: "Define the urgency of a situation." },
  { kind: "status", title: "Statuses", key: "statuses", icon: HiOutlineArrowPath, description: "Track the lifecycle of a situation." },
  { kind: "tag", title: "Tags", key: "tags", icon: HiOutlineTag, description: "Organize situations by topic." },
] as const;
const empty = (): CategoryInput => ({ label: "", color: "neutral", closed: false });
const inputClass = "rounded-lg border border-white/15 bg-zinc-900 px-3 py-2 text-sm text-white outline-none focus:border-emerald-300/60 focus:ring-1 focus:ring-emerald-300/60";

function CategoryFields({ kind, value, onChange, autoFocus = false }: { kind: CategoryKind; value: CategoryInput; onChange: (value: CategoryInput) => void; autoFocus?: boolean }) {
  return (
    <div className="space-y-5">
      <label className="block text-xs font-medium text-gray-200">Name
        <input autoFocus={autoFocus} className={`mt-2 block w-full ${inputClass}`} maxLength={80} value={value.label} onChange={(event) => onChange({ ...value, label: event.target.value })} />
      </label>
      <ColorPicker value={value.color} options={categoryColors} onChange={(color) => onChange({ ...value, color })} />
      {kind === "status" && <Checkbox label="Closed status" description="Situations with this status are no longer active." checked={value.closed} onChange={(event) => onChange({ ...value, closed: event.target.checked })} />}
    </div>
  );
}

function Settings() {
  const { canSet } = useEnvironments();
  const canManage = canSet("apps");
  const [data, setData] = useState<SituationData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedKind, setSelectedKind] = useState<CategoryKind>("priority");
  const [editing, setEditing] = useState<{ kind: CategoryKind; id?: string; value: CategoryInput } | null>(null);
  const [deleting, setDeleting] = useState<{ kind: CategoryKind; item: Category } | null>(null);
  const [target, setTarget] = useState("");
  const [newTarget, setNewTarget] = useState<CategoryInput>(empty);

  useEffect(() => {
    let mounted = true;
    getSituations().then((result) => { if (mounted) setData(result); })
      .catch((err: unknown) => { if (mounted) setError(err instanceof Error ? err.message : "Unable to load situations."); });
    return () => { mounted = false; };
  }, []);

  async function save() {
    if (!editing || busy || !editing.value.label.trim()) return;
    setBusy(true); setError("");
    try {
      const next = editing.id
        ? await updateSituationCategory(editing.kind, editing.id, editing.value)
        : await createSituationCategory(editing.kind, editing.value);
      setData(next); setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save category.");
    } finally { setBusy(false); }
  }
  async function remove() {
    if (!deleting || busy) return;
    setBusy(true); setError("");
    try {
      const replacement = target === "__new__" ? { newTarget } : target ? { targetId: target } : {};
      setData(await deleteSituationCategory(deleting.kind, deleting.item.id, replacement));
      setDeleting(null); setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete category.");
    } finally { setBusy(false); }
  }
  const listFor = (kind: CategoryKind): Category[] => !data ? [] : kind === "priority" ? data.priorities : kind === "status" ? data.statuses : data.tags;
  const affected = deleting && data ? data.situations.filter((situation) => deleting.kind === "tag"
    ? situation.tags.includes(deleting.item.id) : situation[deleting.kind] === deleting.item.id).length : 0;
  const replacements = deleting ? listFor(deleting.kind).filter((item) => item.id !== deleting.item.id) : [];
  const section = sections.find((item) => item.kind === selectedKind)!;
  const selectedItem = editing?.id ? listFor(editing.kind).find((item) => item.id === editing.id) : undefined;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">Situations</h2>
        <p className="mt-1 text-xs text-gray-400">Manage the categories used to organize situations in this environment.</p>
      </div>
      {!canManage && <p className="text-xs text-gray-400">Your group cannot change these settings.</p>}
      {error && !editing && !deleting && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {!data && !error && <p className="text-sm text-gray-400">Loading settings...</p>}
      {data && (
        <div className="grid items-start gap-4 xl:grid-cols-[200px_minmax(240px,1fr)_minmax(300px,380px)]">
          <nav aria-label="Situation settings categories" className="rounded-xl border border-white/10 bg-white/[0.03] p-2">
            <p className="px-3 py-2 text-[10px] font-semibold uppercase tracking-widest text-gray-500">Categories</p>
            {sections.map(({ kind, title, key, icon: Icon }) => (
              <button key={kind} type="button" disabled={busy} aria-current={selectedKind === kind ? "page" : undefined} onClick={() => { setSelectedKind(kind); setEditing(null); setError(""); }} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition disabled:opacity-50 ${selectedKind === kind ? "bg-rose-500/15 text-rose-200" : "text-gray-400 hover:bg-white/5 hover:text-white"}`}>
                <Icon className="h-4 w-4 shrink-0" />
                <span className="flex-1">{title}</span>
                <span className="rounded-md bg-white/5 px-1.5 py-0.5 text-xs text-gray-400">{data[key].length}</span>
              </button>
            ))}
          </nav>
          <section className="min-w-0 rounded-xl border border-white/10 bg-white/[0.03]">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 p-4">
              <div><h3 className="font-semibold">{section.title}</h3><p className="mt-1 text-xs text-gray-400">{section.description}</p></div>
              {canManage && <Button size="sm" onClick={() => { setError(""); setEditing({ kind: selectedKind, value: empty() }); }} disabled={busy}><HiOutlinePlus className="h-4 w-4" /> Add</Button>}
            </div>
            <div className="space-y-1 p-2">
              {listFor(selectedKind).map((item) => (
                <div key={item.id} className={`flex items-center gap-3 rounded-lg px-3 py-3 ${editing?.id === item.id && editing.kind === selectedKind ? "bg-white/10" : "bg-white/[0.02]"}`}>
                  <span className={`inline-flex min-w-0 items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium ${categoryBadgeColors[item.color]}`}>
                    <span className={`h-2 w-2 shrink-0 rounded-full ${categoryColors.find((color) => color.value === item.color)?.swatch}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {selectedKind === "status" && <span className="text-xs text-gray-500">{item.closed ? "Closed" : "Active"}</span>}
                  {canManage && <button type="button" aria-label={`Edit ${item.label}`} disabled={busy} onClick={() => { setError(""); setEditing({ kind: selectedKind, id: item.id, value: { label: item.label, color: item.color, closed: item.closed } }); }} className="ml-auto flex items-center gap-1 text-xs text-gray-400 hover:text-white disabled:opacity-50">Edit <HiOutlineChevronRight className="h-4 w-4" /></button>}
                </div>
              ))}
              {listFor(selectedKind).length === 0 && <p className="px-3 py-6 text-center text-xs text-gray-400">No {section.title.toLowerCase()} yet.</p>}
            </div>
          </section>
          {editing ? (
            <aside aria-label={editing.id ? `Edit ${section.title}` : `Add ${section.title}`} className="min-w-0 rounded-xl border border-white/15 bg-zinc-950 shadow-xl">
              <form onSubmit={(event) => { event.preventDefault(); void save(); }} onKeyDown={(event) => { if (event.key === "Escape" && !busy && !deleting) { event.stopPropagation(); setEditing(null); setError(""); } }}>
                <div className="flex items-start justify-between gap-3 border-b border-white/10 p-4">
                  <div><p className="text-[10px] font-semibold uppercase tracking-widest text-rose-300">{section.title}</p><h3 className="mt-1 font-semibold">{editing.id ? "Edit category" : "New category"}</h3></div>
                  <button type="button" aria-label="Close editor" disabled={busy} onClick={() => { setEditing(null); setError(""); }} className="rounded-md p-1 text-gray-400 hover:bg-white/10 hover:text-white"><HiOutlineXMark className="h-5 w-5" /></button>
                </div>
                <div className="space-y-5 p-4">
                  <CategoryFields key={`${editing.kind}-${editing.id ?? "new"}`} kind={editing.kind} value={editing.value} autoFocus onChange={(value) => setEditing({ ...editing, value })} />
                  <div><p className="mb-2 text-xs text-gray-400">Preview</p><span className={`inline-flex rounded-full border px-3 py-1 text-xs font-medium ${categoryBadgeColors[editing.value.color]}`}>{editing.value.label.trim() || "Category name"}</span></div>
                  {error && !deleting && <p role="alert" className="text-sm text-red-300">{error}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-white/10 p-4">
                  {selectedItem && <Button variant="destructive" disabled={busy} onClick={() => { setError(""); setTarget(""); setNewTarget(empty()); setDeleting({ kind: editing.kind, item: selectedItem }); }}><HiOutlineTrash className="h-4 w-4" /> Delete</Button>}
                  <div className="ml-auto flex gap-2"><Button variant="secondary" disabled={busy} aria-keyshortcuts="Escape" onClick={() => { setEditing(null); setError(""); }}>Cancel <ShortcutKey>Esc</ShortcutKey></Button><Button type="submit" aria-keyshortcuts="Enter" loading={busy} disabled={!editing.value.label.trim()}>Save <ShortcutKey>Enter</ShortcutKey></Button></div>
                </div>
              </form>
            </aside>
          ) : (
            <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-gray-500">{canManage ? "Select a category to edit its details." : "Category editing is available to environment administrators."}</div>
          )}
        </div>
      )}
      <Modal open={deleting !== null} title={`Delete ${deleting?.item.label ?? "category"}?`} busy={busy} onClose={() => { setDeleting(null); setError(""); }}>
        <p className="text-sm text-gray-300">{affected} situation{affected === 1 ? "" : "s"} use this category.{affected > 0 ? " Choose a replacement to move them." : " You can delete it or merge it into another category."}</p>
        <label className="block text-xs text-gray-400">Replacement
          <select className={`mt-2 block w-full ${inputClass}`} value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">No replacement</option>
            {replacements.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            <option value="__new__">Create a new category...</option>
          </select>
        </label>
        {target === "__new__" && deleting && <CategoryFields kind={deleting.kind} value={newTarget} onChange={setNewTarget} />}
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => { setDeleting(null); setError(""); }} disabled={busy}>Cancel</Button><Button variant="destructive" onClick={() => void remove()} loading={busy} disabled={(affected > 0 && !target) || (target === "__new__" && !newTarget.label.trim())}>Delete{target ? " and merge" : ""}</Button></div>
      </Modal>
    </div>
  );
}

export const settingsSection: SettingsSectionDefinition = {
  available: ({ appAccess }) => appAccess("situations") !== "none",
  parameters: [
    { label: "Priorities", keywords: "urgency" },
    { label: "Statuses", keywords: "lifecycle closed status" },
    { label: "Tags", keywords: "topics" },
  ],
  key: "situations", label: "Situations", description: "Priorities, statuses and tags", component: Settings,
  icon: BiSolidMessageError, color: app.color, order: 40,
};
