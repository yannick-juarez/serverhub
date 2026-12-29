import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HiOutlinePlus } from 'react-icons/hi2';
import { useSearchParams } from 'react-router-dom';
import { LuCopy, LuWorkflow, LuFileText, LuFileUp, LuFolder, LuFolderMinus, LuGlobe, LuPanelLeftClose, LuPanelLeftOpen, LuPin, LuPinOff, LuStickyNote, LuTrash2, LuUsers } from 'react-icons/lu';
import { ApiError } from '../../api/http';
import {
  createNote, createNoteFolder, deleteNote, deleteNoteFolder, fetchNote, listNotes, renameNoteFolder, updateNote,
  type Note, type NoteChanges, type NoteFolder, type NoteKind,
} from '../../api/notes';
import { useAppHeader, type AppHeaderConfig } from '../../components/Header/appHeader';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import Alert from '../../ui/Alert';
import AppToolbar from '../../ui/AppToolbar';
import Button from '../../ui/Button';
import ConfirmDialog from '../../ui/ConfirmDialog';
import type { ContextMenuItems } from '../../ui/ContextMenu';
import { useEnvironments } from '../../core/environments/context';
import { shareMenuItems } from '../../core/sharing/fileMenu';
import type { SharePickerProps } from '../../core/sharing/SharePicker';
import type { FilePickerItem, FilePickerProps } from '../../ui/FilePicker';
import { pushRecentFile } from '../../ui/filePickerRecent';
import EmptyState from '../../ui/EmptyState';
import ScrollArea from '../../ui/ScrollArea';
import SearchBar from '../../ui/SearchBar';
import SegmentedControl from '../../ui/SegmentedControl';
import Skeleton from '../../ui/Skeleton';
import { useToaster } from '../../ui/toaster-context';
import { DeleteFolderDialog, FolderForm } from './FolderDialogs';
import DiagramEditor from './diagram/DiagramEditor';
import type { DocumentCommand, DocumentEditorHandle } from './document/DocumentEditor';
import { documentFromMarkdown, serializeDocument } from './document/model';
import NoteEditor, { type EditorMode, type NoteEditorHandle } from './NoteEditor';
import NoteList from './NoteList';
import NotesSidebar from './NotesSidebar';
import PublishedNotesDialog from './PublishedNotesDialog';
import { describeAnyNote, formatListDate, isEmptyNote, matchesNoteSearch, sameScope, type NoteScope } from './model';

/** The word processor is large: loaded with the first document, not with the list. */
const DocumentEditor = lazy(() => import('./document/DocumentEditor'));

const SIDEBAR_KEY = 'notes_sidebar';
const FOCUS_KEY = 'notes_document_focus';
const IMPORT_TYPES = '.docx,.md,.markdown,.txt,.html,.htm';
const MODE_KEY = 'notes_editor_mode';
const SAVE_DELAY = 600;
/** Documents with pictures weigh megabytes: they are sent less often. */
const HEAVY_BODY = 400_000;
const HEAVY_SAVE_DELAY = 2500;
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : 'The operation could not be completed.';
const readMode = (): EditorMode => {
  const value = localStorage.getItem(MODE_KEY);
  return value === 'edit' || value === 'preview' || value === 'split' ? value : 'split';
};
type SaveStatus = AppHeaderConfig['fileStatus'];
const RECENT_KEY = 'notes_recent';
const KIND_LOOKS: Record<NoteKind, { icon: React.ReactNode; color: string }> = {
  document: { icon: <LuFileText />, color: '#d1d5db' }, diagram: { icon: <LuWorkflow />, color: '#7dd3fc' }, text: { icon: <LuStickyNote />, color: '#fde047' },
};

