import { useEffect, useState } from "react";
import { LuArrowUp, LuFolder, LuFolderOpen } from "react-icons/lu";
import { getAssetsRoot, listServerDirectory, type ServerFileEntry } from "../api/files";
import ScrollArea from "./ScrollArea";

const inputClass = "w-full rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-gray-100 outline-none transition placeholder:text-gray-600 focus:border-violet-300/50";

const trimSlashes = (value: string) => value.replace(/\/+$/, "") || "/";
/** Whether a path is Assets or inside it. */
const isWithin = (candidate: string, root: string) => {
  const target = trimSlashes(candidate.trim()), base = trimSlashes(root);
  return base === "/" ? target.startsWith("/") : target === base || target.startsWith(`${base}/`);
};

/** A folder path input with an inline browser of the folders of Assets. */
export default function FolderPathField({ value, placeholder, onChange, inputClassName = inputClass }: {
  value: string; placeholder?: string; onChange: (value: string) => void; inputClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState(value || "/");
  const [entries, setEntries] = useState<ServerFileEntry[] | null>(null);
  const [error, setError] = useState("");
  const [root, setRoot] = useState<string | null>(null);
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    let base = root;
    if (base === null) {
      try { base = trimSlashes(await getAssetsRoot()); setRoot(base); }
      catch (reason) { setError(reason instanceof Error ? reason.message : "Assets is not available."); setEntries([]); setOpen(true); return; }
    }
    setPath(value.trim() && isWithin(value, base) ? trimSlashes(value.trim()) : base);
    setOpen(true);
  };
  useEffect(() => {
    if (!open || root === null) return;
    let cancelled = false;
    setEntries(null); setError("");
    listServerDirectory(path).then((items) => { if (!cancelled) setEntries(items.filter((item) => item.isDirectory)); })
      .catch((reason: Error) => { if (!cancelled) setError(reason.message); });
    return () => { cancelled = true; };
  }, [open, path, root]);
  const atRoot = root === null || trimSlashes(path) === root;
  const parent = path.replace(/\/+$/, "").split("/").slice(0, -1).join("/") || "/";
  return <div>
    <div className="flex gap-1.5">
      <input className={inputClassName} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
      <button type="button" title="Browse folders" aria-label="Browse folders" onClick={() => { void toggle(); }}
        className="rounded-md border border-white/10 bg-white/5 px-2 text-gray-300 hover:bg-white/10"><LuFolderOpen className="h-3.5 w-3.5" /></button>
    </div>
    {open && <div className="mt-1.5 rounded-md border border-white/10 bg-black/50">
      <div className="flex items-center gap-1 border-b border-white/10 px-2 py-1">
        <button type="button" aria-label="Parent folder" disabled={atRoot} className="rounded p-1 text-gray-300 hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent" onClick={() => setPath(parent)}><LuArrowUp className="h-3 w-3" /></button>
        <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-gray-400">{path}</span>
        <button type="button" className="rounded bg-violet-500/30 px-1.5 py-0.5 text-[10.5px] font-semibold text-violet-100 hover:bg-violet-500/50"
          onClick={() => { onChange(path); setOpen(false); }}>Use</button>
      </div>
      <ScrollArea label="Folders" className="max-h-44" contentClassName="py-0.5">
        {error && <p className="px-2 py-1.5 text-[11px] text-rose-300">{error}</p>}
        {!entries && !error && <p className="px-2 py-1.5 text-[11px] text-gray-500">Loading…</p>}
        {entries?.length === 0 && <p className="px-2 py-1.5 text-[11px] text-gray-500">No subfolder.</p>}
        {entries?.map((entry) => <button key={entry.path} type="button" onClick={() => setPath(entry.path)} onDoubleClick={() => { onChange(entry.path); setOpen(false); }}
          className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] text-gray-200 hover:bg-white/10">
          <LuFolder className="h-3 w-3 shrink-0 text-yellow-300/80" /><span className="truncate">{entry.name}</span>
        </button>)}
      </ScrollArea>
      {root && <p className="border-t border-white/10 px-2 py-1 text-[10.5px] text-gray-500">Folders of Assets. One that does not exist yet can be typed.</p>}
    </div>}
  </div>;
}
