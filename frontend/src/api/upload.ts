import { apiUrl } from "../config/api";
import { ApiError, apiRequest, apiRequestBlob } from "./http";

/** A CSV, TSV or Excel file of the environment, stored in the Assets space of Files under `destination`. */
export type InterfaceFile = { id: string; name: string; destination: string; size: number; /** Goes up by one at each save. */ revision: number; /** Signed link to the content; null for an older file not in Assets yet. */ url: string | null };

export function fetchInterfaceFiles(): Promise<InterfaceFile[]> {
  return apiRequest("/interfaces/files");
}

export function downloadInterfaceFile(id: string, options?: { signal?: AbortSignal; onProgress?: (receivedBytes: number) => void }): Promise<Blob> {
  return apiRequestBlob(`/interfaces/files/${encodeURIComponent(id)}`, options);
}

/** Lets the browser download a file, whatever its size: nothing is loaded in the page. */
export async function saveInterfaceFileToDisk(file: InterfaceFile): Promise<void> {
  const url = file.url ? apiUrl(file.url.replace(/^\/api(?=\/)/, "")) : URL.createObjectURL(await downloadInterfaceFile(file.id));
  if (file.url) {
    const check = await fetch(url, { method: "HEAD" });
    if (!check.ok) throw new Error(`${file.name} is no longer in Assets: it was moved or deleted in Files.`);
  }
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  if (!file.url) window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Folders of Assets a file can go to, "/" first. */
export function fetchAssetFolders(): Promise<string[]> {
  return apiRequest("/interfaces/folders");
}

/** Saves new content; fails with a 409 ApiError when the file was saved elsewhere since `revision`. */
export function saveInterfaceFile(file: InterfaceFile, content: Blob): Promise<InterfaceFile> {
  return sendContent(content, { fileId: file.id, revision: file.revision });
}

export function renameInterfaceFile(id: string, name: string): Promise<InterfaceFile> {
  return apiRequest(`/interfaces/files/${encodeURIComponent(id)}`, { method: "PATCH", body: { name } });
}

export function deleteInterfaceFile(id: string): Promise<void> {
  return apiRequest(`/interfaces/files/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** From this size on, ask before sending a file. */
export const LARGE_FILE_SIZE = 100 * 1024 * 1024;

export function formatFileSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${unit === 0 ? value : Number(value.toFixed(1))} ${units[unit]}`;
}

/** The question to ask before sending `files`, or null when none is large. */
export function largeFilesWarning(files: File[]): { title: string; description: string } | null {
  const large = files.filter((file) => file.size >= LARGE_FILE_SIZE);
  if (!large.length) return null;
  const size = formatFileSize(large.reduce((total, file) => total + file.size, 0));
  return {
    title: large.length === 1 ? `This file is ${size}. Continue?` : `These ${large.length} files are ${size} in all. Continue?`,
    description: `${large.map((file) => file.name).join(", ")}: the upload can take a long time and uses as much disk space on the server. Keep this page open until it ends.`,
  };
}

/** Small enough for the proxies in front of the server (nginx refuses requests over 64 MB). */
const MAX_PART_SIZE = 16 * 1024 * 1024;
const MIN_PART_SIZE = 1024 * 1024;
/** Progress moves once per part: smaller files get smaller parts, about 20 of them. */
const partSize = (total: number) => Math.min(MAX_PART_SIZE, Math.max(MIN_PART_SIZE, Math.ceil(total / 20)));
const PART_ATTEMPTS = 6;

type UploadOptions = { onProgress?: (sentBytes: number) => void; signal?: AbortSignal };

/** A cut connection, a restarting server or a part still being received: worth sending the part again. */
const isTemporary = (reason: unknown) => reason instanceof ApiError
  ? reason.code === "UPLOAD_BUSY" || (reason.status >= 500 && reason.status !== 507)
  : !(reason instanceof DOMException && reason.name === "AbortError");

async function sendPart(id: string, offset: number, part: Blob, signal?: AbortSignal): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await apiRequest(`/interfaces/uploads/${id}?offset=${offset}`, { method: "PUT", body: part, signal });
      return;
    } catch (reason) {
      if (signal?.aborted || attempt >= PART_ATTEMPTS || !isTemporary(reason)) throw reason;
      await new Promise((resolve) => window.setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
      signal?.throwIfAborted();
    }
  }
}

/** Sends content of any size in parts. */
async function sendContent(content: Blob, target: { name: string; destination: string } | { fileId: string; revision: number }, { onProgress, signal }: UploadOptions = {}): Promise<InterfaceFile> {
  const { id } = await apiRequest<{ id: string }>("/interfaces/uploads", { method: "POST", body: { ...target, size: content.size }, signal });
  const keepPage = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener("beforeunload", keepPage);
  try {
    const size = partSize(content.size);
    for (let offset = 0; offset < content.size; offset += size) {
      await sendPart(id, offset, content.slice(offset, offset + size), signal);
      onProgress?.(Math.min(offset + size, content.size));
    }
    return await apiRequest<InterfaceFile>(`/interfaces/uploads/${id}/complete`, { method: "POST", signal });
  } catch (reason) {
    void apiRequest(`/interfaces/uploads/${id}`, { method: "DELETE" }).catch(() => undefined);
    throw reason;
  } finally { window.removeEventListener("beforeunload", keepPage); }
}

/** Uploads files one after the other into a folder of Assets; `onUploaded` runs after each one. */
export async function uploadTableFiles({ files, destination, onProgress, onUploaded, signal }: UploadOptions & {
  files: File[]; destination: string; onUploaded?: (source: File, file: InterfaceFile) => void;
}): Promise<InterfaceFile[]> {
  const uploaded: InterfaceFile[] = [];
  let before = 0;
  for (const file of files) {
    const result = await sendContent(file, { name: file.name, destination }, { signal, onProgress: (sent) => onProgress?.(before + sent) });
    before += file.size;
    uploaded.push(result);
    onUploaded?.(file, result);
  }
  return uploaded;
}
