import { useId, useState, type FormEvent } from 'react';
import type { NoteFolder } from '../../api/notes';
import Input from '../../components/Input';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import Checkbox from '../../ui/Checkbox';
import ConfirmDialog from '../../ui/ConfirmDialog';
import Modal from '../../ui/Modal';

const message = (reason: unknown) => reason instanceof Error ? reason.message : 'The operation could not be completed.';

/** Creates a folder, or renames `folder`. */
export function FolderForm({ folder, onSave, onClose }: {
  folder?: NoteFolder; onSave: (name: string) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(folder?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameId = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError('A name is required.'); return; }
    setBusy(true); setError('');
    try { await onSave(name.trim()); onClose(); } catch (reason) { setError(message(reason)); } finally { setBusy(false); }
  };
  return <Modal open size="sm" title={folder ? 'Rename folder' : 'New folder'} busy={busy} onClose={onClose}>
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <div className="space-y-2">
        <label htmlFor={nameId} className="block text-xs text-gray-300">Name</label>
        <Input id={nameId} autoFocus value={name} maxLength={80} placeholder="Ideas, Work, Recipes…" onChange={(event) => setName(event.target.value)} />
      </div>
      {error && <Alert tone="danger" title={error} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={busy}>{folder ? 'Rename' : 'Create'}</Button>
      </div>
    </form>
  </Modal>;
}

/** Deletes a folder, keeping its notes (moved out of any folder) unless the user opts out. */
export function DeleteFolderDialog({ folder, count, onDelete, onClose }: {
  folder: NoteFolder; count: number; onDelete: (keepNotes: boolean) => Promise<void>; onClose: () => void;
}) {
  const [keepNotes, setKeepNotes] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const plural = count > 1 ? 's' : '';
  return <ConfirmDialog open tone="danger" loading={busy} title={`Delete "${folder.name}"?`}
    description={count === 0 ? 'This folder is empty.' : keepNotes
      ? `Its ${count} note${plural} will stay in All documents, outside any folder.`
      : `Its ${count} note${plural} will be deleted. This cannot be undone.`}
    confirmLabel={count > 0 && !keepNotes ? `Delete folder and ${count} note${plural}` : 'Delete folder'}
    onCancel={onClose}
    onConfirm={() => {
      setBusy(true); setError('');
      onDelete(keepNotes).then(onClose, (reason: unknown) => { setError(message(reason)); setBusy(false); });
    }}>
    {count > 0 && <Checkbox label="Keep its notes" checked={keepNotes} disabled={busy} onChange={(event) => setKeepNotes(event.target.checked)}
      description="Uncheck to delete the notes together with the folder." />}
    {error && <Alert tone="danger" title={error} className="mt-3" />}
  </ConfirmDialog>;
}
