import { apiRequest } from "./http";

export interface CpuInfo {
  manufacturer: string;
  brand: string;
  cores: number;
  physicalCores: number;
  speed: number;
  loadPercent: number;
}

export interface MemoryInfo {
  total: number;
  used: number;
  free: number;
  swapTotal: number;
  swapUsed: number;
}

export interface DiskInfo {
  fs: string;
  mount: string;
  size: number;
  used: number;
  use: number;
  type: string;
}

export interface NetworkInfo {
  iface: string;
  rxSec: number;
  txSec: number;
}

export interface OsInfo {
  platform: string;
  distro: string;
  release: string;
  kernel: string;
  arch: string;
  hostname: string;
}

export interface SystemOverview {
  cpu: CpuInfo;
  memory: MemoryInfo;
  disks: DiskInfo[];
  network: NetworkInfo[];
  os: OsInfo;
}

export interface CpuLoad {
  total: number;
  cores: { core: number; load: number }[];
}

export interface Process {
  pid: number;
  name: string;
  command: string;
  cpu: number;
  mem: number;
  user: string;
  state: string;
}

export const getSystemOverview = () =>
  apiRequest<SystemOverview>("/monitoring/overview");

export const getCpuLoad = () =>
  apiRequest<CpuLoad>("/monitoring/cpu");

export const getProcesses = () =>
  apiRequest<Process[]>("/monitoring/processes");

export interface AllMonitoringData {
  overview: SystemOverview;
  cpuLoad: CpuLoad;
  processes: Process[];
}

export const getAllMonitoringData = () =>
  apiRequest<AllMonitoringData>("/monitoring/all");

export type HistoryRange = "1h" | "6h" | "24h" | "7d" | "30d";

/** One averaged bucket of the samples the server records (percentages, bytes per second). */
export interface HistoryPoint {
  t: number;
  cpu: number;
  memory: number;
  swap: number;
  disk: number;
  rx: number;
  tx: number;
  load: number;
}

export interface MetricHistory {
  range: HistoryRange;
  from: number;
  to: number;
  bucketMs: number;
  sampleSeconds: number;
  retentionDays: number;
  points: HistoryPoint[];
}

export const getMetricHistory = (range: HistoryRange) =>
  apiRequest<MetricHistory>(`/monitoring/history?range=${range}`);

export interface Pm2Process {
  id: number;
  name: string;
  status: string;
  pid: number;
  cpu: number;
  memory: number;
  startedAt: number | null;
  restarts: number;
  unstableRestarts: number;
  mode: "cluster" | "fork";
  instances: number;
  cwd: string;
  version: string | null;
}

export type Pm2Status =
  | { available: true; processes: Pm2Process[] }
  | { available: false; reason: "not-installed" | "not-running" | "error"; message?: string };

export const getPm2Status = () => apiRequest<Pm2Status>("/monitoring/pm2");

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  createdAt: number;
  project: string | null;
  ports: string[];
  cpu: number | null;
  memory: number | null;
  memoryLimit: number | null;
}

export type DockerStatus =
  | { available: true; containers: DockerContainer[] }
  | { available: false; reason: "not-installed" | "not-running" | "error"; message?: string };

export const getDockerStatus = () => apiRequest<DockerStatus>("/monitoring/docker");

export interface OllamaMonitorModel {
  name: string; size: number; digest: string; modifiedAt: string;
  family: string | null; parameterSize: string | null; quantization: string | null; format: string | null;
}
export interface OllamaMonitorRunning { name: string; size: number; sizeVram: number; expiresAt: string | null; contextLength: number | null }
export type OllamaMonitorStatus =
  | {
    available: true; version: string | null; latestVersion: string | null; updateAvailable: boolean | null;
    latencyMs: number | null; service: string | null;
    models: OllamaMonitorModel[]; running: OllamaMonitorRunning[]; diskBytes: number; loadedBytes: number; vramBytes: number;
  }
  | { available: false; reason: "not-installed" | "not-running" | "error"; message?: string };

