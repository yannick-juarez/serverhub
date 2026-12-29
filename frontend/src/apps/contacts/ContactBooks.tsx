import { useId, useState } from 'react';
import type { ContactBook, ContactBookInput } from '../../api/contacts';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import Input from '../../components/Input';
import Modal from '../../ui/Modal';

const BOOK_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#84cc16', '#f97316', '#64748b'];

/** Creates or edits an address book; deleting one moves its contacts to another book or deletes them. */
export function ContactBookForm({ book, books, onSave, onDelete, onClose }: {
  book?: ContactBook; books: ContactBook[];
  onSave: (input: ContactBookInput) => Promise<void>;
  onDelete: (moveTo?: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(book?.name ?? '');
  const [color, setColor] = useState(book?.color ?? BOOK_COLORS[(books.length) % BOOK_COLORS.length]);
  const [description, setDescription] = useState(book?.description ?? '');
  const others = books.filter((item) => item.id !== book?.id);
  const [moveTo, setMoveTo] = useState(others.find((item) => item.isDefault)?.id ?? others[0]?.id ?? '');
  const [deleteMode, setDeleteMode] = useState<'move' | 'delete'>('move');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameId = useId();
  const descriptionId = useId();
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); onClose(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'The operation could not be completed.'); }
    finally { setBusy(false); }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError('A name is required.'); return; }
    void run(() => onSave({ name: name.trim(), color, description: description.trim() }));
  };
  const count = book?.count ?? 0;
  return <Modal open size="sm" title={book ? 'Edit address book' : 'New address book'} busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <label htmlFor={nameId} className="block text-xs text-gray-300">Name</label>
        <Input id={nameId} autoFocus value={name} maxLength={80} placeholder="Personal, Work, CRM, App users…" onChange={(event) => setName(event.target.value)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-xs text-gray-300">Color</legend>
        <div className="flex flex-wrap items-center gap-2">
          {BOOK_COLORS.map((swatch) => <button key={swatch} type="button" aria-label={`Color ${swatch}`} aria-pressed={color === swatch} onClick={() => setColor(swatch)}
            className={`h-6 w-6 rounded-md border-2 ${color === swatch ? 'border-white' : 'border-transparent'}`} style={{ backgroundColor: swatch }} />)}
          <input type="color" aria-label="Custom color" value={color} onChange={(event) => setColor(event.target.value)}
            className="h-6 w-8 cursor-pointer rounded border border-white/20 bg-transparent" />
        </div>
      </fieldset>
      <div className="space-y-2">
        <label htmlFor={descriptionId} className="block text-xs text-gray-300">Description</label>
        <textarea id={descriptionId} value={description} maxLength={500} rows={2} onChange={(event) => setDescription(event.target.value)}
          className="w-full rounded-lg border border-white/10 bg-zinc-900 p-2 text-sm text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none"
          placeholder="Optional" />
      </div>
      {error && <Alert tone="danger" title={error} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={busy}>{book ? 'Save' : 'Create'}</Button>
      </div>
    </form>
    {book && !book.isDefault && <section className="space-y-3 border-t border-white/10 pt-4">
      <h3 className="text-sm font-medium text-rose-200">Delete this address book</h3>
      {count > 0 && <div className="space-y-2 text-sm text-gray-300">
        <label className="flex items-center gap-2">
          <input type="radio" name="book-delete" checked={deleteMode === 'move'} onChange={() => { setDeleteMode('move'); setConfirming(false); }} className="accent-white" />
          <span>Move its {count} contact{count > 1 ? 's' : ''} to</span>
          <select value={moveTo} disabled={deleteMode !== 'move'} onChange={(event) => setMoveTo(event.target.value)}
            className="min-w-0 flex-1 rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-sm">
            {others.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="book-delete" checked={deleteMode === 'delete'} onChange={() => { setDeleteMode('delete'); setConfirming(false); }} className="accent-white" />
          <span>Delete its {count} contact{count > 1 ? 's' : ''} and their relationships</span>
        </label>
      </div>}
      <Button variant="destructive" size="sm" disabled={busy} onClick={() => {
        const removing = count > 0 && deleteMode === 'delete';
        if (removing && !confirming) { setConfirming(true); return; }
        void run(() => onDelete(count > 0 && deleteMode === 'move' ? moveTo : undefined));
      }}>
        {confirming ? `Confirm: delete the book and ${count} contact${count > 1 ? 's' : ''}` : 'Delete address book'}
      </Button>
      <p className="text-xs text-gray-500">Graphs syncing into this book will ask for another one.</p>
    </section>}
    {book?.isDefault && <p className="text-xs text-gray-500">This is the default address book: new contacts, imports and graph syncs go here unless another book is chosen. It cannot be deleted.</p>}
  </Modal>;
}
