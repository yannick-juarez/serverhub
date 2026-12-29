import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HiOutlineArrowDownTray, HiOutlineArrowTopRightOnSquare, HiOutlineEye, HiOutlinePencil, HiOutlinePlus, HiOutlineUserGroup, HiOutlineXMark } from 'react-icons/hi2';
import { LuBookUser, LuWorkflow } from 'react-icons/lu';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { applyGraphOutput, fetchGraphContactSources, fetchGraphOutputRows, removeGraphRecord, resetGraphRecord, saveGraphRecord, type GraphContactSource } from '../../api/graphs';
import { GRAPH_COLOR, graphRecordKey, graphRowsToContacts, graphSourceKey, isGraphContact, type GraphBookData } from './graph-books';
import GraphDimensions from './GraphDimensions';
import { createContactBook, deleteContact, deleteContactBook, deleteSelectedContacts, getContactSettings, listContactBooks, mergeSelectedContacts, listContacts, saveContact, updateContactBook, type Contact, type ContactBook, type ContactInput, type ContactBulkResult, type ContactSettings } from '../../api/contacts';
import { ContactBookForm } from './ContactBooks';
import type { FilePickerItem, FilePickerProps } from '../../ui/FilePicker';
import SearchBar from '../../ui/SearchBar';
import AppToolbar from '../../ui/AppToolbar';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { useToast } from '../../hooks/useToast';
import { ToastContainer } from '../../components/ToastContainer';
import Alert from '../../ui/Alert';
import { useToaster } from '../../ui/toaster-context';
import Button from '../../ui/Button';
import ConfirmDialog from '../../ui/ConfirmDialog';
import EmptyState from '../../ui/EmptyState';
import SegmentedControl from '../../ui/SegmentedControl';
import LoadingView from '../../ui/LoadingView';
import Skeleton from '../../ui/Skeleton';
import { app as graphApp } from '../graph/app';
import ShortcutKey from '../../ui/ShortcutKey';
import ScrollArea from '../../ui/ScrollArea';
import ViewModeControl, { type ViewMode } from '../../ui/ViewModeControl';
import { UserRow } from '../../ui/Users';
import { UserAvatarShapeContext } from '../../ui/userAvatarContext';
import { formatPhone } from '../../ui/phone';
import ContactEditor from './ContactEditor';
import ContactDetails from './ContactDetails';
import { ContactSection } from './ContactSections';
import { groupByInitial } from './alphabetical';
import ContactImporter from './ContactImporter';
import { useAppHeader } from '../../components/Header/appHeader';
import { matchesContactSearch } from './import-preview';
import useContactShortcut from './useContactShortcut';
import useContactNavigation from './useContactNavigation';
import ContactSelectionBar from './ContactSelectionBar';
import ContactBulkMerge from './ContactBulkMerge';
import { isSelectionClick, selectVisibleContacts, toggleContactSelection } from './selection';
import { locateAddresses } from './geocode';
import { environmentStorage } from '../../core/environments/storage';

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : 'The operation could not be completed.';
type Filter = 'all' | 'person' | 'company';
const HIDDEN_BOOKS_KEY = 'contacts_hidden_books';
const RECENT_BOOKS_KEY = 'contacts_recent_books';
const SHOWN_GRAPHS_KEY = 'contacts_shown_graphs';
type GraphState = { status: 'loading' | 'ok' | 'error'; data?: GraphBookData; error?: string };
/** Steps of a drill-down through dimensions: the contact left and the dimension followed. */
type TrailStep = { id: string; label: string };
const readIds = (key: string): Set<string> => {
  try {
    const value = JSON.parse(environmentStorage.getItem(key) ?? '[]') as unknown;
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
  } catch { return new Set(); }
};

