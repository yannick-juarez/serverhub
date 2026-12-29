import { useState, type FormEvent } from "react";
import Button from "../../ui/Button";
import Modal from "../../ui/Modal";

/** Name of the copy made by File > Save as. Mounted only while open, so it starts from the current name. */
export default function SaveAsDialog({ initialName, onSave, onClose }: {
  initialName: string; onSave: (name: string) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setError("");
    try { await onSave(name.trim()); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The graph could not be saved."); setBusy(false); }
  };
  return <Modal open size="sm" title="Save graph as" busy={busy} onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => { void submit(event); }}>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">Name</span>
        <input autoFocus value={name} maxLength={120} onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)}
          className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none focus:border-white/25" />
      </label>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!name.trim()}>Save</Button>
      </div>
    </form>
  </Modal>;
}
