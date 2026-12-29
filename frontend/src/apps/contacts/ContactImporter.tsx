import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { HiOutlineArrowUpTray, HiOutlineArrowsPointingIn, HiOutlineDocument, HiOutlineMagnifyingGlass, HiOutlineXMark } from 'react-icons/hi2';
import { importContacts, type Contact, type ContactInput } from '../../api/contacts';
import Input from '../../components/Input';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import Modal from '../../ui/Modal';
import ProgressBar from '../../ui/ProgressBar';
import ScrollArea from '../../ui/ScrollArea';
import SearchBar from '../../ui/SearchBar';
import AppToolbar from '../../ui/AppToolbar';
import SegmentedControl from '../../ui/SegmentedControl';
import ShortcutKey from '../../ui/ShortcutKey';
import { UserCell, UserRow } from '../../ui/Users';
import { contactDuplicateKeys, isPossibleDuplicate, maxVcardBytes, type VcardEntry } from './vcard';
import { readVcardFile } from './vcard-file';
import ContactMerge from './ContactMerge';
import { buildImportPlan, removeImportedEntry, removeImportedSelection, removeImportEntries, consolidateImportEntries, type ImportDecision } from './merge';
import ContactEditor from './ContactEditor';
import ContactDetails from './ContactDetails';
import { ContactSection } from './ContactSections';
import { groupByInitial } from './alphabetical';
import { emptyContact } from './contact-validation';
import { groupImportEntries, isDuplicateGroup, matchesContactSearch, prepareGroupMerge, type ImportGroup } from './import-preview';
import useContactShortcut, { isPlainContactShortcut } from './useContactShortcut';
import useContactNavigation from './useContactNavigation';
import ContactSelectionBar from './ContactSelectionBar';
import ContactBulkMerge from './ContactBulkMerge';
import { isSelectionClick, selectVisibleContacts, toggleContactSelection } from './selection';