export default function ContactsPage() {
  useDocumentTitle('CONTACTS - SERVERHUB');
  const { toasts, showToast, removeToast } = useToast();
  const { toasts: saveToasts, showToast: showSaveToast, removeToast: removeSaveToast } = useToast();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [books, setBooks] = useState<ContactBook[]>([]);
  const [hiddenBooks, setHiddenBooksState] = useState<Set<string>>(() => readIds(HIDDEN_BOOKS_KEY));
  const [bookForm, setBookForm] = useState<{ book?: ContactBook } | null>(null);
  // Graphs producing contacts are live, read-only books: hidden until picked, then computed by running the graph.
  const navigate = useNavigate();
  const [graphSources, setGraphSources] = useState<GraphContactSource[]>([]);
  const [graphSourcesReady, setGraphSourcesReady] = useState(false);
  const [shownGraphs, setShownGraphsState] = useState<Set<string>>(() => readIds(SHOWN_GRAPHS_KEY));
  const [graphData, setGraphData] = useState<Record<string, GraphState>>({});
  const [importBookId, setImportBookId] = useState<string | null>(null);
  const setShownGraphs = useCallback((next: Set<string>) => {
    setShownGraphsState(next);
    environmentStorage.setItem(SHOWN_GRAPHS_KEY, JSON.stringify([...next]));
  }, []);
  const setHiddenBooks = useCallback((next: Set<string>) => {
    setHiddenBooksState(next);
    environmentStorage.setItem(HIDDEN_BOOKS_KEY, JSON.stringify([...next]));
  }, []);
  // `/contacts?book=<id>` (e.g. from a Graph sync) shows that book only.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedBook = searchParams.get('book');
  useEffect(() => {
    if (!requestedBook || !books.some((book) => book.id === requestedBook)) return;
    setHiddenBooks(new Set(books.filter((book) => book.id !== requestedBook).map((book) => book.id)));
    setSearchParams((params) => { params.delete('book'); return params; }, { replace: true });
  }, [requestedBook, books, setHiddenBooks, setSearchParams]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // `/contacts?contact=<id>` (e.g. from a customer in Orders) opens that contact.
  const requestedContact = searchParams.get('contact');
  useEffect(() => {
    if (!requestedContact || !contacts.some((contact) => contact.id === requestedContact)) return;
    setSelectedId(requestedContact);
    setSearchParams((params) => { params.delete('contact'); return params; }, { replace: true });
  }, [requestedContact, contacts, setSearchParams]);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importPreview, setImportPreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [avatarShape, setAvatarShape] = useState<ContactSettings['avatarShape']>('square');
  const [editorError, setEditorError] = useState('');
  const toaster = useToaster();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const selecting = checkedIds.size > 0;
  const [bulkDelete, setBulkDelete] = useState<Contact[] | null>(null);
  const [bulkMerge, setBulkMerge] = useState<Contact[] | null>(null);
  const [bulkError, setBulkError] = useState('');
  const bulkInFlight = useRef(false);
  const listRef = useRef<HTMLElement>(null);
  // `/contacts?graph=<graphId>:<nodeId>` (from a live Contacts output in Graph) shows that graph book only.
  const requestedGraph = searchParams.get('graph');
  useEffect(() => {
    if (!requestedGraph || loading) return;
    const key = `graph:${requestedGraph}`;
    if (!graphSources.some((source) => graphSourceKey(source) === key)) return;
    setHiddenBooks(new Set(books.map((book) => book.id)));
    setShownGraphs(new Set([key]));
    setSearchParams((params) => { params.delete('graph'); return params; }, { replace: true });
  }, [requestedGraph, loading, graphSources, books, setHiddenBooks, setShownGraphs, setSearchParams]);
  useEffect(() => {
    let active = true;
    setSettingsError('');
    void getContactSettings().then((settings) => { if (active) setAvatarShape(settings.avatarShape); })
      .catch((reason: unknown) => { if (active) setSettingsError(`Unable to load contact appearance: ${errorMessage(reason)}`); });
    return () => { active = false; };
  }, [reload]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    void Promise.all([listContacts(), listContactBooks()]).then(([items, bookList]) => { if (active) { setContacts(items); setBooks(bookList); } })
      .catch((reason: unknown) => { if (active) setError(errorMessage(reason)); })
      .finally(() => { if (active) setLoading(false); });
    // Without the Graph app the section simply stays empty.
    void fetchGraphContactSources().then((sources) => { if (active) setGraphSources(sources); }).catch(() => { if (active) setGraphSources([]); })
      .finally(() => { if (active) setGraphSourcesReady(true); });
    setGraphData({});
    return () => { active = false; };
  }, [reload]);
  useEffect(() => {
    for (const source of graphSources) {
      const key = graphSourceKey(source);
      if (!shownGraphs.has(key) || graphData[key]) continue;
      setGraphData((previous) => ({ ...previous, [key]: { status: 'loading' } }));
      fetchGraphOutputRows(source.graphId, source.nodeId)
        .then((data) => setGraphData((previous) => ({ ...previous, [key]: { status: 'ok', data: graphRowsToContacts(source, data.rows, data.pool) } })))
        .catch((reason: unknown) => setGraphData((previous) => ({ ...previous, [key]: { status: 'error', error: errorMessage(reason) } })));
    }
  }, [graphSources, shownGraphs, graphData]);
  const graphBooks = useMemo(() => graphSources.map((source) => {
    const key = graphSourceKey(source);
    const state = graphData[key];
    return { id: key, name: source.name, graphId: source.graphId, shown: shownGraphs.has(key),
      count: state?.status === 'ok' ? state.data?.contacts.length ?? 0 : null, error: state?.status === 'error' ? state.error : undefined };
  }), [graphSources, graphData, shownGraphs]);
  const graphContacts = useMemo(() => graphSources.flatMap((source) => {
    const key = graphSourceKey(source);
    return shownGraphs.has(key) ? graphData[key]?.data?.contacts ?? [] : [];
  }), [graphSources, graphData, shownGraphs]);
  const [trail, setTrail] = useState<TrailStep[]>([]);
  /** Any contact of a loaded graph book, including those only reached through a dimension. */
  const graphContact = useCallback((id: string) => {
    for (const state of Object.values(graphData)) {
      const contact = state.data?.index.get(id);
      if (contact) return { contact, data: state.data! };
    }
    return undefined;
  }, [graphData]);
  const allContacts = useMemo(() => [...contacts, ...graphContacts], [contacts, graphContacts]);
  const selected = allContacts.find((contact) => contact.id === selectedId) ?? (selectedId ? graphContact(selectedId)?.contact : undefined);
  const selectedDimensions = useMemo(() => {
    if (!selected || !isGraphContact(selected)) return [];
    const found = graphContact(selected.id);
    return (found?.data.dimensions.get(selected.id) ?? []).map((dimension) => ({
      label: dimension.label, contacts: dimension.ids.map((id) => found!.data.index.get(id)!).filter(Boolean),
    }));
  }, [selected, graphContact]);
  const dimensionSummary = (contact: Contact): string | undefined => {
    if (!isGraphContact(contact)) return undefined;
    const dims = graphContact(contact.id)?.data.dimensions.get(contact.id);
    return dims?.length ? dims.map((dim) => `${dim.ids.length} ${dim.label.toLowerCase()}`).join(' · ') : undefined;
  };
  const selectedGraph = selected && isGraphContact(selected) ? graphSources.find((source) => graphSourceKey(source) === selected.bookId) : undefined;
  // Counts follow the loaded contacts, so they stay right after edits, imports and deletions.
  const bookList = useMemo(() => books.map((book) => ({ ...book, count: contacts.filter((contact) => contact.bookId === book.id).length })), [books, contacts]);
  const shownBooks = bookList.filter((book) => !hiddenBooks.has(book.id));
  /** Where new contacts and imports go: the only book shown, otherwise the default book. */
  const targetBook = shownBooks.length === 1 ? shownBooks[0] : bookList.find((book) => book.isDefault) ?? bookList[0];
  const bookById = useMemo(() => new Map(bookList.map((book) => [book.id, book])), [bookList]);
  const visible = useMemo(() => allContacts.filter((contact) => {
    if (hiddenBooks.has(contact.bookId)) return false;
    if (filter !== 'all' && contact.kind !== filter) return false;
    return matchesContactSearch(contact, query);
  }).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, 'en')), [allContacts, query, filter, hiddenBooks]);
  // A live book whose Read-only option is off: its top-level contacts are edited as local overrides of the graph's rows.
  const selectedRecordKey = selectedGraph && !selectedGraph.readOnly && selected ? graphRecordKey(selected.id) : null;
  const selectedOverridden = !!selected && !!selectedGraph && !!graphData[graphSourceKey(selectedGraph)]?.data?.overridden.has(selected.id);
  /** Runs the graph again for this book, keeping the selection on the same record. */
  const refreshGraph = (source: GraphContactSource) => setGraphData((previous) => {
    const next = { ...previous }; delete next[graphSourceKey(source)]; return next;
  });
  const handleGraphRecord = async (operation: () => Promise<unknown>, done: string, removed = false) => {
    if (!selectedGraph) return;
    setSaving(true); setEditorError('');
    try {
      await operation();
      refreshGraph(selectedGraph);
      if (removed) { setSelectedId(null); setDeleteOpen(false); }
      setEditing(false);
      showSaveToast({ title: done, type: 'success', duration: 2000 });
    } catch (reason) {
      if (editing) setEditorError(errorMessage(reason)); else showToast({ title: 'Change failed', subtitle: errorMessage(reason), type: 'error' });
      setDeleteOpen(false);
    } finally { setSaving(false); }
  };
  const handleSave = async (input: ContactInput) => {
    if (selectedGraph && selectedRecordKey && !creating) {
      const { graphId, nodeId } = selectedGraph;
      await handleGraphRecord(() => saveGraphRecord(graphId, nodeId, selectedRecordKey, { contact: input }), 'Contact saved in this live book.');
      return;
    }
    setSaving(true); setEditorError('');
    try {
      const { addresses, missing } = await locateAddresses(input.addresses);
      const saved = await saveContact({ ...input, addresses }, creating ? undefined : selectedId ?? undefined);
      if (hiddenBooks.has(saved.bookId)) {
        const next = new Set(hiddenBooks); next.delete(saved.bookId); setHiddenBooks(next);
      }
      setContacts((previous) => [saved, ...previous.filter((item) => item.id !== saved.id)]);
      setSelectedId(saved.id); setCreating(false); setEditing(false);
      showSaveToast({ title: 'Contact saved.', type: 'success', duration: 2000 });
      if (missing) showToast({ title: 'Map preview unavailable', subtitle: `${missing} location(s) saved without coordinates. Edit them to try again.`, type: 'warning' });
    } catch (reason) { setEditorError(errorMessage(reason)); }
    finally { setSaving(false); }
  };
  const handleDelete = async () => {
    if (!selected) return;
    if (selectedGraph && selectedRecordKey) {
      const { graphId, nodeId } = selectedGraph;
      await handleGraphRecord(() => removeGraphRecord(graphId, nodeId, selectedRecordKey), 'Contact removed from this live book.', true);
      return;
    }
    setSaving(true); setError('');
    try {
      await deleteContact(selected.id);
      setContacts((previous) => previous.filter((item) => item.id !== selected.id)
        .map((item) => ({ ...item, relations: item.relations.filter((relation) => relation.contactId !== selected.id) })));
      setSelectedId(null); setEditing(false); setDeleteOpen(false); toaster.success('Contact deleted', { description: 'Associated relationships removed.' });
      setCheckedIds((previous) => toggleContactSelection(previous, selected.id, false));
    } catch (reason) { toaster.error('Contact not deleted', { description: errorMessage(reason) }); setDeleteOpen(false); }
    finally { setSaving(false); }
  };
  const checkedContacts = contacts.filter((contact) => checkedIds.has(contact.id));
  const runBulk = async (operation: () => Promise<ContactBulkResult>, primary?: string) => {
    if (bulkInFlight.current) return;
    bulkInFlight.current = true; setSaving(true); setBulkError('');
    try {
      const result = await operation();
      const replaced = new Set([...result.removedIds, ...result.contacts.map((contact) => contact.id)]);
      setContacts((previous) => [...result.contacts, ...previous.filter((contact) => !replaced.has(contact.id))]);
      setSelectedId((previous) => primary ?? (previous && result.removedIds.includes(previous) ? null : previous));
      setCheckedIds(new Set()); setBulkDelete(null); setBulkMerge(null);
      if (primary) toaster.success('Selected contacts merged', { description: 'Relationships redirected to the primary contact.' });
      else toaster.success(`${result.removedIds.length} contact(s) deleted`);
    } catch (reason) { setBulkError(`${errorMessage(reason)} If the connection was interrupted, reload your address book before trying again.`); }
    finally { bulkInFlight.current = false; setSaving(false); }
  };
  const canNavigate = !editing && !creating && !saving && !importing && !deleteOpen && !bulkDelete && !bulkMerge;
  const actionsDisabled = !canNavigate || loading || !!error;
  const openNew = useCallback(() => {
    if (actionsDisabled) return;
    setCreating(true); setEditorError('');
  }, [actionsDisabled]);
  const openImport = useCallback((bookId?: string) => {
    if (actionsDisabled) return;
    setImportBookId(bookId ?? null);
    setImporting(true);
  }, [actionsDisabled]);
  const importBook = (importBookId ? bookById.get(importBookId) : undefined) ?? targetBook;
  const openEdit = useCallback(() => {
    setEditing(true); setEditorError('');
  }, []);
  const sections = groupByInitial(visible, (contact) => contact.name);
  const selectContact = useCallback((id: string) => { setSelectedId(id); setTrail([]); }, []);
  const closeDetails = useCallback(() => { setSelectedId(null); setTrail([]); }, []);
  const clearSelection = useCallback(() => { setCheckedIds(new Set()); }, []);
  useContactNavigation(!actionsDisabled, sections.flatMap((section) => section.items.map((contact) => contact.id)), selectedId, listRef, selectContact);
  // Graph contacts have no editor, unless their live book's Read-only option is off.
  const selectedLocked = !!selected && isGraphContact(selected) && !selectedRecordKey;
  useContactShortcut('e', !!selected && !selectedLocked && !actionsDisabled, openEdit);
  useContactShortcut('arrowright', !!selected && !selectedLocked && !actionsDisabled, openEdit);
  useContactShortcut('n', !actionsDisabled, openNew);
  useContactShortcut('i', !actionsDisabled, useCallback(() => openImport(), [openImport]));
  useContactShortcut('escape', !!selected && !actionsDisabled, closeDetails);
  useContactShortcut('escape', selecting && !selected && !actionsDisabled, clearSelection, false, true);
  // The address books and graph books shown: picked in the file picker of the top bar. ⌘/Ctrl-click shows several together.
  const picker = useMemo((): FilePickerProps => {
    const hiddenCount = bookList.filter((book) => hiddenBooks.has(book.id)).length;
    const shownCount = bookList.length - hiddenCount + graphBooks.filter((graph) => graph.shown).length;
    const items: FilePickerItem[] = [
      ...bookList.map((book): FilePickerItem => ({
        id: book.id, name: book.name, section: 'books', icon: <LuBookUser />, color: book.color, meta: book.count,
        detail: [book.isDefault ? 'Default address book' : '', book.description].filter(Boolean).join(' · ') || undefined,
        actions: [
          { label: 'Import a file into this book', icon: <HiOutlineArrowDownTray />, disabled: actionsDisabled, onSelect: () => openImport(book.id) },
          { label: 'Edit address book', icon: <HiOutlinePencil />, disabled: !canNavigate, onSelect: () => setBookForm({ book }) },
        ],
      })),
      ...graphBooks.map((graph): FilePickerItem => ({
        id: graph.id, name: graph.name, section: 'graphs', icon: <LuWorkflow />, color: GRAPH_COLOR,
        detail: graph.error ?? 'Computed live by the graph · read-only',
        meta: graph.error ? '!' : graph.shown && graph.count === null ? '…' : graph.count ?? undefined,
        actions: [{ label: 'Open in Graph', icon: <HiOutlineArrowTopRightOnSquare />, onSelect: () => navigate(`/graph/${encodeURIComponent(graph.graphId)}`) }],
      })),
    ];
    return {
      label: 'Address books', items, multiple: true, recentKey: RECENT_BOOKS_KEY, loading,
      sections: [{ id: 'books', label: 'Address books', icon: <LuBookUser /> }, { id: 'graphs', label: 'Graphs', icon: <LuWorkflow /> }],
      selected: [...bookList.filter((book) => !hiddenBooks.has(book.id)).map((book) => book.id), ...graphBooks.filter((graph) => graph.shown).map((graph) => graph.id)],
      emptyText: 'No address book yet.',
      onSelect: (id, { additive }) => {
        const isBook = bookList.some((book) => book.id === id);
        const shown = isBook ? !hiddenBooks.has(id) : shownGraphs.has(id);
        if (additive) {
          // Add or remove it, never leaving nothing shown.
          if (shown && shownCount <= 1) return;
          if (isBook) { const next = new Set(hiddenBooks); if (shown) next.add(id); else next.delete(id); setHiddenBooks(next); }
          else { const next = new Set(shownGraphs); if (shown) next.delete(id); else next.add(id); setShownGraphs(next); }
        } else if (isBook) {
          setHiddenBooks(new Set(bookList.filter((book) => book.id !== id).map((book) => book.id))); setShownGraphs(new Set());
        } else {
          setShownGraphs(new Set([id])); setHiddenBooks(new Set(bookList.map((book) => book.id)));
        }
      },
      actions: [
        { label: 'New address book', icon: <HiOutlinePlus />, disabled: !canNavigate, onSelect: () => setBookForm({}) },
        ...(hiddenCount ? [{ label: `Show all books (${hiddenCount} hidden)`, icon: <HiOutlineEye />, onSelect: () => setHiddenBooks(new Set()) }] : []),
      ],
    };
  }, [bookList, graphBooks, hiddenBooks, shownGraphs, loading, canNavigate, actionsDisabled, openImport, navigate, setHiddenBooks, setShownGraphs]);
  useAppHeader(useMemo(() => ({
    menus: [{ label: 'File', items: [
      { name: 'New', shortcut: 'Ctrl+N', disabled: actionsDisabled, action: openNew },
      { name: 'Import...', shortcut: 'Ctrl+I', disabled: actionsDisabled, action: () => openImport() },
      { name: 'New address book', disabled: !canNavigate, action: () => setBookForm({}) },
      ...(selectedGraph ? [{ name: 'Open in Graph', action: () => navigate(`/graph/${encodeURIComponent(selectedGraph.graphId)}`) }] : []),
    ] }],
    picker,
  }), [actionsDisabled, canNavigate, openNew, openImport, picker, selectedGraph, navigate]));
  const emptyBook = !loading && !error && contacts.length === 0 && graphContacts.length === 0 && !shownGraphs.size;
  const showWelcome = emptyBook && !editing;
  /** Shown graph books still to be listed or run: their contacts are coming, the list is not empty yet. */
  const graphsPending = shownGraphs.size > 0 && (!graphSourcesReady || graphBooks.some((graph) => graph.shown && graph.count === null && !graph.error));
  /** A link to one graph book: wait for it rather than showing every contact first. */
  const linkPending = !!requestedGraph && (!graphSourcesReady || graphSources.some((source) => graphSourceKey(source) === `graph:${requestedGraph}`));
  const listPending = loading || (!error && ((visible.length === 0 && graphsPending) || linkPending));
  /** Graph books being run, or the linked one about to be. */
  const runningGraphs = graphBooks.filter((graph) => graph.id === `graph:${requestedGraph}` || (graph.shown && graph.count === null && !graph.error));
  const filtersDisabled = emptyBook || !canNavigate;
  const editorOpen = creating || editing;
  const detailOpen = !!selected || editorOpen;
  const displayedView = detailOpen ? 'list' : viewMode;
  const createPanel = <aside aria-label="Create contact" className="h-[min(80dvh,48rem)] min-h-0 min-w-0 bg-black lg:h-full">
    <ContactEditor contacts={contacts} books={bookList} defaultBookId={targetBook?.id} saving={saving} error={editorError} onSave={(input) => void handleSave(input)}
      onCancel={() => { setCreating(false); setEditorError(''); }} />
  </aside>;
  return <UserAvatarShapeContext.Provider value={avatarShape}><div className={`h-full bg-black text-white ${importPreview ? 'overflow-hidden' : 'overflow-auto lg:overflow-hidden'}`}
    style={{ backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)', backgroundSize: '26px 26px' }}>
    <ToastContainer toasts={toasts} onRemove={removeToast} />
    <ToastContainer toasts={saveToasts} onRemove={removeSaveToast} compact />
    {!importPreview && <main className="min-h-full bg-black pl-2 sm:pl-3 lg:flex lg:h-full lg:flex-col">
      <AppToolbar title="Contacts" className="-ml-2 pt-1.5 sm:-ml-3">
        <SearchBar label="Search contacts" className="min-w-[200px] flex-1" placeholder="Name, email, phone, location, tag..."
          value={query} disabled={filtersDisabled} onChange={(event) => setQuery(event.target.value)} />
        <SegmentedControl label="Filter contacts" hideLabel keyboardShortcuts value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'All', disabled: filtersDisabled }, { value: 'person', label: 'People', disabled: filtersDisabled },
          { value: 'company', label: 'Organisations', disabled: filtersDisabled },
        ]} />
        <ViewModeControl value={displayedView} disabled={actionsDisabled} onChange={(mode) => {
          setViewMode(mode);
          if (mode === 'grid') closeDetails();
        }} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={actionsDisabled} onClick={() => openImport()} aria-keyshortcuts="I Control+I Meta+I"
            title={`Import a file${bookList.length > 1 && targetBook ? ` into ${targetBook.name}` : ''} (I)`}>
            <HiOutlineArrowDownTray aria-hidden="true" className="h-4 w-4" /> Import <ShortcutKey>I</ShortcutKey>
          </Button>
          <Button disabled={actionsDisabled} onClick={openNew} aria-keyshortcuts="N Control+N Meta+N" title="New contact (N)">
            <HiOutlinePlus aria-hidden="true" /> New contact <ShortcutKey>N</ShortcutKey>
          </Button>
        </div>
      </AppToolbar>
      {error && <div className="rounded-lg bg-black"><Alert tone="danger" title={error} action={<Button size="sm" variant="secondary" disabled={!canNavigate} onClick={() => setReload((value) => value + 1)}>Retry</Button>} /></div>}
      {settingsError && <div className="rounded-lg bg-black"><Alert tone="danger" title={settingsError} action={<Button size="sm" variant="secondary" onClick={() => setReload((value) => value + 1)}>Retry</Button>} /></div>}
      <div className="lg:flex lg:min-h-0 lg:flex-1 lg:gap-3">
      <div className="min-w-0 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      {showWelcome ? <div className={creating ? 'grid items-start gap-6 lg:min-h-0 lg:flex-1 lg:items-stretch lg:gap-0 lg:grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(280px,2fr)_minmax(0,3fr)] lg:[&>aside]:border-l lg:[&>aside]:border-white/10 lg:[&>aside]:pl-5' : ''}>
        <div className="m-5 rounded-lg bg-black"><EmptyState icon={<HiOutlineUserGroup />} className="min-h-[55vh] justify-center"
        title="Your address book starts here" description="Create your first contact or import your existing address book."
        action={<div className="flex flex-wrap justify-center gap-2">
          <Button disabled={actionsDisabled} onClick={openNew}><HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Create contact</Button>
          <Button variant="secondary" disabled={actionsDisabled} onClick={() => openImport()}><HiOutlineArrowDownTray aria-hidden="true" className="h-4 w-4" /> Import contacts</Button>
        </div>} /></div>
        {creating && createPanel}
      </div> : <div className={emptyBook ? 'space-y-4' : `grid items-start lg:min-h-0 lg:flex-1 lg:items-stretch lg:grid-rows-[minmax(0,1fr)] ${detailOpen ? 'lg:grid-cols-[minmax(280px,2fr)_minmax(0,3fr)]' : 'lg:grid-cols-1'}`}>
        {!emptyBook && <section ref={listRef} aria-label="Contact list" className={`flex min-h-0 min-w-0 flex-col gap-3 bg-black lg:h-full ${detailOpen ? 'h-80' : 'h-[min(70dvh,48rem)]'}`}>
          <ContactSelectionBar active={selecting} count={checkedContacts.length} visibleCount={visible.length}
            checkedVisibleCount={visible.filter((contact) => checkedIds.has(contact.id)).length} disabled={actionsDisabled}
            onClear={clearSelection}
            onSelectAll={(checked) => setCheckedIds((previous) => selectVisibleContacts(previous, visible.map((contact) => contact.id), checked))}
            onDelete={() => { setBulkError(''); setBulkDelete(checkedContacts); }}
            onMerge={() => { setBulkError(''); setBulkMerge(checkedContacts); }} />
          {!listPending && runningGraphs.length > 0 && <p role="status" className="flex shrink-0 items-center gap-2 px-1 pt-3 text-xs text-gray-400">
            <span aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-white/15 border-t-violet-300 motion-reduce:animate-none" />
            <span className="truncate">Running {runningGraphs.map((graph) => graph.name).join(', ')}…</span>
          </p>}
          {listPending && (graphsPending || linkPending) ? <LoadingView app={graphApp} className="min-h-0 flex-1" showElapsed
            title={runningGraphs.length > 1 ? `${runningGraphs.length} graphs` : runningGraphs[0]?.name ?? 'Contacts'}
            step={runningGraphs.length > 1 ? 'Running the graphs…' : runningGraphs.length ? 'Running the graph…' : 'Loading contacts…'}>
            {runningGraphs.length === 1 && <Button size="sm" variant="secondary" onClick={() => navigate(`/graph/${encodeURIComponent(runningGraphs[0].graphId)}`)}>
              <HiOutlineArrowTopRightOnSquare aria-hidden="true" className="h-4 w-4" /> Open in Graph
            </Button>}
          </LoadingView> : <ScrollArea inertia={false} label="Contacts" className="flex-1" contentClassName="space-y-2 pr-3">
          {listPending ? <div role="status" aria-label="Loading contacts" className={displayedView === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-2' : 'space-y-1'}>
            {Array.from({ length: 12 }, (_, index) => <Skeleton key={index} className="h-14 w-full" />)}</div> : !error && visible.length === 0 ? <EmptyState icon={<HiOutlineUserGroup />}
            title={graphContacts.length === 0 && shownGraphs.size && !shownBooks.length ? (graphBooks.some((graph) => graph.shown && graph.error) ? 'The graph could not run' : 'This graph produces no contact') : !shownBooks.length ? 'No address book shown' : shownBooks.every((book) => !book.count) ? `${shownBooks.length === 1 ? shownBooks[0].name : 'These address books'} ${shownBooks.length === 1 ? 'is' : 'are'} empty` : 'No results'}
            description={graphContacts.length === 0 && shownGraphs.size && !shownBooks.length ? graphBooks.find((graph) => graph.shown && graph.error)?.error ?? 'Open it in Graph to check its sources and bindings.' : !shownBooks.length ? 'Pick an address book in the file picker at the top (Ctrl+O).' : shownBooks.every((book) => !book.count) ? 'Create a contact, import some, or sync a Graph into it.' : 'Try another filter or search.'}
            action={<Button variant="secondary" disabled={filtersDisabled && !!shownBooks.length}
              onClick={() => { setQuery(''); setFilter('all'); setHiddenBooks(new Set()); }}>{shownBooks.length ? 'Clear filters' : 'Show all books'}</Button>} /> :
            <div className="space-y-2">{sections.map((section) =>
              <ContactSection key={section.initial} initial={section.initial}>
                <div className={displayedView === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-2' : 'space-y-1'}>
                {section.items.map((contact) => <div key={contact.id} className={displayedView === 'grid' ? 'min-w-0 rounded-lg bg-white/[0.03] px-1' : ''}>
                  <UserRow compact={displayedView === 'grid'} disabled={!canNavigate} name={contact.name} photo={contact.photo} kind={contact.kind} subtitle={[contact.jobTitle, contact.company].filter(Boolean).join(' / ') || dimensionSummary(contact) || (displayedView === 'grid' ? contact.emails[0]?.value : undefined)}
                  selected={selectedId === contact.id && !creating} favorite={contact.favorite}
                  checked={checkedIds.has(contact.id)} onCheckedChange={selecting && !isGraphContact(contact) ? (checked) => setCheckedIds((previous) => toggleContactSelection(previous, contact.id, checked)) : undefined}
                  onClick={(event) => {
                    if (!canNavigate) return;
                    if (isSelectionClick(event)) {
                      if (isGraphContact(contact)) return;
                      setCheckedIds((previous) => toggleContactSelection(previous, contact.id, !previous.has(contact.id)));
                    } else selectContact(contact.id);
                  }}>
                    {displayedView === 'list' && (contact.phones[0]?.value || contact.emails[0]?.value) && <span className="w-2/5 min-w-0 text-xs text-gray-400">
                      {contact.phones[0]?.value && <span className="block truncate">{formatPhone(contact.phones[0].value)}</span>}
                      {contact.emails[0]?.value && <span className="block truncate">{contact.emails[0].value}</span>}
                    </span>}
                  </UserRow>
                </div>)}
                </div>
              </ContactSection>
            )}</div>}
          </ScrollArea>}
          {!canNavigate && <p role="status" className="text-xs text-amber-300">Save or cancel your changes before switching contacts.</p>}
        </section>}
        {detailOpen && <div className={`min-w-0 bg-black lg:flex lg:min-h-0 lg:flex-col ${emptyBook ? '' : 'border-t border-white/10 pt-5 lg:self-stretch lg:border-l lg:border-t-0 lg:pl-5 lg:pt-3'} ${editorOpen ? 'h-[min(80dvh,48rem)] lg:h-full' : ''}`}>
          {creating ? createPanel : editing ? <ContactEditor key={selectedId} contact={selected} contacts={contacts} books={selectedRecordKey ? [] : bookList}
            saving={saving} error={editorError} onSave={(input) => void handleSave(input)}
            onCancel={() => { setCreating(false); setEditing(false); setEditorError(''); }} onDelete={() => setDeleteOpen(true)} /> : selected ?
            <ScrollArea inertia={false} label="Contact detail view" className="max-h-[70vh] lg:max-h-none lg:flex-1" contentClassName="pr-3">
              {trail.length > 0 && <nav aria-label="Dimension path" className="mb-3 flex flex-wrap items-center gap-1 text-xs text-white/50">
                <button type="button" onClick={() => { const previous = trail[trail.length - 1]; setTrail(trail.slice(0, -1)); setSelectedId(previous.id); }}
                  className="mr-1 rounded-md border border-white/10 px-2 py-1 text-white/70 hover:bg-white/5 hover:text-white" aria-keyshortcuts="Backspace">← Back</button>
                {trail.map((step, index) => <span key={`${step.id}-${index}`} className="inline-flex items-center gap-1">
                  <button type="button" className="hover:text-white hover:underline" onClick={() => { setTrail(trail.slice(0, index)); setSelectedId(step.id); }}>
                    {graphContact(step.id)?.contact.name ?? '…'}
                  </button>
                  <span className="text-white/30">›</span><span className="text-violet-200/80">{step.label}</span><span className="text-white/30">›</span>
                </span>)}
                <span className="text-white/80">{selected.name}</span>
              </nav>}
              {selectedGraph && <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-violet-300/30 px-2 py-1 text-xs text-violet-200" title="Computed live by this graph: read-only">
                    <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: GRAPH_COLOR }} />{selectedGraph.name} · {selectedRecordKey ? (selectedOverridden ? 'edited locally' : 'editable') : 'read-only'}
                  </span>
                  {selectedRecordKey && selectedOverridden && <Button size="sm" variant="secondary" disabled={saving} title="Drops your local changes and shows this contact as the graph produces it"
                    onClick={() => void handleGraphRecord(() => resetGraphRecord(selectedGraph.graphId, selectedGraph.nodeId, selectedRecordKey), 'Contact reverted to the graph.')}>Revert to graph</Button>}
                  <Button size="sm" variant="secondary" onClick={() => navigate(`/graph/${encodeURIComponent(selectedGraph.graphId)}`)}>Open in Graph</Button>
                  <Button size="sm" disabled={saving} title={`Creates or updates these contacts in ${bookById.get(selectedGraph.bookId ?? '')?.name ?? 'the default book'}`} onClick={() => {
                    setSaving(true);
                    applyGraphOutput(selectedGraph.graphId, selectedGraph.nodeId)
                      .then((result) => {
                        showToast({ title: `${result.created + result.updated} contact(s) synced`, subtitle: `${result.created} new · ${result.updated} updated${result.failed.length ? ` · ${result.failed.length} failed` : ''} into ${bookById.get(result.bookId ?? '')?.name ?? 'an address book'}.`, type: result.failed.length ? 'warning' : 'success' });
                        setReload((value) => value + 1);
                      })
                      .catch((reason: unknown) => showToast({ title: 'Sync failed', subtitle: errorMessage(reason), type: 'error' }))
                      .finally(() => setSaving(false));
                  }}>Sync to {bookById.get(selectedGraph.bookId ?? '')?.name ?? 'address book'}</Button>
              </div>}
              <ContactDetails contact={selected} contacts={allContacts} onSelectContact={setSelectedId} plain showLocationMaps actions={<>
                {!selectedGraph && bookList.length > 1 && bookById.get(selected.bookId) && <span className="inline-flex items-center gap-1.5 rounded-md border border-white/10 px-2 py-1 text-xs text-white/60" title="Address book">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: bookById.get(selected.bookId)!.color }} />{bookById.get(selected.bookId)!.name}
                </span>}
                {!selectedLocked && <Button size="sm" aria-keyshortcuts="E ArrowRight" title="Edit (E / Right arrow)" onClick={openEdit}>Edit <ShortcutKey>E / →</ShortcutKey></Button>}
                <Button size="sm" variant="secondary" onClick={closeDetails} aria-label="Close details" aria-keyshortcuts="Escape" title="Close details (Esc)">
                  <HiOutlineXMark aria-hidden="true" className="h-4 w-4" />
                </Button>
              </>} />
              <GraphDimensions key={selected.id} dimensions={selectedDimensions}
                onOpen={(contact, label) => { setTrail([...trail, { id: selected.id, label }]); setSelectedId(contact.id); }} />
            </ScrollArea> : null}
        </div>}
      </div>}
      </div>
      </div>
    </main>}
    {importing && <ContactImporter contacts={importBook ? contacts.filter((contact) => contact.bookId === importBook.id) : contacts} bookId={importBook?.id} onPreviewReady={() => setImportPreview(true)}
      onCancel={() => { setImporting(false); setImportPreview(false); }} onImported={(items, close = true) => {
      const savedIds = new Set(items.map((item) => item.id));
      setContacts((previous) => [...items, ...previous.filter((item) => !savedIds.has(item.id))]);
      setSelectedId(items[0]?.id ?? null);
      if (close) { setImporting(false); setImportPreview(false); setQuery(''); setFilter('all'); }
      showToast({ title: 'Import complete', subtitle: `${items.length} contact(s) saved after import / merge${bookList.length > 1 && importBook ? ` into ${importBook.name}` : ''}.`, type: 'success' });
    }} />}
    {bookForm && <ContactBookForm book={bookForm.book} books={bookList} onClose={() => setBookForm(null)}
      onSave={async (input) => {
        if (bookForm.book) {
          const updated = await updateContactBook(bookForm.book.id, input);
          setBooks((previous) => previous.map((book) => book.id === updated.id ? updated : book));
        } else {
          const created = await createContactBook(input);
          setBooks((previous) => [...previous, created]);
          showToast({ title: `Address book ${created.name} created`, type: 'success', duration: 2000 });
        }
      }}
      onDelete={async (moveTo) => {
        if (!bookForm.book) return;
        const { moved, deleted } = await deleteContactBook(bookForm.book.id, moveTo);
        const next = new Set(hiddenBooks); next.delete(bookForm.book.id); setHiddenBooks(next);
        setSelectedId(null); setCheckedIds(new Set());
        setReload((value) => value + 1);
        showToast({ title: `Address book ${bookForm.book.name} deleted`, subtitle: moved ? `${moved} contact(s) moved.` : deleted ? `${deleted} contact(s) deleted.` : undefined, type: 'success' });
      }} />}
    <ConfirmDialog open={deleteOpen} title={selectedRecordKey ? 'Remove this contact from the live book?' : 'Delete this contact?'} description={selectedRecordKey ? `${selected?.name ?? ''} will no longer be shown in ${selectedGraph?.name ?? 'this book'}. The graph's source is not changed; turning Read-only back on keeps it hidden.` : `${selected?.name ?? ''} and all associated relationships will be deleted. This cannot be undone.`}
      tone="danger" loading={saving} confirmLabel="Delete" cancelLabel="Cancel" onConfirm={() => void handleDelete()} onCancel={() => { if (!saving) setDeleteOpen(false); }} />
    <ConfirmDialog open={bulkDelete !== null} title={`Delete ${bulkDelete?.length ?? 0} contacts?`}
      description="The selected contacts and their incoming and outgoing relationships will be deleted. This cannot be undone."
      tone="danger" loading={saving} confirmLabel={`Delete ${bulkDelete?.length ?? 0}`} onCancel={() => { if (!saving) setBulkDelete(null); }}
      onConfirm={() => { if (bulkDelete) void runBulk(() => deleteSelectedContacts(bulkDelete)); }}>
      {bulkError && <Alert tone="danger" title={bulkError} />}
    </ConfirmDialog>
    {bulkMerge && <ContactBulkMerge items={bulkMerge.map((contact) => ({ key: contact.id, contact }))} contacts={contacts} busy={saving} error={bulkError} savedContacts
      onClose={() => { if (!saving) setBulkMerge(null); }}
      onConfirm={(key, contact) => void runBulk(() => mergeSelectedContacts(bulkMerge, key, contact), key)} />}
  </div></UserAvatarShapeContext.Provider>;
}
