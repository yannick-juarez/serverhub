import { useMemo, type KeyboardEvent } from 'react';
import { LuFileText, LuPin, LuStickyNote, LuUsers, LuWorkflow } from 'react-icons/lu';
import type { Note, NoteFolder } from '../../api/notes';
import { ContextMenuArea, type ContextMenuItems } from '../../ui/ContextMenu';
import ScrollArea from '../../ui/ScrollArea';
import { describeAnyNote, formatListDate, groupNotes } from './model';

/** Middle column: the notes of the current scope, grouped by date like Apple Notes. */
export default function NoteList({ notes, folders, selectedId, showFolder, bodyOf, menuFor, onSelect }: {
  notes: Note[];
  folders: NoteFolder[];
  selectedId: string | null;
  /** Shows each note's folder, when the list mixes several folders. */
  showFolder: boolean;
  /** The text to describe a note with: its unsaved draft when it has one. */
  bodyOf: (note: Note) => string;
  menuFor: (note: Note) => ContextMenuItems;
  onSelect: (id: string) => void;
}) {
  const groups = useMemo(() => groupNotes(notes), [notes]);
  const order = useMemo(() => groups.flatMap((group) => group.notes.map((note) => note.id)), [groups]);
  const folderNames = useMemo(() => new Map(folders.map((folder) => [folder.id, folder.name])), [folders]);

  // Arrow keys move through the notes, like in a list box.
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!(event.target instanceof HTMLElement) || !event.target.closest('[data-note-id]')) return;
    event.preventDefault();
    const container = event.currentTarget;
    const index = order.indexOf(selectedId ?? '');
    const next = order[Math.min(order.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    onSelect(next);
    requestAnimationFrame(() => container.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(next)}"]`)?.focus());
  };

  return <ScrollArea label="Notes" className="flex-1" contentClassName="pr-3">
    <div onKeyDown={handleKeyDown} className="space-y-4 pb-4">
      {groups.map((group) => <section key={group.label} aria-label={group.label}>
        <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-widest text-white/40">{group.label}</h3>
        <ul className="space-y-0.5">
          {group.notes.map((note) => {
            const { title, preview } = describeAnyNote(note.kind, bodyOf(note));
            const selected = note.id === selectedId;
            const folder = showFolder && note.folderId ? folderNames.get(note.folderId) : undefined;
            return <li key={note.id}>
              <ContextMenuArea items={menuFor(note)} label={`Note ${title}`}>
                <button type="button" data-note-id={note.id} aria-current={selected ? 'true' : undefined} onClick={() => onSelect(note.id)}
                  className={`block w-full rounded-lg border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${selected
                    ? 'border-yellow-400/30 bg-yellow-400/10' : 'border-transparent hover:bg-white/5'}`}>
                  <span className="flex items-center gap-1.5">
                    {note.pinned && <LuPin aria-label="Pinned" className="h-3 w-3 shrink-0 text-yellow-300" />}
                    {note.kind === 'document' ? <LuFileText aria-label="Document" className="h-3.5 w-3.5 shrink-0 text-gray-300" />
                      : note.kind === 'diagram' ? <LuWorkflow aria-label="Diagram" className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                        : <LuStickyNote aria-label="Markdown note" className="h-3.5 w-3.5 shrink-0 text-yellow-300/70" />}
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{title}</span>
                    {note.shared && <LuUsers aria-label="Shared" className="h-3 w-3 shrink-0 text-gray-400" />}
                  </span>
                  <span className="mt-0.5 flex min-w-0 gap-2 text-xs">
                    <span className="shrink-0 text-white/60">{formatListDate(note.updatedAt)}</span>
                    <span className="min-w-0 truncate text-white/40">{preview || 'No additional text'}</span>
                  </span>
                  {note.ownerName && <span className="mt-0.5 block truncate text-[11px] text-gray-400">{note.from ? `From ${note.from.name} · by ` : 'By '}{note.ownerName}{note.access === 'viewer' ? ' · view only' : ''}</span>}
                  {folder && <span className="mt-0.5 block truncate text-[11px] text-white/30">{folder}</span>}
                </button>
              </ContextMenuArea>
            </li>;
          })}
        </ul>
      </section>)}
    </div>
  </ScrollArea>;
}
