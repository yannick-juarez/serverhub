import { useCallback, useEffect, useMemo, useState } from 'react';
import { LuFileText, LuStickyNote, LuWorkflow } from 'react-icons/lu';
import { avatarSrc } from '../../api/account';
import type { NoteKind } from '../../api/notes';
import { listPublications, removePublication, takePublication, type Publication } from '../../api/publications';
import { usesText } from '../../core/publishing/model';
import { matches } from '../../core/sharing/model';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import ConfirmDialog from '../../ui/ConfirmDialog';
import EmptyState from '../../ui/EmptyState';
import Modal from '../../ui/Modal';
import Publisher from '../../ui/Publisher';
import ScrollArea from '../../ui/ScrollArea';
import SearchBar from '../../ui/SearchBar';
import Skeleton from '../../ui/Skeleton';
import { useToaster } from '../../ui/toaster-context';

const KINDS: Record<NoteKind, { label: string; icon: React.ReactNode }> = {
  document: { label: 'Document', icon: <LuFileText /> }, diagram: { label: 'Diagram', icon: <LuWorkflow /> }, text: { label: 'Markdown note', icon: <LuStickyNote /> },
};
const messageOf = (error: unknown): string => error instanceof Error ? error.message : 'Try again in a moment.';

/** Documents users of the platform published, to start one's own from. Mounted only while open. */
export default function PublishedNotesDialog({ onUse, onClose }: {
  /** Makes the copy; false when it could not be made. */
  onUse: (kind: NoteKind, body: string) => Promise<boolean>; onClose: () => void;
}) {
  const toaster = useToaster();
  const [items, setItems] = useState<Publication[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Publication | null>(null);
  const load = useCallback(() => {
    setError('');
    listPublications('note').then(setItems).catch((reason: unknown) => setError(messageOf(reason)));
  }, []);
  useEffect(load, [load]);
  const kindOf = (item: Publication) => KINDS[item.outline.noteKind ?? 'document'];
  const shown = useMemo(() => (items ?? []).filter((item) => matches(query, item.title, item.description, item.publisher.displayName, kindOf(item).label)), [items, query]);

  const use = async (item: Publication) => {
    setBusy(item.id);
    try {
      const { body, outline } = await takePublication(item.id);
      if (await onUse(outline.noteKind ?? 'document', body)) { onClose(); return; }
    } catch (reason) { toaster.error('The document could not be copied.', { description: messageOf(reason) }); }
    setBusy(null);
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(removing.id);
    try { await removePublication(removing.id); load(); } catch (reason) { toaster.error('Unable to remove it', { description: messageOf(reason) }); }
    setBusy(null); setRemoving(null);
  };

  if (removing) return <ConfirmDialog open tone="danger" title="Remove this publication?" confirmLabel="Remove" loading={busy !== null}
    description={`“${removing.title}” leaves the published documents of the whole platform. The copies already made stay.`} onCancel={() => setRemoving(null)} onConfirm={() => void remove()} />;
  return <Modal open size="md" title="Published documents" busy={busy !== null} onClose={onClose}>
    <SearchBar label="Search published documents" placeholder="Search a title, a word, a person…" value={query} onChange={(event) => setQuery(event.target.value)} />
    {error ? <Alert tone="danger" title={error} action={<Button size="sm" variant="secondary" onClick={load}>Retry</Button>} />
      : !items ? <div aria-busy="true" className="grid gap-3 sm:grid-cols-2"><Skeleton className="h-36 w-full" /><Skeleton className="h-36 w-full" /></div>
      : !shown.length ? <EmptyState icon={<LuFileText />} title={items.length ? 'No results' : 'Nothing published yet'}
        description={items.length ? 'Try other words.' : 'Open one of your documents, then Share → Publish, to offer it to every user of the platform.'} />
      : <ScrollArea label="Published documents" className="max-h-[60vh]" contentClassName="grid gap-3 pr-3 sm:grid-cols-2">
        {shown.map((item) => <article key={item.id} className="flex min-w-0 flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center gap-3">
            <span title={kindOf(item).label} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-yellow-500/30 bg-yellow-500/15 text-yellow-200 [&>svg]:h-4 [&>svg]:w-4">{kindOf(item).icon}</span>
            <h3 className="min-w-0 break-words text-sm font-semibold">{item.title}</h3>
          </div>
          <p className="whitespace-pre-line break-words text-xs text-gray-400">{item.description}</p>
          <div className="mt-auto flex items-center justify-between gap-3 border-t border-white/10 pt-3">
            <Publisher name={item.mine ? `${item.publisher.displayName} (you)` : item.publisher.displayName} photo={avatarSrc(item.publisher.avatarUrl)} />
            <span className="shrink-0 text-[11px] tabular-nums text-gray-500">{usesText(item.uses)}</span>
          </div>
          <div className="flex justify-end gap-2">
            {item.removable && <Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => setRemoving(item)}>Remove…</Button>}
            <Button size="sm" variant="secondary" loading={busy === item.id} disabled={busy !== null} onClick={() => void use(item)}>Make a copy</Button>
          </div>
        </article>)}
      </ScrollArea>}
    <div className="flex justify-end"><Button variant="secondary" onClick={onClose} disabled={busy !== null}>Close</Button></div>
  </Modal>;
}
