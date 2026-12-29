import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  HiOutlineArrowDownTray, HiOutlineArrowUpTray, HiOutlineArrowUturnLeft, HiOutlineArrowUturnRight, HiOutlineCheck, HiOutlineClipboard,
  HiOutlineCog6Tooth, HiOutlineDocumentDuplicate, HiOutlinePencilSquare, HiOutlinePlus, HiOutlineTableCells, HiOutlineTrash, HiOutlineViewColumns, HiOutlineXMark,
} from "react-icons/hi2";
import { fetchConnections, type ConnectionsResponse } from "../../../api/connections";
import { ApiError } from "../../../api/http";
import { downloadInterfaceFile, fetchInterfaceFiles, saveInterfaceFile, saveInterfaceFileToDisk, type InterfaceFile } from "../../../api/upload";
import { useAppHeader } from "../../../components/Header/appHeader";
import Alert from "../../../ui/Alert";
import AppToolbar from "../../../ui/AppToolbar";
import Button from "../../../ui/Button";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import EmptyState from "../../../ui/EmptyState";
import IconButton from "../../../ui/IconButton";
import ProgressBar from "../../../ui/ProgressBar";
import SearchBar from "../../../ui/SearchBar";
import Skeleton from "../../../ui/Skeleton";
import { copyText } from "../../../ui/clipboard";
import { pushRecentFile } from "../../../ui/filePickerRecent";
import { useToaster } from "../../../ui/toaster-context";
import { useContextMenu } from "../../../ui/useContextMenu";
import { RECENT_SOURCES_KEY } from "../components/TableHome";
import type { SortDirection } from "../components/types";
import { columnLetter, lockOf, newRow, parseCsv, readCsv, setCells, toCsv, type CellEdit, type Sheet, type SheetRow } from "./document";
import SheetGrid, { type GridPosition } from "./SheetGrid";
import { connectionPickerItems, filePickerItems, SOURCE_SECTIONS } from "./sourcePicker";
import { drafts, fileIdOf, fileKey, filePath, isCsv, formatSize, HEAVY_FILE_SIZE, isTableFile, MAX_EDITABLE_SIZE, useTableFiles, type Draft } from "./tableFiles";
import { useTableFileMenu } from "./useTableFileMenu";
import LargeImportDialog from "./LargeImportDialog";
import { createXlsx, readWorkbook, writeWorkbook } from "./workbook";

const UNDO_LIMIT = 100;
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DELIMITER_NAMES: Record<string, string> = { ",": "Comma", ";": "Semicolon", "\t": "Tab", "|": "Pipe" };
const NAV_CLASS = "border-white/10 bg-white/5 text-gray-300 enabled:hover:bg-white/10 enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40";
const NO_CONNECTIONS: ConnectionsResponse = { db: [], ssh: [] };
const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const toNumber = (text: string) => (/^-?\d+(?:[.,]\d+)?$/.test(text) ? Number(text.replace(",", ".")) : NaN);

/** What opening the file is at; `value` (0 to 1) is null when it can't be measured. */
type Opening = { step: string; value: number | null; detail?: string };
const OPENING: Opening = { step: "Opening file...", value: null };
/** Progress arrives with every network packet: drawing it this often is enough. */
const PROGRESS_INTERVAL_MS = 100;

const message = (error: unknown) => (error instanceof Error ? error.message : undefined);