/** This server's Ollama: installed models and those loaded in memory. */
export const getOllamaMonitorStatus = () => apiRequest<OllamaMonitorStatus>("/monitoring/ollama");

export const dropCaches = () =>
  apiRequest<{ freed: number }>("/monitoring/drop-caches", { method: "POST" });

// ── Storage ──────────────────────────────────────────────────────────────

export interface StorageVolume {
  device: string;
  mount: string;
  type: string;
  size: number;
  used: number;
  available: number;
  use: number;
  label: string | null;
  removable: boolean;
}

export interface PhysicalDisk {
  device: string;
  name: string;
  vendor: string;
  type: string;
  interfaceType: string;
  size: number;
  smartStatus: string;
  temperature: number | null;
}

export interface StorageVolumes {
  volumes: StorageVolume[];
  disks: PhysicalDisk[];
  io: { readSec: number; writeSec: number } | null;
  home: string;
}

export interface TreeEntry {
  name: string;
  path: string;
  size: number;
  kind: "directory" | "file" | "other";
}

export interface FolderTree {
  path: string;
  parent: string | null;
  size: number;
  entries: TreeEntry[];
  otherSize: number;
  otherCount: number;
  scannedAt: string;
  cached: boolean;
}

export type FileCategory = "video" | "audio" | "image" | "archive" | "disk-image" | "database" | "log" | "backup" | "code" | "document" | "other";

export interface LargeFile {
  path: string;
  name: string;
  size: number;
  modified: string;
  owner: string;
  category: FileCategory;
}

export interface LargeFilesResult {
  path: string;
  minSizeMb: number;
  total: number;
  count: number;
  files: LargeFile[];
  scannedAt: string;
  cached: boolean;
}

export interface CleanupItem {
  id: string;
  label: string;
  description: string;
  risk: "safe" | "review";
  size: number;
  items: number;
  error: string | null;
}

export const getStorageVolumes = () =>
  apiRequest<StorageVolumes>("/monitoring/storage/volumes");

export const getFolderTree = (path: string, refresh = false) =>
  apiRequest<FolderTree>(`/monitoring/storage/tree?path=${encodeURIComponent(path)}${refresh ? "&refresh=1" : ""}`);

export const getIndexCacheSize = () =>
  apiRequest<{ size: number }>("/monitoring/storage/index-cache");

export const clearIndexCache = () =>
  apiRequest<{ size: number }>("/monitoring/storage/index-cache", { method: "DELETE" });

export const getLargeFiles = (path: string, minSizeMb: number, refresh = false) =>
  apiRequest<LargeFilesResult>(`/monitoring/storage/large-files?path=${encodeURIComponent(path)}&min=${minSizeMb}${refresh ? "&refresh=1" : ""}`);

export const deleteStorageFile = (path: string) =>
  apiRequest<{ path: string; freed: number }>("/monitoring/storage/file", { method: "DELETE", body: { path } });

export const getCleanupSuggestions = () =>
  apiRequest<{ items: CleanupItem[]; total: number }>("/monitoring/storage/cleanup");

export const runCleanup = (id: string) =>
  apiRequest<{ id: string; freed: number }>(`/monitoring/storage/cleanup/${encodeURIComponent(id)}`, { method: "POST" });

export const deleteStorageEntries = (paths: string[]) =>
  apiRequest<{ deleted: string[]; failed: Array<{ path: string; error: string }>; freed: number }>("/monitoring/storage/entries", { method: "DELETE", body: { paths } });

export const renameStorageEntry = (path: string, name: string) =>
  apiRequest<{ path: string }>("/monitoring/storage/rename", { method: "POST", body: { path, name } });

export const compressStorageEntries = (paths: string[], name?: string) =>
  apiRequest<{ path: string; size: number }>("/monitoring/storage/compress", { method: "POST", body: { paths, name } });

export const duplicateStorageEntries = (paths: string[]) =>
  apiRequest<{ created: string[]; failed: Array<{ path: string; error: string }> }>("/monitoring/storage/duplicate", { method: "POST", body: { paths } });
