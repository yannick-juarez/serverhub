import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { HiOutlineXMark } from 'react-icons/hi2';
import Input from '../../components/Input';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import Modal from '../../ui/Modal';
import ScrollArea from '../../ui/ScrollArea';
import type { ContextInput, EntryInput, InventoryContext, InventoryEntry } from '../../api/inventary';
import { kindLabels, selectClass, usageLabels } from './labels';
import { containerTypes } from './containerTypes';
import EntryIcon from './EntryIcon';
import { itemTypes } from './itemTypes';

export function EditorModal({ title, children, onClose, busy, error }: {
  title: string; children: ReactNode; onClose: () => void; busy: boolean; error: string;
}) {
  return (
    <Modal open title={title} busy={busy} size="sm" onClose={onClose}>
      {error && <Alert tone="danger" title={error} />}
      {children}
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-2 text-xs text-slate-300">{label}{children}</label>;
}

export function ContextEditor({ context, busy, error, onClose, onSave }: {
  context?: InventoryContext; busy: boolean; error: string; onClose: () => void;
  onSave: (input: ContextInput) => void;
}) {
  const [form, setForm] = useState<ContextInput>(context ?? { name: '', usage: 'personal', visibility: 'private' });
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave({ name: form.name.trim(), usage: form.usage, visibility: form.visibility });
  }
  return (
    <EditorModal title={context ? 'Context settings' : 'New context'} onClose={onClose} busy={busy} error={error}>
      <form onSubmit={submit} className="space-y-5">
        <fieldset disabled={busy} className="space-y-5">
          <Field label="Context name">
            <Input autoFocus required maxLength={200} value={form.name} placeholder="Context name"
              onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>
          <Field label="Usage">
            <select className={selectClass} value={form.usage} onChange={(event) => {
              const usage = event.target.value;
              if (usage === 'personal' || usage === 'business' || usage === 'archives' || usage === 'library') setForm({ ...form, usage });
            }}>
              {Object.entries(usageLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
          <Field label="Access">
            <select className={selectClass} value={form.visibility} onChange={(event) => {
              const visibility = event.target.value;
              if (visibility === 'private' || visibility === 'shared') setForm({ ...form, visibility });
            }}>
              <option value="private">Private — only me</option>
              <option value="shared">Shared — platform users</option>
            </select>
          </Field>
          <p className="text-xs leading-relaxed text-slate-400">
            {form.visibility === 'shared'
              ? 'All signed-in users can view, create, edit and delete content. Only you can change the context settings, sharing or delete the context.'
              : 'This context and all its entries are visible only to you.'}
          </p>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!form.name.trim()}>Save</Button>
        </div>
      </form>
    </EditorModal>
  );
}

export function EntryEditor({ entry, parentId, initialKind, entries, path, busy, error, onClose, onSave }: {
  entry?: InventoryEntry; parentId: string | null; initialKind: EntryInput['kind'];
  entries: InventoryEntry[]; path: (id: string | null) => string;
  busy: boolean; error: string; onClose: () => void; onSave: (input: EntryInput) => void;
}) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, onClose]);
  const [form, setForm] = useState<EntryInput>(entry ?? {
    parentId, kind: initialKind, name: '', label: '', description: '', quantity: initialKind === 'container' ? 0 : 1,
    minQuantity: 0, unit: 'unit', sku: '', barcode: '', containerType: initialKind === 'container' ? 'folder' : null,
    itemType: initialKind === 'container' ? null : initialKind === 'document' ? 'document' : 'object',
  });
  const excluded = new Set<string>();
  if (entry) {
    excluded.add(entry.id);
    let size = 0;
    while (size !== excluded.size) {
      size = excluded.size;
      entries.forEach((item) => { if (item.parentId && excluded.has(item.parentId)) excluded.add(item.id); });
    }
  }
  const parents = entries.filter((item) => item.kind === 'container' && !excluded.has(item.id));
  const selectedParent = parents.find((item) => item.id === form.parentId);
  const hasChildren = entry && entries.some((item) => item.parentId === entry.id);
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave({
      parentId: form.parentId, kind: form.kind, name: form.name.trim(), label: form.label.trim(),
      containerType: form.kind === 'container' ? form.containerType ?? 'folder' : null,
      itemType: form.kind === 'container' ? null : form.kind === 'document' ? 'document' : form.itemType ?? 'object',
      description: form.description.trim(), quantity: form.kind === 'container' ? 0 : form.quantity,
      minQuantity: form.kind === 'container' ? 0 : form.minQuantity, unit: form.unit.trim(),
      sku: form.kind === 'container' ? '' : form.sku.trim(), barcode: form.kind === 'container' ? '' : form.barcode.trim(),
    });
  }
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <h2 className="text-base font-semibold">{entry ? 'Edit / move entry' : 'New entry'}</h2>
        <Button size="sm" variant="secondary" disabled={busy} aria-label="Close entry editor" onClick={onClose}><HiOutlineXMark className="h-4 w-4" /></Button>
      </div>
      <ScrollArea label="Entry editor" className="max-h-[70vh] lg:max-h-none lg:flex-1" contentClassName="p-4">
      <form onSubmit={submit} className="space-y-5">
        {error && <Alert tone="danger" title={error} />}
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-2">
            <Field label="Type">
              <select className={selectClass} value={form.kind} disabled={Boolean(hasChildren)} onChange={(event) => {
                const kind = event.target.value;
                if (kind === 'container' || kind === 'item' || kind === 'document') {
                  setForm({
                    ...form, kind, containerType: kind === 'container' ? form.containerType ?? 'folder' : null,
                    itemType: kind === 'container' ? null : kind === 'document' ? 'document'
                      : form.itemType && form.itemType !== 'document' ? form.itemType : 'object',
                  });
                }
              }}>
                {Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            <Field label="Category (free text)">
              <Input maxLength={100} value={form.label} placeholder="Container, object, document"
                onChange={(event) => setForm({ ...form, label: event.target.value })} />
            </Field>
          </div>
          {form.kind === 'container' && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-xs text-slate-300">Container type</legend>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(containerTypes).map(([value, definition]) => (
                  <label key={value} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-xs ${form.containerType === value ? 'border-white/30 bg-white/10 text-white' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
                    <input type="radio" name="containerType" value={value} checked={form.containerType === value}
                      className="accent-white" onChange={() => {
                        if (value === 'folder' || value === 'box' || value === 'home' || value === 'building' || value === 'room' || value === 'shelf') {
                          setForm({ ...form, containerType: value });
                        }
                      }} />
                    <definition.icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                    {definition.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {form.kind !== 'container' && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-xs text-slate-300">Item type</legend>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(itemTypes).map(([value, definition]) => (
                  <label key={value} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-xs ${form.itemType === value ? 'border-white/30 bg-white/10 text-white' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
                    <input type="radio" name="itemType" value={value} checked={form.itemType === value}
                      className="accent-white" onChange={() => {
                        if (value === 'object' || value === 'product' || value === 'document' || value === 'clothing' || value === 'book' || value === 'equipment') {
                          setForm({ ...form, itemType: value, kind: value === 'document' ? 'document' : 'item' });
                        }
                      }} />
                    <definition.icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                    {definition.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <Field label="Name">
            <Input autoFocus required maxLength={200} value={form.name} placeholder={form.kind === 'container' ? 'Container name' : form.kind === 'document' ? 'Document name' : 'Object name'}
              onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>
          <Field label="Store in">
            <select className={selectClass} value={form.parentId ?? ''} onChange={(event) => setForm({ ...form, parentId: event.target.value || null })}>
              <option value="">Context root</option>
              {parents.map((item) => <option key={item.id} value={item.id}>{containerTypes[item.containerType ?? 'folder'].label} · {path(item.id)}</option>)}
            </select>
            {selectedParent && <span className="flex items-center gap-2 text-slate-400">
              <EntryIcon entry={selectedParent} className="h-4 w-4" />
              {selectedParent.name}
            </span>}
          </Field>
          <Field label="Description / notes">
            <textarea className={`${selectClass} min-h-20`} maxLength={5000} value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
          {form.kind !== 'container' && (
            <div className="space-y-4 rounded-lg border border-white/10 bg-white/[0.03] p-4">
              <p className="text-xs font-semibold text-slate-200">Identification and stock</p>
              <div className="grid grid-cols-2 gap-4">
                <Field label="SKU (optional, unique per context)">
                  <Input maxLength={100} value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} />
                </Field>
                <Field label="Barcode (optional)">
                  <Input maxLength={200} value={form.barcode} placeholder="Type or use a USB scanner"
                    onChange={(event) => setForm({ ...form, barcode: event.target.value })} />
                </Field>
                <Field label="Quantity">
                  <Input required type="number" min={0} max={1e12} step="any" value={form.quantity}
                    onChange={(event) => setForm({ ...form, quantity: event.target.valueAsNumber })} />
                </Field>
                <Field label="Unit">
                  <Input required maxLength={40} value={form.unit} placeholder="Unit of measure"
                    onChange={(event) => setForm({ ...form, unit: event.target.value })} />
                </Field>
                <Field label="Low-stock threshold">
                  <Input required type="number" min={0} max={1e12} step="any" value={form.minQuantity}
                    onChange={(event) => setForm({ ...form, minQuantity: event.target.valueAsNumber })} />
                </Field>
              </div>
              <p className="text-xs text-slate-400">An alert appears when the quantity is at or below this threshold.</p>
            </div>
          )}
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!form.name.trim()}>Save</Button>
        </div>
      </form>
      </ScrollArea>
    </>
  );
}