export default function NotesPage() {
  const toaster = useToaster();
  const { appAccess, active: environment } = useEnvironments();
  const readOnly = appAccess('notes') === 'read';
  const [notes, setNotesState] = useState<Note[]>([]);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [scope, setScope] = useState<NoteScope>({ kind: 'all' });
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setModeState] = useState<EditorMode>(readMode);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'closed');
  const [folderForm, setFolderForm] = useState<{ folder?: NoteFolder } | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<NoteFolder | null>(null);
  const [noteToDelete, setNoteToDelete] = useState<Note | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [browsingPublished, setBrowsingPublished] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>();
  const editorRef = useRef<NoteEditorHandle>(null);
  const documentRef = useRef<DocumentEditorHandle>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [focused, setFocused] = useState(() => localStorage.getItem(FOCUS_KEY) === 'on');

  // ── Notes and unsaved drafts ─────────────────────────────────────────────
  // Refs mirror the state so the save queue, which outlives renders, always reads the latest values.
  const notesRef = useRef<Note[]>([]);
  const setNotes = useCallback((update: (previous: Note[]) => Note[]) => {
    notesRef.current = update(notesRef.current);
    setNotesState(notesRef.current);
  }, []);
  const [drafts, setDraftsState] = useState<Record<string, string>>({});
  const draftsRef = useRef<Record<string, string>>({});
  const setDrafts = useCallback((update: (previous: Record<string, string>) => Record<string, string>) => {
    draftsRef.current = update(draftsRef.current);
    setDraftsState(draftsRef.current);
  }, []);
  const dropDraft = useCallback((id: string) => setDrafts((previous) => {
    if (!(id in previous)) return previous;
    const next = { ...previous };
    delete next[id];
    return next;
  }), [setDrafts]);
  const [conflictId, setConflictId] = useState<string | null>(null);
  const conflictRef = useRef<string | null>(null);
  conflictRef.current = conflictId;
  /** Notes created in this visit: left empty, they are discarded when the user moves on. */
  const createdRef = useRef(new Set<string>());

  /** Keeps the newest copy of a note: a late reply about pinning never brings back older text. */
  const commitNote = useCallback((saved: Note) => setNotes((previous) => {
    const exists = previous.some((note) => note.id === saved.id);
    if (!exists) return [saved, ...previous];
    return previous.map((note) => note.id !== saved.id ? note
      : saved.updatedAt >= note.updatedAt ? saved : { ...note, pinned: saved.pinned, folderId: saved.folderId, access: saved.access, shared: saved.shared, ownerName: saved.ownerName, from: saved.from });
  }), [setNotes]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    listNotes().then(({ notes: items, folders: folderList }) => {
      if (!active) return;
      notesRef.current = items; setNotesState(items); setFolders(folderList);
    }).catch((reason: unknown) => { if (active) setError(errorMessage(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  /** Reads the list again: what others shared meanwhile, or took back. A note being written keeps the version its draft started from. */
  const refreshNotes = useCallback(async () => {
    try {
      const { notes: items, folders: folderList } = await listNotes();
      setNotes((previous) => {
        const listed = new Set(items.map((item) => item.id));
        return [
          ...items.map((item) => {
            const known = previous.find((note) => note.id === item.id);
            return known && (item.id in draftsRef.current || known.updatedAt > item.updatedAt) ? { ...known, access: item.access, shared: item.shared, ownerName: item.ownerName, from: item.from } : item;
          }),
          // Created while the list was being read.
          ...previous.filter((note) => !listed.has(note.id) && createdRef.current.has(note.id)),
        ];
      });
      setFolders(folderList);
    } catch { /* the list stays as it was */ }
  }, [setNotes]);

  // ── Autosave ─────────────────────────────────────────────────────────────
  const timerRef = useRef<number | undefined>(undefined);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  /** Saves every draft that differs from its note, one request at a time, until none is left. */
  const saveDrafts = useCallback((): Promise<void> => {
    window.clearTimeout(timerRef.current);
    const run = async () => {
      for (;;) {
        const entry = Object.entries(draftsRef.current).find(([id, body]) => {
          const note = notesRef.current.find((item) => item.id === id);
          return note && note.body !== body && conflictRef.current !== id;
        });
        if (!entry) break;
        const [id, body] = entry;
        const note = notesRef.current.find((item) => item.id === id)!;
        setSaveStatus({ tone: 'pending', text: 'Saving…' });
        try {
          const saved = await updateNote(id, { body }, note.updatedAt);
          commitNote(saved);
          setSaveStatus({ tone: 'success', text: 'Saved' });
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 409) {
            conflictRef.current = id; setConflictId(id);
            setSaveStatus({ tone: 'error', text: 'Not saved: changed elsewhere' });
            continue;
          }
          if (reason instanceof ApiError && reason.status === 404) {
            dropDraft(id);
            setNotes((previous) => previous.filter((item) => item.id !== id));
            toaster.warning('This document was deleted, or is no longer shared with you.');
            continue;
          }
          setSaveStatus({ tone: 'error', text: 'Not saved' });
          toaster.error('Your changes could not be saved.', { description: errorMessage(reason) });
          break;
        }
      }
      // Drafts now equal to their note are saved: forget them.
      setDrafts((previous) => {
        const stale = Object.keys(previous).filter((id) => notesRef.current.find((note) => note.id === id)?.body === previous[id]);
        if (!stale.length) return previous;
        const next = { ...previous };
        for (const id of stale) delete next[id];
        return next;
      });
    };
    queueRef.current = queueRef.current.then(run, run);
    return queueRef.current;
  }, [commitNote, dropDraft, setDrafts, setNotes, toaster]);

  const changeBody = useCallback((id: string, body: string) => {
    if (readOnly || notesRef.current.find((note) => note.id === id)?.access === 'viewer') return;
    setDrafts((previous) => ({ ...previous, [id]: body }));
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void saveDrafts(), body.length > HEAVY_BODY ? HEAVY_SAVE_DELAY : SAVE_DELAY);
  }, [readOnly, saveDrafts, setDrafts]);

  // Save right away when the tab is hidden, warn before leaving with unsaved text, and save on the way out.
  useEffect(() => {
    const hasUnsaved = () => Object.entries(draftsRef.current).some(([id, body]) => notesRef.current.find((note) => note.id === id)?.body !== body);
    const onHide = () => { if (document.visibilityState === 'hidden') void saveDrafts(); };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsaved()) return;
      void saveDrafts();
      event.preventDefault();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      void saveDrafts();
    };
  }, [saveDrafts]);

  const bodyOf = useCallback((note: Note) => drafts[note.id] ?? note.body, [drafts]);

  // ── Selection ────────────────────────────────────────────────────────────
  const discardIfEmpty = useCallback((id: string | null) => {
    if (!id || !createdRef.current.has(id)) return;
    const note = notesRef.current.find((item) => item.id === id);
    if (!note || !isEmptyNote(note.kind, draftsRef.current[id] ?? note.body)) return;
    createdRef.current.delete(id);
    dropDraft(id);
    setNotes((previous) => previous.filter((item) => item.id !== id));
    void deleteNote(id).catch(() => undefined);
  }, [dropDraft, setNotes]);

  const selectedRef = useRef<string | null>(null);
  const selectNote = useCallback((id: string | null) => {
    const current = selectedRef.current;
    if (current === id) return;
    selectedRef.current = id;
    setSelectedId(id);
    void saveDrafts();
    discardIfEmpty(current);
  }, [discardIfEmpty, saveDrafts]);

  const counts = useMemo(() => {
    const byFolder = new Map<string, number>();
    for (const note of notes) if (note.folderId) byFolder.set(note.folderId, (byFolder.get(note.folderId) ?? 0) + 1);
    return { all: notes.length, pinned: notes.filter((note) => note.pinned).length, shared: notes.filter((note) => note.access !== 'owner').length, byFolder };
  }, [notes]);

  const visible = useMemo(() => notes.filter((note) => {
    if (scope.kind === 'pinned' && !note.pinned) return false;
    if (scope.kind === 'shared' && note.access === 'owner') return false;
    if (scope.kind === 'folder' && note.folderId !== scope.id) return false;
    return matchesNoteSearch({ ...note, body: drafts[note.id] ?? note.body }, query);
  }), [notes, scope, query, drafts]);

  // A scope that no longer exists (deleted folder, nothing pinned) falls back to every note.
  useEffect(() => {
    if ((scope.kind === 'folder' && !folders.some((folder) => folder.id === scope.id)) || (scope.kind === 'pinned' && counts.pinned === 0) || (scope.kind === 'shared' && counts.shared === 0)) {
      setScope({ kind: 'all' });
    }
  }, [scope, folders, counts.pinned, counts.shared]);

  // A shared link names a note: /notes?note=<id>. It is opened once the list is there, whatever was shown.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedId = searchParams.get('note');
  const openNote = useCallback((id: string) => {
    setScope({ kind: 'all' }); setQuery('');
    selectNote(id);
  }, [selectNote]);
  useEffect(() => {
    if (!linkedId || loading || error) return;
    if (notesRef.current.some((note) => note.id === linkedId)) openNote(linkedId);
    else toaster.warning('This document was deleted, or is not shared with you.');
    setSearchParams({}, { replace: true });
  }, [linkedId, loading, error, openNote, setSearchParams, toaster]);

  // Keep a visible note selected, like Apple Notes: the first one when the selection leaves the list.
  // Before paint: the list never shows without its note open.
  useLayoutEffect(() => {
    if (loading || linkedId) return;
    if (selectedId && visible.some((note) => note.id === selectedId)) return;
    const first = [...visible].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))[0];
    selectNote(first?.id ?? null);
  }, [loading, linkedId, visible, selectedId, selectNote]);

  const selected = notes.find((note) => note.id === selectedId) ?? null;
  /** The open note cannot be changed: a group that only reads, or a note shared to be looked at. */
  const locksNote = readOnly || selected?.access === 'viewer';

  // Someone else may be writing a shared note: read it again when it opens and when the tab comes back, unless it has unsaved changes here.
  const followed = !!selected && (selected.shared || selected.access !== 'owner');
  useEffect(() => {
    if (!followed || !selectedId) return;
    const update = () => {
      if (document.visibilityState === 'hidden' || selectedId in draftsRef.current) return;
      fetchNote(selectedId).then((note) => { if (!(selectedId in draftsRef.current)) commitNote(note); }).catch((reason: unknown) => {
        if (!(reason instanceof ApiError) || reason.status !== 404 || !notesRef.current.some((note) => note.id === selectedId)) return;
        dropDraft(selectedId);
        setNotes((previous) => previous.filter((note) => note.id !== selectedId));
        toaster.warning('This document was deleted, or is no longer shared with you.');
      });
    };
    update();
    window.addEventListener('focus', update);
    return () => window.removeEventListener('focus', update);
  }, [followed, selectedId, commitNote, dropDraft, setNotes, toaster]);

  // ── Actions ──────────────────────────────────────────────────────────────
  const setMode = useCallback((next: EditorMode) => {
    setModeState(next);
    localStorage.setItem(MODE_KEY, next);
  }, []);
  const toggleSidebar = useCallback(() => setSidebarOpen((open) => {
    localStorage.setItem(SIDEBAR_KEY, open ? 'closed' : 'open');
    return !open;
  }), []);

  const busy = loading || !!error;
  /** Nothing to create or change: still loading, or a group that only reads. */
  const locked = busy || readOnly;
  const newNote = useCallback(async ({ kind = 'document', body = '', folderId = scope.kind === 'folder' ? scope.id : null }: {
    kind?: NoteKind; body?: string; folderId?: string | null;
  } = {}) => {
    try {
      const created = await createNote({ kind, body, folderId });
      if (!body) createdRef.current.add(created.id);
      commitNote(created);
      // Make sure the new note is listed: leave a search or the Pinned view.
      setQuery('');
      if (scope.kind === 'pinned' || scope.kind === 'shared' || (scope.kind === 'folder' && scope.id !== folderId)) setScope(folderId ? { kind: 'folder', id: folderId } : { kind: 'all' });
      selectNote(created.id);
      if (kind === 'text' && mode === 'preview') setMode('split');
      // A blank document starts with its text; one that was imported or copied is first read.
      window.setTimeout(() => { if (kind === 'text') editorRef.current?.focus(); else if (kind === 'document' && !body) documentRef.current?.focus(); }, 100);
      return created;
    } catch (reason) {
      toaster.error('The note could not be created.', { description: errorMessage(reason) });
      return null;
    }
  }, [commitNote, mode, scope, selectNote, setMode, toaster]);

  const changeNote = useCallback(async (note: Note, changes: NoteChanges, success?: string) => {
    try {
      commitNote(await updateNote(note.id, changes));
      if (success) toaster.success(success);
    } catch (reason) {
      toaster.error('The note could not be updated.', { description: errorMessage(reason) });
    }
  }, [commitNote, toaster]);

  const removeNote = useCallback(async (note: Note) => {
    setDeleting(true);
    try {
      await deleteNote(note.id);
      window.clearTimeout(timerRef.current);
      dropDraft(note.id);
      createdRef.current.delete(note.id);
      if (conflictRef.current === note.id) setConflictId(null);
      setNotes((previous) => previous.filter((item) => item.id !== note.id));
      setNoteToDelete(null);
      toaster.success('Deleted.');
    } catch (reason) {
      toaster.error('The note could not be deleted.', { description: errorMessage(reason) });
    } finally { setDeleting(false); }
  }, [dropDraft, setNotes, toaster]);

  /** Empty notes go without asking; others are confirmed. */
  const askDelete = useCallback((note: Note) => {
    if (isEmptyNote(note.kind, draftsRef.current[note.id] ?? note.body)) void removeNote(note);
    else setNoteToDelete(note);
  }, [removeNote]);

  const resolveConflict = useCallback(async (keepMine: boolean) => {
    const id = conflictRef.current;
    if (!id) return;
    try {
      if (keepMine) {
        const body = draftsRef.current[id];
        if (body !== undefined) commitNote(await updateNote(id, { body }));
        setSaveStatus({ tone: 'success', text: 'Saved' });
      } else {
        dropDraft(id);
        const { notes: items, folders: folderList } = await listNotes();
        notesRef.current = items; setNotesState(items); setFolders(folderList);
        setSaveStatus(undefined);
      }
      conflictRef.current = null; setConflictId(null);
      void saveDrafts();
    } catch (reason) {
      toaster.error('The conflict could not be resolved.', { description: errorMessage(reason) });
    }
  }, [commitNote, dropDraft, saveDrafts, toaster]);

  /** Copies a Markdown note into a document. The note stays: nothing is lost if the result does not suit. */
  const convertNote = useCallback(async (note: Note) => {
    const document = documentFromMarkdown(draftsRef.current[note.id] ?? note.body);
    if (await newNote({ kind: 'document', body: serializeDocument(document), folderId: note.folderId })) toaster.success('Document created. The Markdown note is kept.');
  }, [newNote, toaster]);

  const openFiles = useCallback(async (files: File[]) => {
    setImporting(true);
    try {
      const { importFile } = await import('./document/importFile');
      for (const file of files) {
        try {
          const { document, notes: warnings } = await importFile(file);
          if (await newNote({ kind: 'document', body: serializeDocument(document) }) && warnings.length) toaster.warning(`${file.name} was opened with changes.`, { description: warnings.join(' ') });
        } catch (reason) { toaster.error(`${file.name} could not be opened.`, { description: errorMessage(reason) }); }
      }
    } catch (reason) { toaster.error('The files could not be opened.', { description: errorMessage(reason) }); } finally { setImporting(false); }
  }, [newNote, toaster]);

  const folderName = useCallback((id: string | null) => folders.find((folder) => folder.id === id)?.name, [folders]);
  const menuFor = useCallback((note: Note): ContextMenuItems => readOnly ? [] : note.access !== 'owner' ? [
    { label: 'Duplicate', icon: <LuCopy className="h-4 w-4" />, title: 'A copy of your own', onSelect: () => void newNote({ kind: note.kind, body: draftsRef.current[note.id] ?? note.body, folderId: null }) },
    note.kind === 'text' && { label: 'Convert to document', icon: <LuFileText className="h-4 w-4" />, onSelect: () => void convertNote(note) },
  ] : [
    { label: note.pinned ? 'Unpin' : 'Pin', icon: note.pinned ? <LuPinOff className="h-4 w-4" /> : <LuPin className="h-4 w-4" />,
      onSelect: () => void changeNote(note, { pinned: !note.pinned }) },
    { label: 'Duplicate', icon: <LuCopy className="h-4 w-4" />,
      onSelect: () => void newNote({ kind: note.kind, body: draftsRef.current[note.id] ?? note.body, folderId: note.folderId }) },
    note.kind === 'text' && { label: 'Convert to document', icon: <LuFileText className="h-4 w-4" />, onSelect: () => void convertNote(note) },
    folders.length > 0 && { type: 'separator' },
    folders.length > 0 && { type: 'label', label: 'Move to' },
    ...folders.map((folder) => ({
      id: `move-${folder.id}`, label: folder.name, icon: <LuFolder className="h-4 w-4" />, disabled: note.folderId === folder.id,
      onSelect: () => void changeNote(note, { folderId: folder.id }, `Moved to ${folder.name}.`),
    })),
    folders.length > 0 && note.folderId !== null && { label: 'Remove from folder', icon: <LuFolderMinus className="h-4 w-4" />,
      onSelect: () => void changeNote(note, { folderId: null }, 'Removed from its folder.') },
    { type: 'separator' },
    { label: 'Delete…', icon: <LuTrash2 className="h-4 w-4" />, tone: 'danger', onSelect: () => askDelete(note) },
  ], [askDelete, changeNote, convertNote, folders, newNote, readOnly]);

  const isText = selected?.kind === 'text';
  const isDocument = selected?.kind === 'document';
  /** Only a document takes the whole width: elsewhere the lists always show. */
  const hidesLibrary = focused && isDocument;
  const toggleFocused = useCallback(() => setFocused((value) => {
    localStorage.setItem(FOCUS_KEY, value ? 'off' : 'on');
    return !value;
  }), []);
  const command = useCallback((name: DocumentCommand) => () => documentRef.current?.run(name), []);

  // ── Header (picker, save status, sharing and menus) ─────────────────────
  const selectedTitle = selected ? describeAnyNote(selected.kind, bodyOf(selected)).title : '';
  const pickerItems = useMemo(() => notes.map((note): FilePickerItem => {
    const { title, preview } = note.id === selectedId ? { title: selectedTitle, preview: '' } : describeAnyNote(note.kind, note.body);
    return {
      id: note.id, name: title, section: note.access === 'owner' ? note.kind : 'shared', ...KIND_LOOKS[note.kind], updatedAt: note.updatedAt,
      menu: [
        ...shareMenuItems({ kind: 'note', id: note.id, access: note.access, environmentId: environment?.id, toaster, from: note.from, open: () => openNote(note.id) }),
        { type: 'separator' }, ...menuFor(note),
      ],
      detail: [note.from && `From ${note.from.name}`, note.ownerName ? `By ${note.ownerName}` : folderName(note.folderId), formatListDate(note.updatedAt), preview].filter(Boolean).join(' · '),
    };
  }), [notes, selectedId, selectedTitle, folderName, menuFor, openNote, environment?.id, toaster]);
  const picker = useMemo((): FilePickerProps => ({
    label: 'Documents', placeholder: 'Open document', recentKey: RECENT_KEY, items: pickerItems, selected: selectedId ? [selectedId] : [],
    sections: [
      { id: 'document', label: 'Documents', icon: <LuFileText /> }, { id: 'diagram', label: 'Diagrams', icon: <LuWorkflow /> },
      { id: 'text', label: 'Markdown notes', icon: <LuStickyNote /> }, { id: 'shared', label: 'Shared with me', icon: <LuUsers /> },
    ].filter((section) => pickerItems.some((item) => item.section === section.id)),
    loading, error: error || undefined, onOpen: () => void refreshNotes(), onSelect: openNote,
    actions: locked ? [] : [
      { label: 'New document', icon: <HiOutlinePlus />, onSelect: () => void newNote() },
      { label: 'New diagram', icon: <LuWorkflow />, onSelect: () => void newNote({ kind: 'diagram' }) },
      { label: 'Published documents', icon: <LuGlobe />, onSelect: () => setBrowsingPublished(true) },
    ],
  }), [pickerItems, selectedId, loading, error, refreshNotes, openNote, locked, newNote]);
  const selectedUnsaved = !!selected && bodyOf(selected) !== selected.body;
  const fileStatus = useMemo((): AppHeaderConfig['fileStatus'] => !selectedId || readOnly ? undefined
    : locksNote ? { tone: 'idle', text: 'View only' }
      : saveStatus?.tone === 'pending' || saveStatus?.tone === 'error' ? saveStatus
        : selectedUnsaved ? { tone: 'warning', text: 'Unsaved changes' } : { tone: 'success', text: 'Saved' }, [selectedId, readOnly, locksNote, saveStatus, selectedUnsaved]);
  const history = useMemo(() => selectedId ? { kind: 'note' as const, id: selectedId, name: selectedTitle } : undefined, [selectedId, selectedTitle]);
  const share = useMemo((): SharePickerProps | undefined => selectedId ? {
    kind: 'note', id: selectedId, name: selectedTitle, onChanged: () => void refreshNotes(),
  } : undefined, [selectedId, selectedTitle, refreshNotes]);
  useAppHeader(useMemo(() => ({
    menus: [
      { label: 'File', items: [
        { name: 'New document', shortcut: 'Ctrl+N', disabled: locked, action: () => void newNote() },
        { name: 'New diagram', disabled: locked, action: () => void newNote({ kind: 'diagram' }) },
        { name: 'New Markdown note', disabled: locked, action: () => void newNote({ kind: 'text' }) },
        { name: 'New folder', shortcut: 'Ctrl+Shift+N', disabled: locked, action: () => setFolderForm({}) },
        { name: 'New from a published document…', disabled: locked, action: () => setBrowsingPublished(true) },
        { name: 'Open Word, Markdown or text file…', disabled: locked || importing, action: () => importRef.current?.click() },
        { name: 'Download as PDF', disabled: !isDocument, action: command('pdf') },
        { name: 'Download as Word (.docx)', disabled: !isDocument, action: command('docx') },
        { name: 'Page setup…', disabled: !isDocument || locksNote, action: command('page-setup') },
        { name: 'Print…', shortcut: 'Ctrl+P', disabled: !isDocument, action: command('print') },
        { name: 'Duplicate', disabled: !selected || readOnly, action: () => { if (selected) void newNote({ kind: selected.kind, body: bodyOf(selected), folderId: selected.folderId }); } },
        { name: 'Delete…', disabled: !selected || readOnly || selected.access !== 'owner', action: () => { if (selected) askDelete(selected); } },
      ] },
      { label: 'Insert', items: [
        { name: 'Picture…', disabled: !isDocument || locksNote, action: command('picture') },
        { name: 'Page break', shortcut: 'Ctrl+Enter', disabled: !isDocument || locksNote, action: command('page-break') },
      ] },
      { label: 'View', items: [
        { name: 'Find and replace', shortcut: 'Ctrl+F', disabled: !isDocument, action: command('find') },
        { name: focused ? 'Show folders and list' : 'Hide folders and list', disabled: !isDocument, action: toggleFocused },
        { name: 'Edit only', disabled: mode === 'edit' || !isText, action: () => setMode('edit') },
        { name: 'Edit and preview', disabled: mode === 'split' || !isText, action: () => setMode('split') },
        { name: 'Preview only', disabled: mode === 'preview' || !isText, action: () => setMode('preview') },
        { name: sidebarOpen ? 'Hide folders' : 'Show folders', action: toggleSidebar },
      ] },
    ],
    picker, fileStatus, history, share,
  }), [picker, fileStatus, history, share, locksNote, askDelete, bodyOf, command, focused, importing, isDocument, isText, locked, readOnly, mode, toggleFocused, newNote, selected, setMode, sidebarOpen, toggleSidebar]));

  // ── Layout ───────────────────────────────────────────────────────────────
  const empty = !loading && !error && notes.length === 0;
  const scopeTitle = scope.kind === 'all' ? 'All documents' : scope.kind === 'pinned' ? 'Pinned' : scope.kind === 'shared' ? 'Shared with me' : folderName(scope.id) ?? 'Folder';
  const selectedBody = selected ? bodyOf(selected) : '';
  useDocumentTitle(selected ? `${describeAnyNote(selected.kind, selectedBody).title} - NOTEPAD - SERVERHUB` : 'NOTEPAD - SERVERHUB');

  return <><ScrollArea label="Notepad" inertia={false} focusable={false} className="h-full bg-black text-white lg:overflow-hidden" contentClassName="lg:h-full">
    <main className="bg-black pl-2 sm:pl-3 lg:flex lg:h-full lg:flex-col">
      <AppToolbar title="Notepad" className="-ml-2 pt-1.5 sm:-ml-3">
        <button type="button" onClick={toggleSidebar} aria-pressed={sidebarOpen}
          aria-label={sidebarOpen ? 'Hide folders' : 'Show folders'} title={sidebarOpen ? 'Hide folders' : 'Show folders'}
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition ${sidebarOpen ? 'border-white/20 bg-white/10 text-white' : 'border-white/10 text-white/60 hover:text-white'}`}>
          {sidebarOpen ? <LuPanelLeftClose className="h-4 w-4" /> : <LuPanelLeftOpen className="h-4 w-4" />}
        </button>
        <SearchBar label="Search documents" className="min-w-[200px] flex-1" placeholder="Search all documents…"
          value={query} disabled={busy || empty} onChange={(event) => setQuery(event.target.value)} />
        {isText && <SegmentedControl label="Editor layout" hideLabel value={mode} onChange={setMode} options={[
          { value: 'edit', label: 'Edit' }, { value: 'split', label: 'Split' }, { value: 'preview', label: 'Preview' },
        ]} />}
        <Button variant="secondary" disabled={locked} loading={importing} onClick={() => importRef.current?.click()} title="Open a Word, Markdown, HTML or text file">
          <LuFileUp aria-hidden="true" className="h-4 w-4" /> Open file
        </Button>
        <input ref={importRef} type="file" accept={IMPORT_TYPES} multiple hidden aria-label="Open a file"
          onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ''; if (files.length) void openFiles(files); }} />
        <Button variant="secondary" disabled={locked} onClick={() => void newNote({ kind: 'diagram' })} title="New diagram: blocks and links on a canvas">
          <LuWorkflow aria-hidden="true" className="h-4 w-4" /> New diagram
        </Button>
        <Button disabled={locked} onClick={() => void newNote()} aria-keyshortcuts="Control+N Meta+N" title="New document (Ctrl+N)">
          <HiOutlinePlus aria-hidden="true" /> New document
        </Button>
      </AppToolbar>
      {error && <div className="mt-3 rounded-lg bg-black pr-3"><Alert tone="danger" title={error}
        action={<Button size="sm" variant="secondary" onClick={() => setReload((value) => value + 1)}>Retry</Button>} /></div>}
      <div className="pt-3 lg:flex lg:min-h-0 lg:flex-1 lg:gap-3">
        {sidebarOpen && !hidesLibrary && !error && <NotesSidebar folders={folders} counts={counts} scope={scope} disabled={locked}
          onScope={(next) => { if (!sameScope(next, scope)) setScope(next); }}
          onAddFolder={() => setFolderForm({})} onRenameFolder={(folder) => setFolderForm({ folder })} onDeleteFolder={setFolderToDelete} />}
        {loading ? <div aria-busy="true" className="flex-1 space-y-3 pr-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></div>
          : empty ? <div className="flex-1 pr-3"><EmptyState icon={<LuStickyNote />} className="min-h-[55vh] justify-center"
            title={readOnly ? "No documents" : "Your documents start here"}
            description={readOnly ? "Your group can read documents here, not write them." : "Write on paper pages, ready to print or send as PDF or Word, or sketch a diagram of blocks and links."}
            action={readOnly ? undefined : <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={() => void newNote()}><HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Create a document</Button>
              <Button variant="secondary" onClick={() => void newNote({ kind: 'diagram' })}><LuWorkflow aria-hidden="true" className="h-4 w-4" /> Draw a diagram</Button>
              <Button variant="secondary" onClick={() => setBrowsingPublished(true)}><LuGlobe aria-hidden="true" className="h-4 w-4" /> Browse published documents</Button>
            </div>} /></div>
            : !error && <>
              {!hidesLibrary && <section aria-label={scopeTitle} className="flex h-80 min-h-0 w-full shrink-0 flex-col border-b border-white/10 pb-3 lg:h-auto lg:w-72 lg:border-b-0 lg:border-r lg:pb-0 xl:w-80">
                <div className="flex items-baseline justify-between px-2 pb-2">
                  <h2 className="truncate text-sm font-semibold">{scopeTitle}</h2>
                  <span className="shrink-0 text-[11px] tabular-nums text-white/40">{visible.length} item{visible.length === 1 ? '' : 's'}</span>
                </div>
                {visible.length === 0
                  ? <div className="pr-3"><EmptyState icon={<LuStickyNote />} title={query ? 'No results' : 'Nothing here'}
                    description={query ? 'Try other words.' : scope.kind === 'folder' ? 'Create a document in this folder, or move one here from its menu.' : undefined}
                    action={query ? <Button variant="secondary" onClick={() => setQuery('')}>Clear search</Button>
                      : readOnly ? undefined : <Button onClick={() => void newNote()}><HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> New document</Button>} /></div>
                  : <NoteList notes={visible} folders={folders} selectedId={selectedId} showFolder={scope.kind !== 'folder'}
                    bodyOf={bodyOf} menuFor={menuFor} onSelect={(id) => { pushRecentFile(RECENT_KEY, id); selectNote(id); }} />}
              </section>}
              <section aria-label="Document" className="flex h-[min(80dvh,48rem)] min-h-0 min-w-0 flex-1 flex-col pr-3 pt-3 lg:h-auto lg:pt-0">
                {conflictId && conflictId === selectedId && <Alert tone="warning" className="mb-2" title={selected?.shared ? 'Someone else changed this document' : 'This document was changed in another tab or device'}
                  action={<div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => void resolveConflict(false)}>Load latest version</Button>
                    <Button size="sm" onClick={() => void resolveConflict(true)}>Keep my version</Button>
                  </div>}>Your latest changes are kept here but not saved yet.</Alert>}
                {selected?.kind === 'document'
                  ? <Suspense fallback={<div aria-busy="true" className="space-y-3"><Skeleton className="h-8 w-full" /><Skeleton className="h-96 w-full" /></div>}>
                    <DocumentEditor readOnly={locksNote} key={selected.id} ref={documentRef} note={selected} body={selectedBody} menuItems={menuFor(selected)}
                      focused={focused} onToggleFocused={toggleFocused} onChange={(body) => changeBody(selected.id, body)}
                      onTogglePin={() => void changeNote(selected, { pinned: !selected.pinned })} />
                  </Suspense>
                  : selected?.kind === 'diagram'
                  ? <DiagramEditor readOnly={locksNote} key={selected.id} note={selected} body={selectedBody} menuItems={menuFor(selected)}
                    onChange={(body) => changeBody(selected.id, body)}
                    onTogglePin={() => void changeNote(selected, { pinned: !selected.pinned })} />
                  : selected
                  ? <NoteEditor readOnly={locksNote} key={selected.id} ref={editorRef} note={selected} body={selectedBody} mode={mode}
                    folderName={folderName(selected.folderId)} menuItems={menuFor(selected)}
                    onChange={(body) => changeBody(selected.id, body)}
                    onTogglePin={() => void changeNote(selected, { pinned: !selected.pinned })} />
                  : <EmptyState icon={<LuStickyNote />} className="m-auto w-full max-w-md" title="Nothing selected"
                    description="Pick a document in the list, or create a new one." />}
              </section>
            </>}
      </div>
    </main>
  </ScrollArea>
    {browsingPublished && <PublishedNotesDialog onClose={() => setBrowsingPublished(false)} onUse={async (kind, body) => !!await newNote({ kind, body })} />}
    {folderForm && <FolderForm folder={folderForm.folder} onClose={() => setFolderForm(null)} onSave={async (name) => {
      if (folderForm.folder) {
        const renamed = await renameNoteFolder(folderForm.folder.id, name);
        setFolders((previous) => previous.map((folder) => folder.id === renamed.id ? renamed : folder).sort((a, b) => a.name.localeCompare(b.name)));
      } else {
        const created = await createNoteFolder(name);
        setFolders((previous) => [...previous, created].sort((a, b) => a.name.localeCompare(b.name)));
        setScope({ kind: 'folder', id: created.id });
      }
    }} />}
    {folderToDelete && <DeleteFolderDialog folder={folderToDelete} count={counts.byFolder.get(folderToDelete.id) ?? 0}
      onClose={() => setFolderToDelete(null)} onDelete={async (keepNotes) => {
        await saveDrafts();
        const id = folderToDelete.id;
        await deleteNoteFolder(id, keepNotes);
        setFolders((previous) => previous.filter((folder) => folder.id !== id));
        setNotes((previous) => keepNotes
          ? previous.map((note) => note.folderId === id ? { ...note, folderId: null } : note)
          : previous.filter((note) => note.folderId !== id));
        toaster.success(`Folder "${folderToDelete.name}" deleted.`);
      }} />}
    <ConfirmDialog open={!!noteToDelete} tone="danger" loading={deleting} title="Delete this item?"
      description={noteToDelete ? `"${describeAnyNote(noteToDelete.kind, bodyOf(noteToDelete)).title}" will be deleted, and unpublished if you published it. This cannot be undone.` : ''}
      confirmLabel="Delete" onCancel={() => setNoteToDelete(null)} onConfirm={() => { if (noteToDelete) void removeNote(noteToDelete); }} />
  </>;
}
