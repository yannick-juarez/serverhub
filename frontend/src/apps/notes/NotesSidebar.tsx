import { HiOutlinePencil, HiOutlinePlus } from 'react-icons/hi2';
import { LuFiles, LuFolder, LuPin, LuTrash2, LuUsers } from 'react-icons/lu';
import type { NoteFolder } from '../../api/notes';
import { ContextMenuArea } from '../../ui/ContextMenu';
import ScrollArea from '../../ui/ScrollArea';
import { sameScope, type NoteScope } from './model';

/** Left column of Notepad, laid out like the address books of Contacts. */
export default function NotesSidebar({ folders, counts, scope, disabled, onScope, onAddFolder, onRenameFolder, onDeleteFolder }: {
  folders: NoteFolder[];
  counts: { all: number; pinned: number; shared: number; byFolder: Map<string, number> };
  scope: NoteScope;
  disabled: boolean;
  onScope: (scope: NoteScope) => void;
  onAddFolder: () => void;
  onRenameFolder: (folder: NoteFolder) => void;
  onDeleteFolder: (folder: NoteFolder) => void;
}) {
  const row = (active: boolean) => `group flex items-center gap-1 rounded-md transition ${active ? 'bg-white/10' : 'hover:bg-white/5'}`;
  const action = 'rounded p-1 text-white/30 opacity-0 hover:text-white focus:opacity-100 group-hover:opacity-100 disabled:opacity-0';
  const entry = (target: NoteScope, icon: React.ReactNode, label: string, count: number) => {
    const active = sameScope(scope, target);
    return <button type="button" aria-current={active ? 'true' : undefined} onClick={() => onScope(target)}
      className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1.5 text-left">
      <span aria-hidden="true" className={`shrink-0 ${active ? 'text-yellow-300' : 'text-white/40'}`}>{icon}</span>
      <span className={`min-w-0 flex-1 truncate text-sm ${active ? 'text-white' : 'text-white/80'}`}>{label}</span>
      <span className="shrink-0 text-[11px] tabular-nums text-white/40">{count}</span>
    </button>;
  };
  return <aside aria-label="Folders" className="flex min-h-0 w-full shrink-0 flex-col gap-2 border-b border-white/10 pb-3 lg:w-52 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-2">
    <h2 className="px-1 pt-1 text-xs font-semibold uppercase tracking-widest text-white/40">Library</h2>
    <div className="flex flex-col gap-0.5 pr-1">
      <div className={row(sameScope(scope, { kind: 'all' }))}>{entry({ kind: 'all' }, <LuFiles className="h-4 w-4" />, 'All documents', counts.all)}</div>
      {counts.pinned > 0 && <div className={row(sameScope(scope, { kind: 'pinned' }))}>
        {entry({ kind: 'pinned' }, <LuPin className="h-4 w-4" />, 'Pinned', counts.pinned)}
      </div>}
      {counts.shared > 0 && <div className={row(sameScope(scope, { kind: 'shared' }))}>
        {entry({ kind: 'shared' }, <LuUsers className="h-4 w-4" />, 'Shared with me', counts.shared)}
      </div>}
    </div>
    <div className="flex items-center justify-between px-1 pt-2">
      <h2 className="text-xs font-semibold uppercase tracking-widest text-white/40">Folders</h2>
      <button type="button" disabled={disabled} aria-label="New folder" title="New folder (Ctrl+Shift+N)" onClick={onAddFolder}
        className="rounded p-1 text-white/40 hover:bg-white/5 hover:text-white disabled:opacity-40">
        <HiOutlinePlus className="h-4 w-4" />
      </button>
    </div>
    <ScrollArea label="Folders" className="lg:flex-1" contentClassName="flex flex-col gap-0.5 pr-1">
      {folders.length === 0 && <p className="px-1.5 py-1 text-xs text-white/30">No folder yet. Use + to group your documents.</p>}
      {folders.map((folder) => {
        const target: NoteScope = { kind: 'folder', id: folder.id };
        return <ContextMenuArea key={folder.id} label={`Folder ${folder.name}`} className={row(sameScope(scope, target))} items={[
          { label: 'Rename…', icon: <HiOutlinePencil className="h-4 w-4" />, disabled, onSelect: () => onRenameFolder(folder) },
          { type: 'separator' },
          { label: 'Delete folder…', icon: <LuTrash2 className="h-4 w-4" />, tone: 'danger', disabled, onSelect: () => onDeleteFolder(folder) },
        ]}>
          {entry(target, <LuFolder className="h-4 w-4" />, folder.name, counts.byFolder.get(folder.id) ?? 0)}
          <button type="button" disabled={disabled} aria-label={`Rename folder ${folder.name}`} title="Rename" onClick={() => onRenameFolder(folder)} className={action}>
            <HiOutlinePencil className="h-3.5 w-3.5" />
          </button>
        </ContextMenuArea>;
      })}
    </ScrollArea>
  </aside>;
}
