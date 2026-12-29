import { useEffect, useState, type FormEvent } from "react";
import { HiBars3, HiOutlineArrowDown, HiOutlineArrowUp, HiOutlinePlus, HiOutlineXMark } from "react-icons/hi2";
import { fetchLabelKeywords, saveLabelKeywords } from "../../../api/db";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import IconButton from "../../../ui/IconButton";
import Skeleton from "../../../ui/Skeleton";
import { useToaster } from "../../../ui/toaster-context";

const normalize = (value: string) => value.split("+").map((part) => part.trim().toLowerCase()).filter(Boolean).join("+");
const iconButtonClass = "border-white/10 bg-white/5 text-slate-300 enabled:hover:bg-white/10 enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-30";

/** Settings > Databases: the ordered column names used to label linked rows in the Database app. */
const LabelKeywordsSettings = () => {
  const toaster = useToaster();
  const [saved, setSaved] = useState<string[]>([]);
  const [defaults, setDefaults] = useState<string[]>([]);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [dragged, setDragged] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  useEffect(() => {
    fetchLabelKeywords()
      .then((data) => { setSaved(data.keywords); setKeywords(data.keywords); setDefaults(data.defaults); })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load label keywords."))
      .finally(() => setLoading(false));
  }, []);

  const dirty = keywords.join(",") !== saved.join(",");
  const isDefault = keywords.join(",") === defaults.join(",");

  const move = (index: number, offset: number) => setKeywords((previous) => {
    const next = [...previous];
    const [item] = next.splice(index, 1);
    next.splice(index + offset, 0, item);
    return next;
  });

  /** Drops the dragged keyword in place of the target, before it when moving up, after it when moving down. */
  const moveTo = (keyword: string, target: string) => setKeywords((previous) => {
    const from = previous.indexOf(keyword);
    const to = previous.indexOf(target);
    if (from < 0 || to < 0 || from === to) return previous;
    const next = [...previous];
    next.splice(from, 1);
    next.splice(to, 0, keyword);
    return next;
  });

  const endDrag = () => {
    setDragged(null);
    setDragOver(null);
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const value = normalize(draft);
    if (!value) return;
    if (!/^[\w$+]+$/.test(value)) {
      setError("Use column names (letters, digits, _), joined with + to combine several.");
      return;
    }
    setError("");
    // A keyword added again moves to the top, the usual reason to add it.
    setKeywords((previous) => [value, ...previous.filter((item) => item !== value)]);
    setDraft("");
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const data = await saveLabelKeywords(keywords);
      setSaved(data.keywords);
      setKeywords(data.keywords);
      toaster.success("Label keywords saved");
    } catch (err) {
      toaster.error(err instanceof Error ? err.message : "Unable to save label keywords.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-white/10 bg-black/30 p-3">
      <h3 className="text-sm font-semibold text-slate-100">Linked row labels</h3>
      <p className="mt-1 text-xs text-slate-400">
        A column that points to another table shows the linked row's label, such as <span className="font-mono text-slate-300">42 Beyoncé</span>.
        For each row, the first column below that has a value is used: put <span className="font-mono text-slate-300">username</span> before{" "}
        <span className="font-mono text-slate-300">first_name</span> to fall back on the first name when there is no username.
        Join columns with <span className="font-mono text-slate-300">+</span> to combine them.
      </p>

      {error ? <Alert tone="danger" title={error} className="mt-3" /> : null}

      <form onSubmit={add} className="mt-3 flex gap-2">
        <input value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="Column name"
          placeholder="Column name, e.g. username or first_name+last_name"
          className="min-w-0 flex-1 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-mono text-xs text-slate-100 outline-none placeholder:font-sans placeholder:text-slate-500 focus:border-white/30" />
        <Button type="submit" variant="secondary" disabled={!draft.trim()}><HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Add</Button>
      </form>

      {loading ? (
        <div className="mt-3 space-y-1.5">{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-8 w-full" />)}</div>
      ) : (
        <ol aria-label="Label keywords, most telling first" className="mt-3 space-y-1">
          {keywords.map((keyword, index) => {
            const draggedIndex = dragged ? keywords.indexOf(dragged) : -1;
            const isTarget = dragOver === keyword && dragged !== null && dragged !== keyword;
            // Line where the keyword will land: above when moving up, below when moving down.
            const dropLine = !isTarget ? "" : draggedIndex > index ? "before:top-[-3px]" : "before:bottom-[-3px]";
            return (
            <li key={keyword}
              draggable
              onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", keyword); setDragged(keyword); }}
              onDragOver={(event) => {
                if (!dragged) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dragOver !== keyword) setDragOver(keyword);
              }}
              onDrop={(event) => { event.preventDefault(); if (dragged) moveTo(dragged, keyword); endDrag(); }}
              onDragEnd={endDrag}
              className={`relative flex cursor-grab items-center gap-2 rounded-lg border py-1 pl-2 pr-1 transition-colors active:cursor-grabbing ${
                dragged === keyword ? "border-white/20 bg-white/10 opacity-40" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
              } ${isTarget ? `before:pointer-events-none before:absolute before:inset-x-1 before:h-0.5 before:rounded-full before:bg-sky-300 ${dropLine}` : ""}`}>
              <HiBars3 aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500" />
              <span className="w-5 shrink-0 text-right text-[11px] tabular-nums text-slate-500">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-100">
                {keyword.split("+").map((part, partIndex) => (
                  <span key={part}>{partIndex > 0 ? <span className="px-1 text-slate-500">+</span> : null}{part}</span>
                ))}
              </span>
              <IconButton icon={<HiOutlineArrowUp />} sizeClassName="h-7 w-7" iconClassName="h-3.5 w-3.5" className={iconButtonClass}
                disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${keyword} up`} title="Move up" />
              <IconButton icon={<HiOutlineArrowDown />} sizeClassName="h-7 w-7" iconClassName="h-3.5 w-3.5" className={iconButtonClass}
                disabled={index === keywords.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${keyword} down`} title="Move down" />
              <IconButton icon={<HiOutlineXMark />} sizeClassName="h-7 w-7" iconClassName="h-3.5 w-3.5" className={iconButtonClass}
                onClick={() => setKeywords((previous) => previous.filter((item) => item !== keyword))} aria-label={`Remove ${keyword}`} title="Remove" />
            </li>
            );
          })}
          {keywords.length === 0 ? <li className="px-1 py-2 text-xs text-slate-500">No keywords: saving restores the defaults.</li> : null}
        </ol>
      )}

      <p className="mt-2 text-[11px] text-slate-500">
        Drag a keyword, or use the arrows, to change the order. After the list, a column ending in name, title or label is used, else the first text column. Ids, passwords, hashes and tokens never are.
      </p>

      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" disabled={loading || isDefault} onClick={() => setKeywords(defaults)}>Reset to defaults</Button>
        <Button disabled={loading || !dirty} loading={saving} onClick={() => { void save(); }}>Save</Button>
      </div>
    </section>
  );
};

export default LabelKeywordsSettings;
