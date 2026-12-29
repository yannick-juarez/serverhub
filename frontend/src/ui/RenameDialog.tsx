import { useEffect, useState } from "react";
import Button from "./Button";
import Modal from "./Modal";

/** Asks for the new name of a file. `onRename` answers false to stay open (it tells why itself). */
export default function RenameDialog({ open, title, name, maxLength = 255, onRename, onClose }: {
  open: boolean; title: string; name: string; maxLength?: number; onRename: (name: string) => Promise<boolean>; onClose: () => void;
}) {
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setValue(name); }, [open, name]);
  const submit = async () => {
    const next = value.trim();
    if (!next || busy) return;
    if (next === name) { onClose(); return; }
    setBusy(true);
    try { if (await onRename(next)) onClose(); } finally { setBusy(false); }
  };
  return <Modal open={open} title={title} size="sm" busy={busy} onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <input autoFocus aria-label="Name" value={value} maxLength={maxLength} onChange={(event) => setValue(event.target.value)} onFocus={(event) => event.target.select()}
        className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-gray-100 outline-none focus:border-white/25" />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!value.trim()}>Rename</Button>
      </div>
    </form>
  </Modal>;
}
