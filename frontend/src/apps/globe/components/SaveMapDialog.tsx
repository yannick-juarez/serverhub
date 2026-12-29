import { useEffect, useState, type FormEvent } from "react";
import Button from "../../../ui/Button";
import FolderPathField from "../../../ui/FolderPathField";
import Modal from "../../../ui/Modal";

const inputClass = "w-full rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-gray-100 outline-none placeholder:text-gray-600 focus:border-white/40";

/** Name and folder of a new map file. */
export default function SaveMapDialog({ title, initialName, folder, onSave, onClose }: {
  title: string; initialName: string; folder: string; onSave: (name: string, folder: string) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [target, setTarget] = useState(folder);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The default folder may still be loading when the dialog opens.
  useEffect(() => { setTarget((previous) => previous || folder); }, [folder]);
  const cleaned = name.trim().replace(/\.map\.json$/i, "");
  const problem = /[/\\]/.test(cleaned) || cleaned.startsWith(".") ? "A name cannot contain / or \\, nor start with a dot." : "";
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!cleaned || problem || !target.trim() || busy) return;
    setBusy(true);
    setError("");
    try { await onSave(cleaned, target); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The map could not be saved."); setBusy(false); }
  };
  return <Modal open size="sm" compact title={title} busy={busy} onClose={onClose}>
    <form onSubmit={(event) => { void submit(event); }} className="space-y-3">
      <label className="block text-xs text-gray-300"><span className="mb-1 block">Name</span>
        <input autoFocus className={inputClass} value={name} maxLength={150} placeholder="My map" onChange={(event) => setName(event.target.value)} /></label>
      <div className="text-xs text-gray-300"><span className="mb-1 block">Folder in Files</span>
        <FolderPathField value={target} onChange={setTarget} inputClassName={inputClass} /></div>
      {(problem || error) && <p role="alert" className="text-xs text-rose-300">{problem || error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!cleaned || !!problem || !target.trim()}>Save</Button>
      </div>
    </form>
  </Modal>;
}