function download(content: BlobPart, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Editor of a CSV file or an Excel workbook. Nothing is written until Save. */
export default function FilePage({ fileId }: { fileId: string }) {
  const navigate = useNavigate();
  const toaster = useToaster();
  const tableFiles = useTableFiles(navigate);
  const { files, reload: reloadFiles, importFile } = tableFiles;
  const { openAt, menu } = useContextMenu("Cell actions");
  const [connections, setConnections] = useState(NO_CONNECTIONS);
  const [state, setState] = useState<Draft | null>(() => drafts.get(fileId) ?? null);
  const [error, setError] = useState("");
  /** A file too heavy to open without asking. */
  const [heavy, setHeavy] = useState<InterfaceFile | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [hasHeader, setHasHeader] = useState(true);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ column: number; direction: SortDirection } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [confirm, setConfirm] = useState<"discard" | null>(null);
  const { menuFor: fileMenuFor, dialogs: fileDialogs, rename: askRename, remove: askDelete } = useTableFileMenu({
    reload: reloadFiles,
    onRenamed: (id, name) => { if (id === fileId) setState((previous) => previous && { ...previous, file: { ...previous.file, name } }); },
    onDeleted: (id) => { if (id === fileId) { setState(null); close(); } },
  });

  const [opening, setOpening] = useState(OPENING);

  /** Only the last load counts: an earlier one ending late would replace edits made meanwhile. */
  const loadRef = useRef<AbortController | null>(null);
  const load = useCallback(async (allowHeavy = false) => {
    loadRef.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    loadRef.current = controller;
    let drawnAt = 0;
    const report = (next: Opening) => {
      if (signal.aborted || performance.now() - drawnAt < PROGRESS_INTERVAL_MS) return;
      drawnAt = performance.now();
      setOpening(next);
    };
    setOpening(OPENING);
    setError("");
    setHeavy(null);
    try {
      // The list first: it gives the revision, so a save made in between is noticed rather than overwritten.
      const file = (await fetchInterfaceFiles()).find((item) => item.id === fileId);
      if (!file) throw new Error("This file no longer exists in this environment.");
      if (file.size > (allowHeavy ? MAX_EDITABLE_SIZE : HEAVY_FILE_SIZE)) {
        if (!signal.aborted) setHeavy(file);
        return;
      }
      if (signal.aborted) return;
      const size = formatSize(file.size);
      const onProgress = (received: number) => report({
        step: `Downloading ${file.name}`, value: file.size ? received / file.size : null, detail: `${formatSize(Math.min(received, file.size))} of ${size}`,
      });
      onProgress(0);
      const bytes = await (await downloadInterfaceFile(fileId, { signal, onProgress })).arrayBuffer();
      if (signal.aborted) return;
      const reading = { step: `Reading ${file.name}`, detail: size };
      setOpening({ ...reading, value: isCsv(file) ? 0 : null });
      // Reading a workbook blocks the page: its progress has to be on screen before.
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      const document = isCsv(file)
        ? await readCsv(bytes, file.name, { signal, onProgress: (value) => report({ step: reading.step, value }) })
        : await readWorkbook(bytes);
      if (signal.aborted) return;
      setState({ file, bytes, document, saved: document.sheets, sheets: document.sheets, past: [], future: [] });
      setSheetIndex(Math.max(0, document.sheets.findIndex((item) => !item.hidden)));
      pushRecentFile(RECENT_SOURCES_KEY, fileKey(fileId));
    } catch (reason) {
      if (!signal.aborted) setError(message(reason) ?? "Unable to open this file.");
    }
  }, [fileId]);
  useEffect(() => {
    if (!drafts.has(fileId)) void load();
    return () => loadRef.current?.abort();
  }, [fileId, load]);
  useEffect(() => { fetchConnections().then(setConnections).catch(() => undefined); }, []);

  const isDirty = Boolean(state && state.sheets !== state.saved);
  useEffect(() => {
    if (state && isDirty) drafts.set(fileId, state); else if (state) drafts.delete(fileId);
  }, [fileId, state, isDirty]);

  const sheet = state?.sheets[sheetIndex] ?? null;
  const readOnly = Boolean(state?.document.readOnly) || isSaving;

  /** Replaces the current sheet, as one step of undo. */
  const apply = useCallback((change: (sheet: Sheet) => Sheet) => {
    setState((previous) => {
      if (!previous || previous.document.readOnly) return previous;
      const next = change(previous.sheets[sheetIndex]);
      if (next === previous.sheets[sheetIndex]) return previous;
      return {
        ...previous, sheets: previous.sheets.map((item, index) => (index === sheetIndex ? next : item)),
        past: [...previous.past.slice(1 - UNDO_LIMIT), previous.sheets], future: [],
      };
    });
  }, [sheetIndex]);
  const undo = () => { if (!isSaving) setState((previous) => previous?.past.length ? {
    ...previous, sheets: previous.past[previous.past.length - 1], past: previous.past.slice(0, -1), future: [previous.sheets, ...previous.future],
  } : previous); };
  const redo = () => { if (!isSaving) setState((previous) => previous?.future.length ? {
    ...previous, sheets: previous.future[0], past: [...previous.past, previous.sheets], future: previous.future.slice(1),
  } : previous); };

  const header = hasHeader ? sheet?.rows[0] ?? null : null;
  const rowNumbers = useMemo(() => new Map(sheet?.rows.map((row, index) => [row.key, index + 1])), [sheet]);
  const rows = useMemo(() => {
    if (!sheet) return [];
    let result = hasHeader ? sheet.rows.slice(1) : sheet.rows;
    const wanted = query.trim().toLowerCase();
    if (wanted) result = result.filter((row) => row.cells.some((cell) => cell.toLowerCase().includes(wanted)));
    if (sort) {
      const factor = sort.direction === "asc" ? 1 : -1;
      const keyed = result.map((row) => { const text = row.cells[sort.column] ?? ""; return { row, text, number: toNumber(text) }; });
      // Empty cells always go last, numbers compare as numbers.
      keyed.sort((a, b) => (a.text === "" || b.text === "" ? Number(a.text === "") - Number(b.text === "")
        : factor * (Number.isNaN(a.number) || Number.isNaN(b.number) ? compare(a.text, b.text) : a.number - b.number)));
      result = keyed.map((item) => item.row);
    }
    return result;
  }, [sheet, hasHeader, query, sort]);
  const selectedCount = useMemo(() => rows.reduce((count, row) => count + Number(selected.has(row.key)), 0), [rows, selected]);

  const commitCell = (row: SheetRow, column: number, value: string) => {
    if (sheet && lockOf(sheet, row, column)) { toaster.info("This cell can't be edited", { description: lockOf(sheet, row, column) }); return; }
    apply((current) => setCells(current, [{ key: row.key, column, value }]).sheet);
  };
  const paste = (at: GridPosition, text: string) => {
    if (!sheet || !text) return;
    // Spreadsheets put tab-separated cells on the clipboard, quoted when they hold line breaks.
    const block = /[\t\n\r]/.test(text) ? parseCsv(text, { delimiter: "\t" }).sheets[0].rows.map((row) => row.cells) : [[text]];
    const added: SheetRow[] = [];
    const edits: CellEdit[] = [];
    block.forEach((cells, offset) => {
      const index = at.row + offset;
      let target = index < 0 ? header : rows[index];
      if (!target) { target = newRow([]); added.push(target); }
      cells.forEach((value, column) => edits.push({ key: target.key, column: at.column + column, value }));
    });
    const result = setCells({ ...sheet, rows: [...sheet.rows, ...added] }, edits);
    apply(() => result.sheet);
    if (result.skipped) toaster.warning(`${result.skipped} locked ${result.skipped === 1 ? "cell was" : "cells were"} not changed`);
  };
  const addRow = () => apply((current) => ({ ...current, rows: [...current.rows, newRow(Array.from({ length: current.columns }, () => ""))] }));
  const addColumn = () => apply((current) => {
    const first = current.rows[0];
    if (hasHeader && first) return setCells(current, [{ key: first.key, column: current.columns, value: `Column ${current.columns + 1}` }]).sheet;
    return { ...current, columns: current.columns + 1 };
  });
  /** CSV files only: in a workbook, moving cells would break what refers to them. */
  const insertRow = (row: SheetRow, offset: 0 | 1, cells?: string[]) => apply((current) => {
    const index = current.rows.findIndex((item) => item.key === row.key) + offset;
    return { ...current, rows: [...current.rows.slice(0, index), newRow(cells ?? Array.from({ length: current.columns }, () => "")), ...current.rows.slice(index)] };
  });
  const deleteColumn = (column: number) => {
    setSort(null);
    apply((current) => ({
      ...current, columns: current.columns - 1,
      rows: current.rows.map((row) => (column < row.cells.length ? { ...row, cells: row.cells.filter((_, index) => index !== column) } : row)),
    }));
  };
  const deleteRows = (keys: Set<number>) => {
    if (!sheet || readOnly) return;
    const loaded = sheet.rows.some((row) => keys.has(row.key) && row.origin !== null);
    if (sheet.keepRows && loaded) { toaster.warning("Rows can't be deleted", { description: `${sheet.keepRows} Clear their cells instead.` }); return; }
    apply((current) => ({ ...current, rows: current.rows.filter((row) => !keys.has(row.key)) }));
    setSelected(new Set());
  };
  const deleteSelected = () => deleteRows(new Set(rows.filter((row) => selected.has(row.key)).map((row) => row.key)));

  const save = async () => {
    if (!state || !isDirty || isSaving) return;
    setIsSaving(true);
    try {
      const { document } = state;
      const bytes = document.csv ? new TextEncoder().encode(toCsv(state.sheets[0], document.csv)).buffer as ArrayBuffer
        : await writeWorkbook(state.bytes, state.saved, state.sheets);
      // A workbook is read again: its rows have new numbers, and what can't be read back must not be stored.
      const reread = document.csv ? null : await readWorkbook(bytes);
      const file = await saveInterfaceFile(state.file, new Blob([bytes]));
      setState((previous) => previous && (reread
        ? { file, bytes, document: reread, saved: reread.sheets, sheets: reread.sheets, past: [], future: [] }
        : { ...previous, file, bytes, saved: state.sheets }));
      if (reread) setSelected(new Set());
      toaster.success("File saved");
    } catch (reason) {
      const conflict = reason instanceof ApiError && reason.status === 409;
      toaster.error(conflict ? "File changed elsewhere" : "Unable to save", {
        description: conflict ? "Export your version to keep it, then use File > Discard changes to load the newer one." : message(reason),
      });
    } finally { setIsSaving(false); }
  };
  const discard = () => {
    setConfirm(null);
    drafts.delete(fileId);
    setState(null);
    setSelected(new Set());
    void load();
  };
  const close = () => navigate("/table", { state: { home: true } });
  const exportAs = async (format: "csv" | "xlsx") => {
    if (!state || !sheet) return;
    const base = state.file.name.replace(/\.[^.]+$/, "");
    try {
      if (format === "csv") {
        // With the mark that lets Excel read accents.
        const csv = state.document.csv ?? { delimiter: ",", eol: "\r\n", bom: true, finalNewline: true };
        download(toCsv(sheet, csv), `${base}${state.sheets.length > 1 ? `-${sheet.name}` : ""}.csv`, "text/csv;charset=utf-8");
      } else {
        const content = state.document.csv ? await createXlsx([{ name: base, rows: sheet.rows }])
          : isDirty ? await writeWorkbook(state.bytes, state.saved, state.sheets) : state.bytes;
        download(content, `${base}.xlsx`, XLSX_TYPE);
      }
    } catch (reason) { toaster.error("Export failed", { description: message(reason) }); }
  };
  const copy = (text: string, done: string) => { void copyText(text).then(() => toaster.success(done)).catch(() => toaster.error("Unable to copy")); };

  const openMenu = (event: MouseEvent, row: SheetRow | null, column: number) => {
    if (!sheet || !state) return;
    const isHeader = !row || row === header;
    const canMove = !readOnly && state.document.kind === "csv";
    const several = row && !isHeader && selected.has(row.key) && selectedCount > 1;
    openAt(event, [
      row && { label: "Copy value", icon: <HiOutlineClipboard />, onSelect: () => copy(row.cells[column] ?? "", "Value copied") },
      row && !isHeader && { label: "Copy row", icon: <HiOutlineClipboard />, onSelect: () => copy(row.cells.join("\t"), "Row copied") },
      { type: "separator" },
      canMove && row && !isHeader && { label: "Insert row above", icon: <HiOutlinePlus />, onSelect: () => insertRow(row, 0) },
      canMove && row && !isHeader && { label: "Insert row below", icon: <HiOutlinePlus />, onSelect: () => insertRow(row, 1) },
      canMove && row && !isHeader && { label: "Duplicate row", icon: <HiOutlineDocumentDuplicate />, onSelect: () => insertRow(row, 1, [...row.cells]) },
      { type: "separator" },
      canMove && sheet.columns > 1 && { label: `Delete column ${columnLetter(column)}`, icon: <HiOutlineTrash />, tone: "danger", onSelect: () => deleteColumn(column) },
      !readOnly && row && !isHeader && {
        label: several ? `Delete ${selectedCount} rows` : "Delete row", icon: <HiOutlineTrash />, tone: "danger",
        onSelect: () => (several ? deleteSelected() : deleteRows(new Set([row.key]))),
      },
    ]);
  };

  const actions = { save, undo, redo, addRow, addColumn, exportAs, close };
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "s" && !event.shiftKey) {
        event.preventDefault();
        // Leaves the cell being edited first, so that its value is part of the save.
        const field = document.activeElement;
        if (field instanceof HTMLInputElement && field.closest("[role='grid']")) flushSync(() => field.blur());
        void actionsRef.current.save();
        return;
      }
      if (event.target instanceof Element && event.target.closest("input, textarea, [role='dialog'], [role='alertdialog']")) return;
      if (key === "z" || key === "y") {
        event.preventDefault();
        if (key === "y" || event.shiftKey) actionsRef.current.redo(); else actionsRef.current.undo();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const canUndo = !readOnly && Boolean(state?.past.length);
  const canRedo = !readOnly && Boolean(state?.future.length);
  const isOpen = Boolean(state);
  const openedFile = state?.file;
  const lossy = Boolean(state?.document.readOnly);
  useAppHeader(useMemo(() => ({
    picker: {
      label: "Sources", recentKey: RECENT_SOURCES_KEY, placeholder: "Open a source", sections: SOURCE_SECTIONS,
      items: [...connectionPickerItems(connections), ...filePickerItems((files ?? []).filter(isTableFile), fileMenuFor)],
      selected: [fileKey(fileId)], loading: files === null,
      onOpen: reloadFiles,
      onSelect: (id: string) => { const next = fileIdOf(id); if (next !== fileId) navigate(next ? filePath(next) : `/table/${id}`); },
      actions: [
        { label: "Import a file...", icon: <HiOutlineArrowUpTray />, onSelect: importFile },
        { label: "Close file", icon: <HiOutlineXMark />, onSelect: () => actionsRef.current.close() },
        { label: "Manage sources...", icon: <HiOutlineCog6Tooth />, onSelect: () => navigate("/sources") },
      ],
    },
    history: openedFile && { kind: "table" as const, id: fileId, name: openedFile.name },
    fileStatus: !isOpen ? undefined : isSaving ? { tone: "pending" as const, text: "Saving…" } : lossy ? { tone: "idle" as const, text: "Read-only" }
      : isDirty ? { tone: "warning" as const, text: "Unsaved changes" } : { tone: "success" as const, text: "Saved" },
    menus: [
      { label: "File", items: [
        { name: "Save", shortcut: "Ctrl+S", disabled: !isDirty || isSaving, action: () => { void actionsRef.current.save(); } },
        { name: "Discard changes", disabled: !isDirty || isSaving, action: () => setConfirm("discard") },
        { name: "Export as CSV", disabled: !isOpen, action: () => { void actionsRef.current.exportAs("csv"); } },
        { name: "Export as Excel", disabled: !isOpen, action: () => { void actionsRef.current.exportAs("xlsx"); } },
        { name: "Rename...", disabled: !isOpen || isSaving, action: () => { if (openedFile) askRename(openedFile); } },
        { name: "Delete...", disabled: !isOpen || isSaving, action: () => { if (openedFile) askDelete(openedFile); } },
        { name: "Close", action: () => actionsRef.current.close() },
      ] },
      { label: "Edit", items: [
        { name: "Undo", shortcut: "Ctrl+Z", disabled: !canUndo, action: () => actionsRef.current.undo() },
        { name: "Redo", shortcut: "Ctrl+Y", disabled: !canRedo, action: () => actionsRef.current.redo() },
        { name: "Add row", disabled: !isOpen || readOnly, action: () => actionsRef.current.addRow() },
        { name: "Add column", disabled: !isOpen || readOnly, action: () => actionsRef.current.addColumn() },
      ] },
    ],
  }), [connections, files, fileMenuFor, askRename, askDelete, openedFile, fileId, reloadFiles, importFile, navigate, isOpen, isDirty, isSaving, lossy, readOnly, canUndo, canRedo]));

  const visibleSheets = state?.sheets.map((item, index) => ({ item, index })).filter(({ item }) => !item.hidden) ?? [];
  const dataRows = sheet ? Math.max(0, sheet.rows.length - Number(hasHeader)) : 0;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-black text-white">
      <AppToolbar title="Table" className="pt-1.5">
        {state ? <>
          <div role="group" aria-label="History" className="flex shrink-0 items-center gap-1">
            <IconButton icon={<HiOutlineArrowUturnLeft />} onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)" className={NAV_CLASS} />
            <IconButton icon={<HiOutlineArrowUturnRight />} onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Y)" className={NAV_CLASS} />
          </div>
          <SearchBar label="Filter rows" placeholder="Filter rows..." value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-40 max-w-sm flex-1" />
          <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
            {selectedCount > 0 && !readOnly ? <Button variant="destructive" onClick={deleteSelected}><HiOutlineTrash aria-hidden="true" className="h-4 w-4" />Delete {selectedCount} {selectedCount === 1 ? "row" : "rows"}</Button> : null}
            <Button variant="secondary" onClick={addRow} disabled={readOnly}><HiOutlinePlus aria-hidden="true" className="h-4 w-4" />Row</Button>
            <Button variant="secondary" onClick={addColumn} disabled={readOnly}><HiOutlineViewColumns aria-hidden="true" className="h-4 w-4" />Column</Button>
            <IconButton icon={<HiOutlinePencilSquare />} onClick={() => { if (openedFile) askRename(openedFile); }} disabled={isSaving} aria-label="Rename file" title="Rename file" className={NAV_CLASS} />
            <IconButton icon={<HiOutlineArrowDownTray />} onClick={() => { void exportAs(state.document.kind); }} aria-label="Download" title="Download" className={NAV_CLASS} />
            <Button onClick={() => { void save(); }} disabled={!isDirty} loading={isSaving} title="Save (Ctrl+S)"><HiOutlineCheck aria-hidden="true" className="h-4 w-4" />Save</Button>
          </div>
        </> : null}
      </AppToolbar>

      {heavy ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState icon={<HiOutlineTableCells />} title={heavy.size > MAX_EDITABLE_SIZE ? `${heavy.name} is too large to edit here` : `This file is ${formatSize(heavy.size)}. Open it?`}
            description={heavy.size > MAX_EDITABLE_SIZE
              ? `The editor loads the whole file in the browser, up to ${formatSize(MAX_EDITABLE_SIZE)}; this one is ${formatSize(heavy.size)}.${isCsv(heavy) ? " It stays available in Graph." : ""}`
              : "The editor loads the whole file in the browser: this tab may become slow or stop responding."}
            action={<div className="flex gap-2">
              <Button variant="secondary" onClick={close}>Back to Table</Button>
              <Button variant="secondary" onClick={() => { saveInterfaceFileToDisk(heavy).catch((reason: unknown) => toaster.error("Download failed", { description: message(reason) })); }}>Download</Button>
              {heavy.size > MAX_EDITABLE_SIZE ? null : <Button onClick={() => { void load(true); }}>Open anyway</Button>}
            </div>} />
        </div>
      ) : error ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState icon={<HiOutlineTableCells />} title="This file can't be opened" description={error}
            action={<div className="flex gap-2"><Button variant="secondary" onClick={close}>Back to Table</Button><Button onClick={() => { void load(); }}>Retry</Button></div>} />
        </div>
      ) : !state || !sheet ? (
        <div aria-busy="true" className="relative flex-1 overflow-hidden">
          <div className="space-y-2 p-3">{Array.from({ length: 12 }, (_, index) => <Skeleton key={index} className="h-6 w-full" />)}</div>
          <span role="status" className="sr-only">{opening.step}</span>
          <div className="progress-delayed absolute left-1/2 top-24 w-96 max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-lg border border-white/10 bg-black/90 px-4 py-3.5 shadow-lg">
            <ProgressBar key={opening.step} label={opening.step} tone="neutral" value={opening.value} max={1} detail={opening.detail} />
          </div>
        </div>
      ) : <>
        {state.document.readOnly || state.document.notices.length ? (
          <div className="shrink-0 space-y-2 p-2">
            {state.document.readOnly ? <Alert tone="warning" title={state.document.readOnly} /> : null}
            {state.document.notices.map((notice) => <Alert key={notice} tone="info" title={notice} />)}
          </div>
        ) : null}
        <SheetGrid key={sheetIndex} sheet={sheet} rows={rows} rowNumbers={rowNumbers} header={header} readOnly={readOnly}
          selected={selected} onSelect={setSelected} sort={sort}
          onSort={(column) => setSort((previous) => (previous?.column !== column ? { column, direction: "asc" } : previous.direction === "asc" ? { column, direction: "desc" } : null))}
          onCommit={commitCell} onPaste={paste} onContextMenu={openMenu} />
        <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/10 px-3 py-1.5 text-[11px] text-gray-400">
          {state.document.kind === "xlsx" ? (
            <div role="tablist" aria-label="Sheets" className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto">
              {visibleSheets.map(({ item, index }) => (
                <button key={index} type="button" role="tab" aria-selected={index === sheetIndex}
                  onClick={() => { setSheetIndex(index); setSort(null); setSelected(new Set()); }}
                  className={`shrink-0 rounded-md px-2.5 py-1 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${index === sheetIndex ? "bg-white/15 text-white" : "text-gray-400 hover:bg-white/5 hover:text-white"}`}>
                  {item.name}
                </button>
              ))}
            </div>
          ) : null}
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={hasHeader} onChange={(event) => setHasHeader(event.target.checked)} className="cursor-pointer accent-white" />
            First row is the header
          </label>
          <span className="ml-auto tabular-nums" role="status">
            {query.trim() ? `${rows.length.toLocaleString("en")} of ` : ""}{dataRows.toLocaleString("en")} {dataRows === 1 ? "row" : "rows"} · {sheet.columns} {sheet.columns === 1 ? "column" : "columns"}
          </span>
          {sort ? <span>Sorted view, file order unchanged</span> : null}
          {state.document.csv ? <span>{DELIMITER_NAMES[state.document.csv.delimiter]}-separated · UTF-8</span> : null}
        </footer>
      </>}

      {menu}
      <LargeImportDialog files={tableFiles} />
      {fileDialogs}
      <ConfirmDialog open={confirm === "discard"} tone="danger" title="Discard changes?" confirmLabel="Discard"
        description="Your unsaved edits are lost and the last saved version is loaded." onConfirm={discard} onCancel={() => setConfirm(null)} />
    </div>
  );
}
