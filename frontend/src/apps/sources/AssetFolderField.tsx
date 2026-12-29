import { useEffect, useId, useState } from "react";
import { LuFolder, LuFolderOpen } from "react-icons/lu";
import { fetchAssetFolders } from "../../api/upload";

/** A folder of the Assets space of Files: picked from the existing ones, or typed to create it. */
export default function AssetFolderField({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [folders, setFolders] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetchAssetFolders().then((items) => { if (!cancelled) setFolders(items); })
      .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Unable to load the folders."); });
    return () => { cancelled = true; };
  }, []);
  const folder = `/${value.split("/").map((part) => part.trim()).filter(Boolean).join("/")}`;
  const isNew = folders !== null && !folders.includes(folder);

  return <div>
    <label htmlFor={id} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">Destination</label>
    <div className="flex gap-1.5">
      <div className="flex min-w-0 flex-1 items-center rounded-lg border border-white/10 bg-white/5 px-3 text-sm focus-within:border-white/25">
        <span className="shrink-0 text-gray-400">Assets /</span>
        <input id={id} type="text" disabled={disabled} value={value.replace(/^\/+/, "")} placeholder="folder (optional)"
          onChange={(event) => onChange(`/${event.target.value}`)}
          className="min-w-0 flex-1 bg-transparent py-2 pl-1.5 text-gray-100 outline-none placeholder:text-gray-500" />
      </div>
      <button type="button" title="Browse Assets folders" aria-label="Browse Assets folders" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}
        className="rounded-lg border border-white/10 bg-white/5 px-3 text-gray-300 hover:bg-white/10 disabled:opacity-50"><LuFolderOpen className="h-4 w-4" /></button>
    </div>
    {open ? <div className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-white/10 bg-black/50 py-1">
      {!folders && !error ? <p className="px-3 py-1.5 text-xs text-gray-500">Loading...</p> : null}
      {folders?.map((item) => <button key={item} type="button" onClick={() => { onChange(item); setOpen(false); }}
        style={{ paddingLeft: 12 + 16 * (item === "/" ? 0 : item.split("/").length - 1) }}
        className={`flex w-full items-center gap-2 py-1.5 pr-3 text-left text-sm hover:bg-white/10 ${item === folder ? "bg-white/10 text-white" : "text-gray-200"}`}>
        <LuFolder className="h-4 w-4 shrink-0 text-yellow-300/80" /><span className="truncate">{item === "/" ? "Assets" : item.split("/").pop()}</span>
      </button>)}
    </div> : null}
    {error ? <p className="mt-1 text-xs text-rose-300">{error}</p>
      : <p className="mt-1 text-xs text-gray-500">{isNew ? "This folder will be created in Assets." : "Files are stored in Assets and show in the Files app."}</p>}
  </div>;
}
