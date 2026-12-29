import { Request, Response } from 'express';
import { getSystemOverview, getCpuLoad, getProcesses, getAllMonitoringData, dropPageCaches } from './monitoring.service';
import {
  getVolumes, getFolderTree, findLargeFiles, deleteFile, getCleanupSuggestions, runCleanup, deleteEntries, renameEntry, compressEntries,
  duplicateEntries, getIndexCacheSize, clearIndexCache,
} from './storage.service';
import { getMetricHistory } from './metrics.service';
import { getPm2Status } from './pm2.service';
import { getDockerStatus } from './docker.service';
import { getOllamaMonitorStatus } from './ollama.monitor';
import type { ApiResponse } from '../../types';

export async function handleOverview(_req: Request, res: Response): Promise<void> {
  const data = await getSystemOverview();
  const resp: ApiResponse = { success: true, data };
  res.json(resp);
}

export async function handleCpuLoad(_req: Request, res: Response): Promise<void> {
  const data = await getCpuLoad();
  const resp: ApiResponse = { success: true, data };
  res.json(resp);
}

export async function handleProcesses(_req: Request, res: Response): Promise<void> {
  const data = await getProcesses();
  const resp: ApiResponse = { success: true, data };
  res.json(resp);
}

export async function handleAll(_req: Request, res: Response): Promise<void> {
  const data = await getAllMonitoringData();
  const resp: ApiResponse = { success: true, data };
  res.json(resp);
}

export async function handleDropCaches(_req: Request, res: Response): Promise<void> {
  const data = await dropPageCaches();
  const resp: ApiResponse = { success: true, data };
  res.json(resp);
}

export async function handleStorageVolumes(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getVolumes() } satisfies ApiResponse);
}

export async function handleStorageTree(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getFolderTree(req.query.path, req.query.refresh === '1') } satisfies ApiResponse);
}

export async function handleIndexCacheSize(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getIndexCacheSize() } satisfies ApiResponse);
}

export async function handleClearIndexCache(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await clearIndexCache() } satisfies ApiResponse);
}

export async function handleLargeFiles(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await findLargeFiles(req.query.path, req.query.min, req.query.refresh === '1') } satisfies ApiResponse);
}

export async function handleDeleteFile(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await deleteFile(req.body?.path) } satisfies ApiResponse);
}

export async function handleCleanupList(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getCleanupSuggestions() } satisfies ApiResponse);
}

export async function handleCleanupRun(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await runCleanup(req.params.id) } satisfies ApiResponse);
}

export async function handleDeleteEntries(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await deleteEntries(req.body?.paths) } satisfies ApiResponse);
}

export async function handleRenameEntry(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await renameEntry(req.body?.path, req.body?.name) } satisfies ApiResponse);
}

export async function handleCompressEntries(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await compressEntries(req.body?.paths, req.body?.name) } satisfies ApiResponse);
}

export async function handleDuplicateEntries(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await duplicateEntries(req.body?.paths) } satisfies ApiResponse);
}

export async function handleHistory(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: getMetricHistory(req.query.range) } satisfies ApiResponse);
}

export async function handlePm2(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getPm2Status() } satisfies ApiResponse);
}

export async function handleOllama(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getOllamaMonitorStatus() } satisfies ApiResponse);
}

export async function handleDocker(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getDockerStatus() } satisfies ApiResponse);
}