type PreviewFilter = 'all' | 'selected' | 'duplicates' | 'issues';
type Picker = { kind: 'entry'; index: number } | { kind: 'group'; key: string };
const formatFileSize = (bytes: number): string => {
  const unit = bytes < 1024 ? 0 : Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** unit).toLocaleString('en-GB', { maximumFractionDigits: 2 })} ${['B', 'KB', 'MB', 'GB'][unit]}`;
};
export default function ContactImporter({ contacts, bookId, onImported, onCancel, onPreviewReady }: {
  contacts: Contact[]; bookId?: string; onImported: (contacts: Contact[], close?: boolean) => void; onCancel: () => void; onPreviewReady: () => void;
}) {
  const fileId = useId();
  const [entries, setEntries] = useState<VcardEntry[]>([]);
  const [decisions, setDecisions] = useState<Record<number, ImportDecision>>({});
  const [stage, setStage] = useState<'select' | 'review' | 'review-checked'>('select');
  const [filename, setFilename] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [loadedBytes, setLoadedBytes] = useState(0);
  const [processedContacts, setProcessedContacts] = useState(0);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<'cancel' | 'batch' | 'checked' | 'single' | null>(null);
  const [singleReviewIndex, setSingleReviewIndex] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [query, setQuery] = useState('');
  const [pickerQuery, setPickerQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [mergeMembers, setMergeMembers] = useState<Set<number>>(new Set());
  const [groupTargets, setGroupTargets] = useState<Record<string, string>>({});
  const [checkedIndices, setCheckedIndices] = useState<Set<number>>(new Set());
  const selecting = checkedIndices.size > 0;
  const [bulkDelete, setBulkDelete] = useState<Set<number> | null>(null);
  const [bulkMerge, setBulkMerge] = useState<VcardEntry[] | null>(null);
  const [bulkError, setBulkError] = useState('');
  const readController = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileCancelButton = useRef<HTMLButtonElement>(null);
  const fileCancelRequested = useRef(false);
  const listRef = useRef<HTMLElement>(null);
  const saveInFlight = useRef(false);
  useEffect(() => () => readController.current?.abort(), []);
  useEffect(() => {
    if (entries.length || confirmation) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = fileCancelButton.current?.closest('[role="dialog"]');
      if (!dialog || document.querySelector('[role="alertdialog"]')
        || document.querySelectorAll('[role="dialog"]').length !== 1
        || event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey
        || event.altKey || event.shiftKey || event.key !== 'Escape' || fileCancelRequested.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      fileCancelRequested.current = true;
      readController.current?.abort();
      onCancel();
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [entries.length, confirmation, onCancel]);
  useEffect(() => {
    if (entries.length || reading || confirmation) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const input = fileInput.current;
      const dialog = input?.closest('[role="dialog"]');
      if (!input || !dialog || !event.composedPath().includes(dialog) || !isPlainContactShortcut(event, ['o', 'f'], true)) return;
      event.preventDefault();
      input.click();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [entries.length, reading, confirmation]);
  const busy = reading || saving;
  const locked = busy || editing || bulkDelete !== null || bulkMerge !== null;
  const groups = useMemo(() => groupImportEntries(entries, contacts), [entries, contacts]);
  const duplicateIndices = useMemo(() => new Set(groups.filter(isDuplicateGroup).flatMap((group) => group.entries.map((entry) => entry.index))), [groups]);
  const plan = useMemo(() => buildImportPlan(entries, decisions, contacts), [entries, decisions, contacts]);
  const isSelected = (entry: VcardEntry) => !!entry.parsed && !!decisions[entry.index] && decisions[entry.index].action !== 'skip';
  const hasIssue = (entry: VcardEntry) => !!entry.error || duplicateIndices.has(entry.index) || !!entry.parsed?.warnings.length;
  const selectedCount = entries.filter(isSelected).length;
  const issueCount = entries.filter(hasIssue).length;
  const mergeCount = plan.reviews.length;
  const pendingMerge = Object.values(decisions).some((decision) => decision.action === 'merge');
  const selectedEntry = entries.find((entry) => entry.index === selectedIndex);
  const openEdit = useCallback(() => { setEditing(true); setPicker(null); }, []);
  useContactShortcut('e', !!selectedEntry && !locked && !picker, openEdit);
  useContactShortcut('arrowright', !!selectedEntry && !locked && !picker, openEdit);
  const selectedGroup = groups.find((group) => group.entries.some((entry) => entry.index === selectedIndex));
  const draft = (selectedEntry?.parsed ?? selectedEntry?.draft)?.contact;
  const singlePlan = useMemo(() => buildImportPlan(selectedEntry ? [selectedEntry] : [], decisions, contacts), [selectedEntry, decisions, contacts]);
  const reviewingSingle = singleReviewIndex !== null && singleReviewIndex === selectedIndex;
  const visibleGroups = groups.filter((group) => group.entries.some((entry) => {
    if (previewFilter === 'selected') return isSelected(entry);
    if (previewFilter === 'duplicates') return isDuplicateGroup(group);
    if (previewFilter === 'issues') return hasIssue(entry);
    return true;
  }) && (group.entries.some((entry) => matchesContactSearch((entry.parsed ?? entry.draft)?.contact, query, entry.name))
    || group.existing.some((contact) => matchesContactSearch(contact, query))));
  const sections = groupByInitial(visibleGroups, (group) => group.entries[0].name);
  const visibleEntries = visibleGroups.flatMap((group) => group.entries);
  const checkedEntries = entries.filter((entry) => checkedIndices.has(entry.index));
  const checkedPlan = useMemo(() => buildImportPlan(entries.filter((entry) => checkedIndices.has(entry.index)), decisions, contacts),
    [entries, checkedIndices, decisions, contacts]);
  const checkedError = checkedEntries.find((entry) => !entry.parsed || !decisions[entry.index] || decisions[entry.index].action === 'skip');
  const selectedReview = (reviewingSingle ? singlePlan : stage === 'review-checked' ? checkedPlan : plan).reviews.find((review) => review.index === selectedIndex);
  const selectEntry = useCallback((index: number) => { setSelectedIndex(index); setPicker(null); setSingleReviewIndex(null); }, []);
  useContactNavigation(!locked && !picker && entries.length > 0,
    sections.flatMap((section) => section.items.flatMap((group) => group.entries.map((entry) => entry.index))),
    selectedIndex, listRef, selectEntry);
  const setAction = (index: number, action: ImportDecision['action'], target = '') => {
    setDecisions((previous) => ({ ...previous, [index]: { action, target, choices: {} } }));
    setStage('select'); setError('');
    setSingleReviewIndex(null);
  };
  const openPicker = (next: Picker) => { setPicker(next); setPickerQuery(''); };
  const applyGroupMerge = (group: ImportGroup, members: Set<number>, target = groupTargets[group.key]) => {
    const anchor = group.entries.find((entry) => entry.parsed && members.has(entry.index));
    const destination = target?.startsWith('entry:') ? anchor ? `entry:${anchor.index}` : undefined : target;
    const result = prepareGroupMerge(group, members, decisions, destination);
    if (result.error) { setError(result.error); openPicker({ kind: 'group', key: group.key }); return; }
    setDecisions(result.decisions); setStage('select'); setSingleReviewIndex(null); setError(''); setPicker(null);
  };
  const toggleMember = (group: ImportGroup, index: number, included: boolean) => {
    const next = new Set(mergeMembers);
    if (included) next.add(index); else next.delete(index);
    setMergeMembers(next);
    if (group.entries.some((entry) => decisions[entry.index]?.action === 'merge')) applyGroupMerge(group, next);
    else if (!included) setAction(index, 'create');
  };
  const targetsFor = (entry: VcardEntry) => [
    ...contacts.map((contact) => ({ key: `contact:${contact.id}`, contact, source: 'Existing contact' })),
    ...entries.flatMap((item) => item.index < entry.index && item.parsed && decisions[item.index]?.action === 'create'
      ? [{ key: `entry:${item.index}`, contact: item.parsed.contact, source: 'New contact in this file' }] : []),
  ].map((target) => ({ ...target, matches: !!entry.parsed && isPossibleDuplicate(entry.parsed.contact, [target.contact]) }))
    .sort((a, b) => Number(b.matches) - Number(a.matches) || a.contact.name.localeCompare(b.contact.name, 'en'));
  const pickerGroup = picker?.kind === 'group' ? groups.find((group) => group.key === picker.key) : undefined;
  const pickerEntry = picker?.kind === 'entry' ? entries.find((entry) => entry.index === picker.index) : undefined;
  const groupAnchor = pickerGroup?.entries.find((entry) => entry.parsed && mergeMembers.has(entry.index));
  const pickerTargets = (pickerEntry ? targetsFor(pickerEntry) : [
    ...pickerGroup?.existing.map((contact) => ({ key: `contact:${contact.id}`, contact, source: 'Existing contact', matches: true })) ?? [],
    ...(groupAnchor?.parsed ? [{ key: `entry:${groupAnchor.index}`, contact: groupAnchor.parsed.contact, source: 'Create a new merged contact', matches: true }] : []),
  ]).filter((target) => matchesContactSearch(target.contact, pickerQuery));
  const chooseTarget = (key: string) => {
    setSingleReviewIndex(null);
    if (pickerEntry) setAction(pickerEntry.index, 'merge', key);
    else if (pickerGroup) {
      const result = prepareGroupMerge(pickerGroup, mergeMembers, decisions, key);
      if (result.error) { setError(result.error); return; }
      setDecisions(result.decisions); setGroupTargets((previous) => ({ ...previous, [pickerGroup.key]: key }));
      setStage('select'); setError('');
    }
    setPicker(null);
  };
  const readFile = async (file: File) => {
    const controller = new AbortController();
    readController.current = controller;
    setError(''); setFilename(file.name); setFileSize(file.size); setLoadedBytes(0); setProcessedContacts(0); setReading(true);
    try {
      if (!/\.vcf$/i.test(file.name)) throw new Error('Unsupported file type. Supported files: .vcf.');
      if (file.size > maxVcardBytes) throw new Error('The file exceeds 1 GB. Export your address book in smaller batches.');
      const parsed = await readVcardFile(file, controller.signal, (loaded, count) => {
        setLoadedBytes(loaded); setProcessedContacts(count);
      });
      const seen = new Set(contacts.flatMap(contactDuplicateKeys));
      const initial: Record<number, ImportDecision> = {};
      for (const entry of parsed) if (entry.parsed) {
        const keys = contactDuplicateKeys(entry.parsed.contact);
        initial[entry.index] = { action: keys.some((key) => seen.has(key)) ? 'skip' : 'create', target: '', choices: {} };
        keys.forEach((key) => seen.add(key));
      }
      setEntries(parsed); setDecisions(initial); setSelectedIndex(parsed[0]?.index ?? null);
      setMergeMembers(new Set(parsed.filter((entry) => entry.parsed).map((entry) => entry.index)));
      if (parsed.length) onPreviewReady();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'The file could not be read.');
    } finally { if (!controller.signal.aborted) setReading(false); }
  };
  const saveEdited = (contact: ContactInput) => {
    if (!selectedEntry) return;
    setEntries((previous) => previous.map((entry) => entry.index === selectedEntry.index
      ? { index: entry.index, name: contact.name, parsed: { contact, warnings: (entry.parsed ?? entry.draft)?.warnings ?? [] } } : entry));
    if (!selectedEntry.parsed) {
      setAction(selectedEntry.index, isPossibleDuplicate(contact, [
        ...contacts, ...entries.flatMap((entry) => entry.index < selectedEntry.index && entry.parsed ? [entry.parsed.contact] : []),
      ]) ? 'skip' : 'create');
      setMergeMembers((previous) => new Set([...previous, selectedEntry.index]));
    }
    setEditing(false); setStage('select'); setSingleReviewIndex(null); setError('');
  };
  const requestImport = () => {
    if (saveInFlight.current || locked || confirmation) return;
    setSingleReviewIndex(null);
    if (pendingMerge && stage !== 'review' && plan.reviews.length) {
      setStage('review'); setSelectedIndex(plan.reviews[0]?.index ?? selectedIndex); setPicker(null); return;
    }
    if (plan.errors.length || !selectedCount) { setError(plan.errors[0] ?? 'Select at least one contact.'); return; }
    setConfirmation('batch');
  };
  const submit = async () => {
    if (saveInFlight.current || locked) return;
    if (plan.errors.length || !selectedCount) { setConfirmation(null); setError(plan.errors[0] ?? 'Select at least one contact.'); return; }
    saveInFlight.current = true; setSaving(true); setError('');
    try { onImported(await importContacts(plan.creates, plan.merges, bookId)); }
    catch (reason) {
      setError(`${reason instanceof Error ? reason.message : 'Import failed.'} If the connection was interrupted, close this preview and reload your address book to check before trying again.`);
    } finally { saveInFlight.current = false; setSaving(false); setConfirmation(null); }
  };
  const requestCheckedImport = () => {
    if (saveInFlight.current || locked || confirmation || !checkedEntries.length) return;
    setSingleReviewIndex(null);
    if (checkedError) {
      setError(`${checkedError.name}: repair the contact or choose Create or Merge before importing the selection.`);
      setSelectedIndex(checkedError.index); setStage('select'); setPicker(null); return;
    }
    if (checkedPlan.errors.length) { setError(checkedPlan.errors[0]); return; }
    setError('');
    if (checkedPlan.reviews.length && stage !== 'review-checked') {
      setStage('review-checked'); setSelectedIndex(checkedPlan.reviews[0].index); setPicker(null); return;
    }
    setConfirmation('checked');
  };
  const submitChecked = async () => {
    if (saveInFlight.current || locked || !checkedEntries.length || checkedError || checkedPlan.errors.length) return;
    saveInFlight.current = true; setSaving(true); setError('');
    try {
      const imported = await importContacts(checkedPlan.creates, checkedPlan.merges, bookId);
      const remaining = removeImportedSelection(entries, decisions, checkedIndices, imported, checkedPlan.creates.length, checkedPlan.merges.length);
      setEntries(remaining.entries); setDecisions(remaining.decisions);
      setCheckedIndices(new Set());
      setMergeMembers((previous) => new Set([...previous].filter((index) => !checkedIndices.has(index))));
      setGroupTargets((previous) => Object.fromEntries(Object.entries(previous).map(([key, target]) =>
        [key, remaining.targets.get(target) ?? target])));
      if (selectedIndex !== null && checkedIndices.has(selectedIndex)) setSelectedIndex(remaining.entries[0]?.index ?? null);
      setSingleReviewIndex(null); setStage('select'); setPicker(null);
      onImported(imported, remaining.entries.length === 0);
    } catch (reason) {
      setError(`${reason instanceof Error ? reason.message : 'Import failed.'} If the connection was interrupted, close this preview and reload your address book to check before trying again.`);
    } finally { saveInFlight.current = false; setSaving(false); setConfirmation(null); }
  };
  const canImportSingle = !!selectedEntry?.parsed && !locked && !picker
    && singlePlan.errors.length === 0 && singlePlan.creates.length + singlePlan.merges.length === 1;
  const requestSingleImport = () => {
    if (!canImportSingle || saveInFlight.current || !selectedEntry || confirmation) return;
    if (singlePlan.reviews.length && !reviewingSingle) {
      setSingleReviewIndex(selectedEntry.index); setStage('select'); setError(''); return;
    }
    setConfirmation('single');
  };
  const submitSingle = async () => {
    if (!canImportSingle || saveInFlight.current || !selectedEntry) return;
    saveInFlight.current = true; setSaving(true); setError('');
    try {
      const imported = await importContacts(singlePlan.creates, singlePlan.merges, bookId);
      if (imported.length !== 1) throw new Error('The server did not return the imported contact.');
      const remaining = removeImportedEntry(entries, decisions, selectedEntry.index, imported[0]);
      setEntries(remaining.entries); setDecisions(remaining.decisions);
      setCheckedIndices((previous) => toggleContactSelection(previous, selectedEntry.index, false));
      setMergeMembers((previous) => new Set([...previous].filter((index) => index !== selectedEntry.index)));
      setGroupTargets((previous) => Object.fromEntries(Object.entries(previous).map(([key, target]) =>
        [key, target === `entry:${selectedEntry.index}` ? `contact:${imported[0].id}` : target])));
      const order = sections.flatMap((section) => section.items.flatMap((group) => group.entries.map((entry) => entry.index)));
      const position = order.indexOf(selectedEntry.index);
      setSelectedIndex(order[position + 1] ?? order[position - 1] ?? remaining.entries[0]?.index ?? null);
      setSingleReviewIndex(null); setStage('select'); setPicker(null);
      onImported(imported, remaining.entries.length === 0);
    } catch (reason) {
      setError(`${reason instanceof Error ? reason.message : 'Import failed.'} If the connection was interrupted, close this preview and reload your address book to check before trying again.`);
    } finally { saveInFlight.current = false; setSaving(false); setConfirmation(null); }
  };
  const requestCancel = useCallback(() => {
    if (!editing && !saving && !saveInFlight.current) setConfirmation('cancel');
  }, [editing, saving]);
  const canImportBatch = !locked && !reviewingSingle && !!selectedCount
    && !(plan.errors.length > 0 && (stage === 'review' || !mergeCount));
  useContactShortcut('i', canImportSingle && !confirmation, requestSingleImport, true);
  useEffect(() => {
    if (!entries.length || locked || confirmation) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey
        || event.altKey || event.shiftKey || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); requestCancel();
      } else if (isPlainContactShortcut(event, ['enter'], false, false, true)
        && !event.composedPath().some((target) => target instanceof Element && target.matches('button, a, [role="button"]')
          && !(target.matches('button[aria-pressed]') && listRef.current?.contains(target)))) {
        if (stage === 'review-checked' ? !checkedEntries.length || !!picker : !canImportBatch && !(reviewingSingle && canImportSingle)) return;
        event.preventDefault(); event.stopPropagation();
        if (reviewingSingle) requestSingleImport(); else if (stage === 'review-checked') requestCheckedImport(); else requestImport();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });
  const confirmAction = () => {
    if (saveInFlight.current || saving) return;
    if (confirmation === 'cancel') { readController.current?.abort(); onCancel(); }
    else if (confirmation === 'single') void submitSingle();
    else if (confirmation === 'checked') void submitChecked();
    else if (confirmation === 'batch') void submit();
  };
  const confirmationModal = <div onKeyDown={(event) => {
    if (!confirmation || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || event.ctrlKey || event.metaKey
      || event.altKey || event.shiftKey || event.key !== 'Enter') return;
    event.preventDefault(); event.stopPropagation(); confirmAction();
  }}>
    <Modal open={confirmation !== null} title={confirmation === 'cancel' ? 'Cancel import?' : 'Confirm import'}
      size="sm" compact busy={saving} onClose={() => { if (!saving) setConfirmation(null); }}>
      <p className="text-sm text-neutral-300">{confirmation === 'cancel'
        ? reading ? 'Stop reading this file? No remaining contacts will be imported.'
          : entries.length ? `${entries.length} remaining contact(s) will not be imported. Contacts already imported will be kept.`
            : 'Close file selection without importing any contacts?'
        : confirmation === 'single' ? `Import ${selectedEntry?.name ?? 'this contact'}${singlePlan.merges.length ? ' into the selected contact' : ''}? The other contacts will remain in the preview.`
          : confirmation === 'checked' ? `Import ${checkedEntries.length} selected profile(s): ${checkedPlan.creates.length} new contact(s) and ${checkedPlan.merges.length} existing contact(s) updated? The other contacts will remain in the preview.`
          : `Import ${plan.creates.length} new contact(s) and update ${plan.merges.length} existing contact(s)?`}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={saving} aria-keyshortcuts="Escape" onClick={() => setConfirmation(null)}>
          {confirmation === 'cancel' ? 'Continue import' : 'Back'} <ShortcutKey>Esc</ShortcutKey>
        </Button>
        <Button variant={confirmation === 'cancel' ? 'destructive' : 'primary'} loading={saving} aria-keyshortcuts="Enter" onClick={confirmAction}>
          {confirmation === 'cancel' ? 'Cancel import' : 'Import'} <ShortcutKey>Enter</ShortcutKey>
        </Button>
      </div>
    </Modal>
  </div>;
  const deleteChecked = () => {
    if (!bulkDelete) return;
    try {
      const remaining = removeImportEntries(entries, decisions, bulkDelete);
      setEntries(remaining.entries); setDecisions(remaining.decisions);
      setCheckedIndices(new Set()); setBulkDelete(null); setBulkError('');
      setMergeMembers((previous) => new Set([...previous].filter((index) => !bulkDelete.has(index))));
      if (selectedIndex !== null && bulkDelete.has(selectedIndex)) setSelectedIndex(remaining.entries[0]?.index ?? null);
      setPicker(null); setStage('select'); setSingleReviewIndex(null);
      if (!remaining.entries.length) onCancel();
    } catch (reason) { setBulkError(reason instanceof Error ? reason.message : 'The selected drafts could not be removed.'); }
  };
  const mergeChecked = (key: string, contact: ContactInput) => {
    if (!bulkMerge) return;
    try {
      const members = new Set(bulkMerge.map((entry) => entry.index));
      const merged = consolidateImportEntries(entries, decisions, members, Number(key), contact);
      setEntries(merged.entries); setDecisions(merged.decisions); setSelectedIndex(merged.index);
      setMergeMembers((previous) => new Set([...previous].filter((index) => !members.has(index)).concat(merged.index)));
      setGroupTargets((previous) => Object.fromEntries(Object.entries(previous).map(([group, target]) =>
        [group, [...members].some((index) => target === `entry:${index}`) ? `entry:${merged.index}` : target])));
      setCheckedIndices(new Set()); setBulkMerge(null); setBulkError('');
      setPicker(null); setStage('select'); setSingleReviewIndex(null);
    } catch (reason) { setBulkError(reason instanceof Error ? reason.message : 'The selected drafts could not be merged.'); }
  };
  const bulkDialogs = <>
    <Modal open={bulkDelete !== null} title={`Delete ${bulkDelete?.size ?? 0} import drafts?`} size="sm" compact onClose={() => setBulkDelete(null)}>
      <p className="text-sm text-neutral-300">Remove these profiles from the preview? Existing saved contacts will not be deleted.</p>
      {bulkError && <Alert tone="danger" title={bulkError} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => setBulkDelete(null)}>Cancel</Button>
        <Button variant="destructive" onClick={deleteChecked}>Delete {bulkDelete?.size ?? 0}</Button>
      </div>
    </Modal>
    {bulkMerge && <ContactBulkMerge items={bulkMerge.flatMap((entry) => entry.parsed ? [{ key: String(entry.index), contact: entry.parsed.contact }] : [])}
      contacts={contacts} busy={false} error={bulkError} savedContacts={false} onClose={() => setBulkMerge(null)} onConfirm={mergeChecked} />}
  </>;
  if (!entries.length) return <>{confirmationModal}<Modal open={!confirmation} title="Import contacts" size="sm" compact onClose={requestCancel}
    headerContent={filename && <span className="inline-flex max-w-full min-w-0 items-center gap-2 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-xs text-neutral-300" title={filename}>
      <HiOutlineDocument aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="min-w-0 truncate">{filename}</span>
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-white/20" />
      <span className="shrink-0">{formatFileSize(fileSize)}</span>
    </span>}>
    {!reading && <div onDragOver={(event) => {
      event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragActive(true);
    }} onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragActive(false);
    }} onDrop={(event) => {
      event.preventDefault(); setDragActive(false);
      if (event.dataTransfer.files.length !== 1) { setError('Drop one file at a time.'); return; }
      void readFile(event.dataTransfer.files[0]);
    }}>
      <input ref={fileInput} id={fileId} type="file" accept=".vcf,text/vcard,text/x-vcard" aria-label="Choose a file" aria-keyshortcuts="O F" aria-describedby={`${fileId}-formats`} className="peer sr-only"
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void readFile(file); }} />
      <label htmlFor={fileId} className={`flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed px-4 py-7 text-center transition peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-white ${
        dragActive ? 'border-white/60 bg-white/10' : 'border-white/20 hover:border-white/40 hover:bg-white/5'
      }`}>
        <HiOutlineArrowUpTray aria-hidden="true" className="mb-2 h-6 w-6 text-neutral-400" />
        <span className="text-sm text-neutral-100">Drop a file here</span><span className="text-xs text-neutral-500">or click to browse <ShortcutKey>O / F</ShortcutKey></span>
        <span id={`${fileId}-formats`} className="mt-3 text-xs text-neutral-500">Supported files: .vcf / Up to 1 GB / 1,000 contacts</span>
      </label>
    </div>}
    {reading && <div role="status" className="py-1">
      <ProgressBar size="sm" tone="neutral" label={loadedBytes === fileSize && fileSize > 0 ? 'Processing contacts...' : 'Reading file...'}
        value={loadedBytes} max={fileSize || 1}
        detail={<span className="text-neutral-300/90">{fileSize ? Math.floor(loadedBytes / fileSize * 100) : 0}% / {processedContacts} contact(s)</span>} />
    </div>}
    {error && <Alert tone="danger" title="Import interrupted">{error}</Alert>}
    <div className="flex justify-end"><Button ref={fileCancelButton} variant="secondary" onClick={requestCancel} aria-keyshortcuts="Escape" title="Cancel (Esc)">Cancel <ShortcutKey>Esc</ShortcutKey></Button></div>
  </Modal></>;
  return <>{confirmationModal}{bulkDialogs}<main aria-label="Contact import workspace" className="flex h-full flex-col gap-4 overflow-auto px-4 pb-3 pt-1.5 sm:px-6 lg:overflow-hidden">
    <AppToolbar title="Import contacts" className="-mx-4 sm:-mx-6">
        <SearchBar label="Search imported contacts" className="min-w-48 flex-1" autoFocus
          placeholder="Search name, email, phone, city..." value={query} disabled={locked} onChange={(event) => setQuery(event.target.value)} />
        <SegmentedControl label="Filter import preview" hideLabel keyboardShortcuts value={previewFilter} onChange={setPreviewFilter} options={[
          { value: 'all', label: `${entries.length} contacts`, disabled: locked },
          { value: 'selected', label: `${selectedCount} to import`, disabled: locked },
          { value: 'duplicates', label: `${duplicateIndices.size} duplicates`, disabled: locked },
          { value: 'issues', label: `${issueCount} issues`, disabled: locked },
        ]} />
    </AppToolbar>
    <div className={`grid flex-1 gap-4 lg:min-h-0 lg:gap-0 ${picker ? 'lg:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)] xl:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)_minmax(220px,1fr)]' : 'lg:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]'}`}>
      <section ref={listRef} aria-label="Contacts to import" className="flex min-h-0 min-w-0 flex-col bg-black lg:pr-4">
        <ContactSelectionBar active={selecting} count={checkedEntries.length} visibleCount={visibleEntries.length}
          checkedVisibleCount={visibleEntries.filter((entry) => checkedIndices.has(entry.index)).length} disabled={locked}
          canMerge={checkedEntries.every((entry) => entry.parsed)}
          onClear={() => { setStage('select'); setError(''); setCheckedIndices(new Set()); }}
          onSelectAll={(checked) => { setStage('select'); setError(''); setCheckedIndices((previous) => selectVisibleContacts(previous, visibleEntries.map((entry) => entry.index), checked)); }}
          onDelete={() => { setBulkError(''); setBulkDelete(new Set(checkedEntries.map((entry) => entry.index))); }}
          onMerge={() => { setBulkError(''); setBulkMerge(checkedEntries); }} />
        <ScrollArea inertia={false} label="Import preview" className="h-72 lg:h-full" contentClassName="space-y-3 py-2 pr-3">
          {!visibleGroups.length && <EmptyState icon={<HiOutlineMagnifyingGlass className="h-5 w-5" />}
            title="No matching contacts" description="Try another search or clear your filters to see all imported contacts."
            action={<Button variant="secondary" disabled={locked} onClick={() => { setQuery(''); setPreviewFilter('all'); }}>Clear filters</Button>} />}
          {sections.map((section) => <ContactSection key={section.initial} initial={section.initial}>
          {section.items.map((group) => {
            const groupChecked = group.entries.filter((entry) => checkedIndices.has(entry.index));
            return <div key={group.key} role={isDuplicateGroup(group) ? 'group' : undefined}
            aria-label={isDuplicateGroup(group) ? `Possible duplicates: ${group.entries[0].name}` : undefined}
            className={isDuplicateGroup(group) ? 'space-y-1 rounded-md border border-white/15 bg-zinc-950 p-1 shadow-md shadow-black/40' : ''}>
            {isDuplicateGroup(group) && <div className="flex items-center justify-between gap-2 px-2 py-1">
              <span className="min-w-0 text-xs text-neutral-500">Duplicates / {group.entries.length} imported</span>
              {groupChecked.length !== 1 && <Button className="shrink-0" size="sm" disabled={locked || (!groupChecked.length && !group.entries.some((entry) => mergeMembers.has(entry.index)))}
                onClick={() => {
                  if (groupChecked.length >= 2) { setBulkError(''); setBulkMerge(groupChecked); }
                  else applyGroupMerge(group, mergeMembers);
                }}><HiOutlineArrowsPointingIn aria-hidden="true" className="h-4 w-4" />
                {groupChecked.length >= 2 ? `Merge ${groupChecked.length}` : 'Merge group'}</Button>}
            </div>}
            {group.entries.map((entry) => <div key={entry.index} className="flex items-center gap-1">
              <UserRow name={entry.name} photo={(entry.parsed ?? entry.draft)?.contact.photo} kind={(entry.parsed ?? entry.draft)?.contact.kind ?? 'person'}
                subtitle={entry.error ? 'Needs correction' : (entry.parsed?.contact.emails[0]?.value || entry.parsed?.contact.phones[0]?.value)}
                checked={checkedIndices.has(entry.index)}
                onCheckedChange={selecting ? (checked) => { setStage('select'); setError(''); setCheckedIndices((previous) => toggleContactSelection(previous, entry.index, checked)); } : undefined}
                selected={entry.index === selectedIndex} disabled={locked} onClick={(event) => {
                  if (!isSelectionClick(event)) { selectEntry(entry.index); return; }
                  setStage('select'); setError('');
                  setCheckedIndices((previous) => toggleContactSelection(previous, entry.index, !previous.has(entry.index)));
                }}>
                <span className={`shrink-0 text-[10px] ${entry.error ? 'text-red-300' : 'text-neutral-500'}`}>
                  {entry.error ? 'Issue' : decisions[entry.index]?.action === 'merge' ? 'Merge' : decisions[entry.index]?.action === 'create' ? 'New' : 'Skip'}
                  {entry.parsed?.warnings.length ? ' !' : ''}
                </span>
              </UserRow>
            </div>)}
            {group.existing.map((contact) => <div key={contact.id} className="mx-2 flex min-w-0 items-center gap-2 border-t border-white/10 py-2">
              <div className="min-w-0 flex-1"><UserCell name={contact.name} photo={contact.photo} kind={contact.kind} subtitle={contact.emails[0]?.value} /></div>
              <span className="text-[10px] text-neutral-500">Existing</span>
            </div>)}
          </div>;
          })}
          </ContactSection>)}
        </ScrollArea>
      </section>
      <section aria-label="Import contact details" className={`flex min-h-0 min-w-0 flex-col border-t border-white/10 bg-black pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0 ${picker ? 'xl:pr-4' : ''}`}>
        {selectedEntry && editing ? <div className="flex h-[min(80dvh,48rem)] min-h-0 flex-col gap-3 lg:h-full">
            {!draft && <Alert tone="warning" title="This vCard could not be decoded. Enter a replacement manually; the original fields could not be recovered." />}
            <div className="min-h-0 flex-1">
              <ContactEditor key={selectedEntry.index} contact={draft ?? emptyContact()} contacts={contacts} saving={false} error="" onSave={saveEdited} onCancel={() => setEditing(false)} />
            </div>
          </div> : <ScrollArea inertia={false} label="Selected import contact" className="max-h-[75vh] lg:h-full lg:max-h-none" contentClassName="space-y-3 pr-3">
          {selectedEntry ? <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl label={`Action for ${selectedEntry.name}`} hideLabel
                  value={decisions[selectedEntry.index]?.action ?? 'skip'} options={[
                    { value: 'skip', label: 'Skip', disabled: busy || !selectedEntry.parsed },
                    { value: 'create', label: 'Create', disabled: busy || !selectedEntry.parsed },
                    { value: 'merge', label: 'Merge', disabled: busy || !selectedEntry.parsed },
                  ]} onChange={(action) => {
                    if (action === 'create' && selectedGroup && isDuplicateGroup(selectedGroup)) toggleMember(selectedGroup, selectedEntry.index, false);
                    else {
                      setAction(selectedEntry.index, action);
                      setMergeMembers((previous) => {
                        const next = new Set(previous);
                        if (action === 'merge') next.add(selectedEntry.index); else next.delete(selectedEntry.index);
                        return next;
                      });
                    }
                    if (action === 'merge') openPicker({ kind: 'entry', index: selectedEntry.index }); else setPicker(null);
                  }} />
              <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!canImportSingle} loading={saving} onClick={requestSingleImport}
                aria-keyshortcuts={reviewingSingle ? 'I Enter' : 'I'} title="Import this contact (I)">
                <HiOutlineArrowUpTray aria-hidden="true" className="h-4 w-4" />
                {reviewingSingle ? 'Confirm import' : singlePlan.reviews.length ? 'Review & import' : 'Import contact'} <ShortcutKey>{reviewingSingle ? 'I / Enter' : 'I'}</ShortcutKey>
              </Button>
              <Button size="sm" disabled={busy} onClick={openEdit} aria-keyshortcuts="E ArrowRight" title={draft ? 'Edit (E / Right arrow)' : 'Create replacement (E / Right arrow)'}>
                {draft ? 'Edit' : 'Create replacement'} <ShortcutKey>E / →</ShortcutKey>
              </Button>
              </div>
            </div>
            {decisions[selectedEntry.index]?.target.startsWith('entry:') && <p className="text-xs text-neutral-400">
              Import the target contact first to merge this contact individually, or choose an existing contact.
            </p>}
            {selectedGroup && isDuplicateGroup(selectedGroup) && <div className="flex flex-wrap items-center justify-between gap-2 border-y border-white/10 py-2">
              <p className="max-w-sm text-xs text-neutral-500">Choose group members to merge. Unchecked profiles stay separate.</p>
              <Button size="sm" variant="secondary" disabled={busy || !selectedEntry.parsed}
                onClick={() => toggleMember(selectedGroup, selectedEntry.index, !mergeMembers.has(selectedEntry.index))}>
                {mergeMembers.has(selectedEntry.index) ? 'Keep separate' : 'Include in merge'}
              </Button>
            </div>}
            {decisions[selectedEntry.index]?.action === 'merge' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => openPicker({ kind: 'entry', index: selectedEntry.index })}>
              {decisions[selectedEntry.index].target ? `Merge into ${targetsFor(selectedEntry).find((target) => target.key === decisions[selectedEntry.index].target)?.contact.name ?? 'unavailable target'} / Change` : 'Choose merge target'}
            </Button>}
            {selectedEntry.error && <Alert tone="danger" title={selectedEntry.error} />}
            {!!selectedEntry.parsed?.warnings.length && <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300/15 bg-amber-300/5 p-3">
              <ul aria-label={`Warnings for ${selectedEntry.name}`} className="min-w-0 flex-1 space-y-1 break-words text-xs text-amber-200/80">
                {selectedEntry.parsed.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setEntries((previous) => previous.map((entry) =>
                entry.index === selectedEntry.index && entry.parsed ? { ...entry, parsed: { ...entry.parsed, warnings: [] } } : entry))}>Mark warnings reviewed</Button>
            </div>}
            {(stage !== 'select' || reviewingSingle) && selectedReview ? <section aria-label="Merge comparison" className="border-t border-white/10 pt-3">
              <h2 className="mb-3 text-sm font-medium">{selectedReview.incoming.name} into {selectedReview.before.name}</h2>
              <fieldset disabled={saving}><ContactMerge existing={selectedReview.before} incoming={selectedReview.incoming} result={selectedReview.after}
                choices={decisions[selectedReview.index].choices} onChange={(choices) => setDecisions((previous) => ({
                  ...previous, [selectedReview.index]: { ...previous[selectedReview.index], choices },
                }))} /></fieldset>
            </section> : draft && <ContactDetails contact={draft} contacts={contacts} />}
          </> : <EmptyState title="Select a contact" description="Review or edit an imported profile." />}
        </ScrollArea>}
      </section>
      {picker && <aside aria-label="Merge target picker" className="flex min-h-0 min-w-0 flex-col border-t border-white/10 bg-black pt-4 lg:col-span-2 lg:mt-4 xl:col-span-1 xl:mt-0 xl:border-l xl:border-t-0 xl:pl-4 xl:pt-0">
        <div className="space-y-2 border-b border-white/10 pb-3">
          <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-medium">Choose merge target</h2>
            <Button size="sm" variant="secondary" aria-label="Close merge target picker" onClick={() => setPicker(null)}><HiOutlineXMark /></Button>
          </div>
          <label><span className="sr-only">Search merge targets</span><Input type="search" placeholder="Search contacts..." value={pickerQuery} onChange={(event) => setPickerQuery(event.target.value)} /></label>
        </div>
        <ScrollArea inertia={false} label="Merge targets" className="h-64 xl:h-full" contentClassName="space-y-1 py-2 pr-3">
          {!pickerTargets.length && <p className="p-3 text-xs text-neutral-500">No eligible contacts. Only existing profiles and earlier new contacts can receive a merge.</p>}
          {pickerTargets.map((target) => <UserRow key={target.key} name={target.contact.name} photo={target.contact.photo} kind={target.contact.kind}
            subtitle={`${target.matches ? 'Possible match / ' : ''}${target.source}`} disabled={busy} onClick={() => chooseTarget(target.key)} />)}
        </ScrollArea>
      </aside>}
    </div>
    <footer className="shrink-0 space-y-2 border-t border-white/10 bg-black pt-3">
      {(error || (stage !== 'review-checked' && plan.errors.length > 0)) && <Alert tone="danger" title={error || plan.errors[0]} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-neutral-500">{plan.creates.length} new / {plan.merges.length} existing updated / {mergeCount} merges. Save only on confirmation.</p>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <span className="flex min-w-0 items-center gap-2 pr-2 text-xs text-neutral-500" title={filename}>
            <span className="max-w-60 truncate">{filename}</span><span className="shrink-0">/ {formatFileSize(fileSize)}</span>
          </span>
          {(stage !== 'select' || reviewingSingle) && <Button variant="secondary" disabled={locked} onClick={() => { setStage('select'); setSingleReviewIndex(null); }}>Back to profiles</Button>}
          <Button variant="secondary" disabled={locked} onClick={requestCancel} aria-keyshortcuts="Escape" title="Cancel import (Esc)">Cancel import <ShortcutKey>Esc</ShortcutKey></Button>
          {checkedEntries.length > 0 && <Button variant="secondary" disabled={locked || !!picker} loading={saving} onClick={requestCheckedImport}>
            {stage === 'review-checked' ? 'Confirm selected import' : `Import ${checkedEntries.length} selected`}
          </Button>}
          <Button loading={saving} disabled={!canImportBatch} onClick={requestImport} aria-keyshortcuts="Enter" title="Import (Enter)">
            {pendingMerge ? stage === 'review' ? 'Confirm import' : 'Review merges' : `Import ${selectedCount} contacts`}
            <ShortcutKey>Enter</ShortcutKey>
          </Button>
        </div>
      </div>
    </footer>
  </main></>;
}
