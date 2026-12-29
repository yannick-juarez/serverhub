import { useState } from "react";
import { createLocalFolder, testLocalFolder, updateLocalFolder, type LocalFolderSource } from "../../api/connections";
import Button from "../../ui/Button";
import Modal from "../../ui/Modal";
import { useToaster } from "../../ui/toaster-context";

const inputClass = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-gray-100 outline-none focus:border-white/25";

/** Registers a folder of the server as a data source, for Graph pipelines. Platform administrators only: the folder is on the server itself. */
export default function LocalFolderEditor({ initial, onClose, onSaved }: {
  initial?: LocalFolderSource;
  onClose: () => void;
  onSaved: (folder: LocalFolderSource) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [path, setPath] = useState(initial?.path ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const toaster = useToaster();
  const [error, setError] = useState("");

  const test = async () => {
    setBusy("test"); setError("");
    try {
      const result = await testLocalFolder(null, { name: name || "test", path });
      toaster.success("Folder available", { description: `${result.path} · ${result.entries} entr${result.entries === 1 ? "y" : "ies"}` });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Folder unavailable.");
    } finally { setBusy(null); }
  };
  const save = async () => {
    setBusy("save"); setError("");
    try {
      const body = { name: name.trim(), path: path.trim(), description: description.trim() };
      onSaved(initial ? await updateLocalFolder(initial.id, body) : await createLocalFolder(body));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save this folder.");
    } finally { setBusy(null); }
  };

  return <Modal open title={initial ? "Edit local folder" : "New local folder"} size="sm" busy={busy === "save"} onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <p className="text-sm text-gray-400">A folder of this server that Graph pipelines can read: list its files, match file names from a database, use them as contact photos. Everyone who builds graphs in this environment can then read it; Files does not show it.</p>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">Name</span>
        <input autoFocus className={inputClass} value={name} onChange={(event) => setName(event.target.value)} placeholder="User avatars" />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">Folder (absolute path)</span>
        <input className={`${inputClass} font-mono`} value={path} onChange={(event) => setPath(event.target.value)} placeholder="/srv/uploads/avatars" spellCheck={false} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">Description</span>
        <input className={inputClass} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional" />
      </label>
      {error && <p role="alert" className="break-words text-sm text-rose-300">{error}</p>}
      <div className="flex justify-between gap-2">
        <Button variant="secondary" onClick={() => { void test(); }} loading={busy === "test"} disabled={!path.trim() || !!busy}>Test</Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy === "save"}>Cancel</Button>
          <Button type="submit" loading={busy === "save"} disabled={!name.trim() || !path.trim()}>{initial ? "Save" : "Add folder"}</Button>
        </div>
      </div>
    </form>
  </Modal>;
}
