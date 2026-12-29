import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { fetchInterfaceFiles, formatFileSize, largeFilesWarning, uploadTableFiles, type InterfaceFile } from "../../../api/upload";
import { useToaster } from "../../../ui/toaster-context";
import { newRow, type Sheet, type TableDocument } from "./document";
import { createXlsx } from "./workbook";

export const isCsv = (file: Pick<InterfaceFile, "name">) => /\.(csv|tsv)$/i.test(file.name);
export const isTableFile = (file: Pick<InterfaceFile, "name">) => /\.(csv|tsv|xlsx)$/i.test(file.name);
export const filePath = (id: string) => `/table/file/${encodeURIComponent(id)}`;
/** The editor loads the whole file in the page: from here on it asks first, and past the maximum a browser cannot hold the text. */
export const HEAVY_FILE_SIZE = 50 * 1024 * 1024;
export const MAX_EDITABLE_SIZE = 500 * 1024 * 1024;

/** Files share the source picker and its history with database connections: a prefix tells them apart. */
export const fileKey = (id: string) => `file:${id}`;
export const fileIdOf = (key: string) => (key.startsWith("file:") ? key.slice(5) : null);

export const formatSize = formatFileSize;

/** Unsaved work on a file, kept while the page is loaded so that visiting another app doesn't lose it. */
export type Draft = { file: InterfaceFile; bytes: ArrayBuffer; document: TableDocument; saved: Sheet[]; sheets: Sheet[]; past: Sheet[][]; future: Sheet[][] };
export const drafts = new Map<string, Draft>();
export const hasDraft = (id: string) => drafts.has(id);

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => { if (drafts.size) event.preventDefault(); });
}

export type TableFiles = {
  /** null while loading. */
  files: InterfaceFile[] | null;
  error: string;
  busy: boolean;
  /** Large files waiting for a confirmation, and the progress of an import: shown by LargeImportDialog. */
  pending: File[] | null;
  progress: { sent: number; total: number } | null;
  confirmPending: () => void;
  /** Drops the files waiting, or stops the upload. */
  cancelImport: () => void;
  reload: () => void;
  /** Asks for files on this computer, imports them and opens the first. */
  importFile: () => void;
  uploadFiles: (files: File[]) => Promise<void>;
  createFile: (kind: "csv" | "xlsx") => Promise<void>;
};

export function useTableFiles(navigate: NavigateFunction): TableFiles {
  const toaster = useToaster();
  const [files, setFiles] = useState<InterfaceFile[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<File[] | null>(null);
  const [progress, setProgress] = useState<TableFiles["progress"]>(null);
  const uploadRef = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    fetchInterfaceFiles().then((items) => { setFiles(items); setError(""); })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Unable to load files."));
  }, []);
  useEffect(reload, [reload]);

  const store = useCallback(async (selected: File[], failure: string, showProgress = false) => {
    const controller = new AbortController();
    uploadRef.current = controller;
    const total = selected.reduce((sum, file) => sum + file.size, 0);
    const report = showProgress ? (sent: number) => setProgress({ sent, total }) : undefined;
    setBusy(true);
    report?.(0);
    try {
      const added = await uploadTableFiles({ files: selected, destination: "/", signal: controller.signal, onProgress: report });
      navigate(filePath(added[0].id));
    } catch (reason) {
      if (!controller.signal.aborted) toaster.error(failure, { description: reason instanceof Error ? reason.message : undefined });
      reload();
    } finally { uploadRef.current = null; setBusy(false); setProgress(null); }
  }, [navigate, toaster, reload]);

  const uploadFiles = useCallback(async (selected: File[]) => {
    if (!selected.length) return;
    const problem = selected.length > 5 ? "Import at most 5 files at a time."
      : selected.some((file) => !isTableFile(file)) ? "Only CSV, TSV and Excel (.xlsx) files can be imported. Save older .xls or .ods files as .xlsx first." : null;
    if (problem) { toaster.error("Import failed", { description: problem }); return; }
    if (largeFilesWarning(selected)) { setPending(selected); return; }
    await store(selected, "Import failed", true);
  }, [store, toaster]);
  const confirmPending = useCallback(() => {
    if (!pending) return;
    setPending(null);
    void store(pending, "Import failed", true);
  }, [pending, store]);
  const cancelImport = useCallback(() => { setPending(null); uploadRef.current?.abort(); }, []);

  const importFile = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".csv,.tsv,.xlsx";
    input.onchange = () => { void uploadFiles([...(input.files ?? [])]); };
    input.click();
  }, [uploadFiles]);

  const createFile = useCallback(async (kind: "csv" | "xlsx") => {
    const header = ["Column 1", "Column 2", "Column 3"];
    const content = kind === "csv" ? `${header.join(",")}\n` : await createXlsx([{ name: "Sheet1", rows: [newRow(header)] }]);
    await store([new File([content], `Untitled.${kind}`)], "Unable to create the file");
  }, [store]);

  return useMemo(() => ({ files, error, busy, pending, progress, confirmPending, cancelImport, reload, importFile, uploadFiles, createFile }), [files, error, busy, pending, progress, confirmPending, cancelImport, reload, importFile, uploadFiles, createFile]);
}
