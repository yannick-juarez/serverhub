import { apiRequest } from "./http";
import Cookies from "js-cookie";
import { apiUrl } from "../config/api";
import { environmentHeaders } from "../core/environments/active";

export interface ServerFileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modified: string;
  permissions: string;
  /** For a symbolic link: the path it points to. */
  linkTarget?: string;
  remote?: RemoteFileSettings;
}

export type RemoteFileSettings = {
  url: string;
  refreshSeconds: number | null;
  lastDownloadedAt: string;
  lastError: string | null;
};

export async function acquireRemoteFile(input: { path: string; url: string; name?: string; refreshSeconds: number | null }, update = false): Promise<void> {
  await apiRequest('/files/remote', { method: update ? 'PUT' : 'POST', body: input });
}

export interface ServerFileContent {
  content: string;
  encoding: string;
}

type DownloadResult = {
  blob: Blob;
  fileName: string;
};

function parseFileNameFromContentDisposition(contentDisposition: string | null): string | null {
  if (!contentDisposition) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(contentDisposition)?.[1];
  if (encoded) { try { return decodeURIComponent(encoded.trim()); } catch { /* the plain name, below */ } }
  return /filename="((?:[^"\\]|\\.)*)"/i.exec(contentDisposition)?.[1].replace(/\\(.)/g, "$1") || /filename=([^";]+)/i.exec(contentDisposition)?.[1].trim() || null;
}

async function downloadWithAuth(path: string, options: RequestInit = {}): Promise<DownloadResult> {
  const token = Cookies.get("token");
  const response = await fetch(apiUrl(path), {
    ...options,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...environmentHeaders(),
      ...(options.headers ?? {}),
    },
  });

  if (!response.ok) {
    const text = await response.text();
    let message = text;
    try { message = (JSON.parse(text) as { error?: string }).error || text; } catch { /* not an answer of the API */ }
    throw new Error(message || `HTTP ${response.status}`);
  }

  const blob = await response.blob();
  const fromHeader = parseFileNameFromContentDisposition(response.headers.get("content-disposition"));
  return {
    blob,
    fileName: fromHeader ?? "download.bin",
  };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** A server added in Sources, opened by Files at `path` (/sources/<id>). */
export type FileSpaceSource = { id: string; name: string; protocol: "ftp" | "ftps" | "sftp"; path: string };

/** What Files opens: Assets (/assets) and the FTP, FTPS and SFTP sources of the environment. Never the server itself. */
export async function getFileSpaces(): Promise<{ assets: string; sources: FileSpaceSource[] }> {
  const res = await apiRequest<{ assets: string; sources?: FileSpaceSource[] }>('/files/root');
  return { assets: res.assets, sources: res.sources ?? [] };
}

/** The path of Assets, where apps save their files. */
export async function getAssetsRoot(): Promise<string> {
  return (await getFileSpaces()).assets;
}

/** Uploads files into a folder of Files (Assets or a source); a name already taken gets "-2". Returns the created paths. */
export async function uploadServerFiles(folder: string, files: File[]): Promise<string[]> {
  const form = new FormData();
  for (const file of files) form.append('files', file, file.name);
  const result = await apiRequest<{ paths: string[] }>(`/files/upload?${new URLSearchParams({ path: folder })}`, { method: 'POST', body: form });
  return result.paths ?? [];
}

export async function listServerDirectory(path: string): Promise<ServerFileEntry[]> {
  const query = new URLSearchParams({ path }).toString();
  return apiRequest<ServerFileEntry[]>(`/files?${query}`);
}

export async function readServerFile(path: string, maxBytes?: number): Promise<ServerFileContent> {
  const query = new URLSearchParams({ path });
  if (typeof maxBytes === "number" && Number.isFinite(maxBytes) && maxBytes > 0) {
    query.set("maxBytes", String(Math.floor(maxBytes)));
  }
  return apiRequest<ServerFileContent>(`/files/read?${query}`);
}

/** Writes a text file, replacing its content. */
export async function writeServerFile(path: string, content: string): Promise<void> {
  await apiRequest("/files/write", { method: "PUT", body: { path, content } });
}

/** `originals`: for symbolic links, also delete the files they point to. */
export async function deleteServerEntry(path: string, options: { originals?: boolean } = {}): Promise<void> {
  const query = new URLSearchParams({ path, ...(options.originals ? { originals: "true" } : {}) }).toString();
  await apiRequest(`/files?${query}`, { method: "DELETE" });
}

export async function deleteServerEntries(paths: string[], options: { originals?: boolean } = {}): Promise<void> {
  await apiRequest("/files/batch", { method: "DELETE", body: { paths, ...(options.originals ? { originals: true } : {}) } });
}

/** Creates a folder (and its missing parents) at an absolute path inside a Files location. */
export async function createServerDirectory(path: string): Promise<void> {
  await apiRequest("/files/mkdir", { method: "POST", body: { path } });
}

export async function renameServerEntry(path: string, newName: string): Promise<void> {
  await apiRequest("/files/rename", { method: "PATCH", body: { path, newName } });
}

export async function setServerEntryPermissions(path: string, permissions: string): Promise<void> {
  await apiRequest("/files/permissions", { method: "PATCH", body: { path, permissions } });
}

export async function setServerEntriesPermissions(paths: string[], permissions: string): Promise<void> {
  await apiRequest("/files/permissions/batch", { method: "PATCH", body: { paths, permissions } });
}

export async function compressServerEntries(paths: string[], archiveName?: string): Promise<{ archivePath: string }> {
  return apiRequest<{ archivePath: string }>("/files/compress", { method: "POST", body: { paths, archiveName } });
}

export async function downloadServerEntry(path: string): Promise<void> {
  const query = new URLSearchParams({ path }).toString();
  const { blob, fileName } = await downloadWithAuth(`/files/download?${query}`);
  triggerBlobDownload(blob, fileName);
}

export async function downloadServerEntriesArchive(paths: string[], archiveName?: string): Promise<void> {
  const { blob, fileName } = await downloadWithAuth("/files/archive/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paths, archiveName }),
  });
  triggerBlobDownload(blob, fileName);
}

export async function fetchServerFileBlob(path: string): Promise<Blob> {
  const query = new URLSearchParams({ path }).toString();
  const { blob } = await downloadWithAuth(`/files/download?${query}`);
  return blob;
}

/** Copies a file or folder next to itself ("name copy.ext") and returns the copy's path. */
export async function duplicateServerEntry(path: string): Promise<string> {
  return (await apiRequest<{ path: string }>("/files/duplicate", { method: "POST", body: { path } })).path;
}
