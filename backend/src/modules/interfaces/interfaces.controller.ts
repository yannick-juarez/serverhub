import type { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import { recordEvent, type HistoryAction, type HistoryDetail } from '../history/history.service';
import * as service from './interfaces.service';

const record = (req: Request, id: string, action: HistoryAction, detail?: HistoryDetail): void =>
  recordEvent({ kind: 'table', id, environmentId: environmentIdOf(req) }, req.user?.username ?? 'unknown', action, detail);

export function list(req: Request, res: Response): void {
  res.json({ success: true, data: service.list(environmentIdOf(req)) });
}

export function upload(req: Request, res: Response): void {
  const files = Array.isArray(req.files) ? req.files : [];
  const added = service.upload(environmentIdOf(req), req.body?.destination, files);
  for (const file of added) record(req, file.id, 'created');
  res.status(201).json({ success: true, data: added });
}

export function download(req: Request, res: Response): void {
  const file = service.get(environmentIdOf(req), req.params.id);
  res.attachment(file.name);
  res.type('application/octet-stream');
  if (file.path === null) res.send(file.data);
  else res.sendFile(file.path);
}

export function folders(req: Request, res: Response): void {
  res.json({ success: true, data: service.listFolders(environmentIdOf(req)) });
}

export function startUpload(req: Request, res: Response): void {
  res.status(201).json({ success: true, data: service.startUpload(environmentIdOf(req), req.body ?? {}) });
}

export async function receivePart(req: Request, res: Response): Promise<void> {
  await service.receivePart(environmentIdOf(req), req.params.id, Number(req.query.offset), req);
  res.json({ success: true });
}

export function completeUpload(req: Request, res: Response): void {
  const file = service.completeUpload(environmentIdOf(req), req.params.id);
  // An upload adds a file, or saves a large one again.
  record(req, file.id, file.revision > 1 ? 'edited' : 'created');
  res.status(201).json({ success: true, data: file });
}

export function cancelUpload(req: Request, res: Response): void {
  service.cancelUpload(environmentIdOf(req), req.params.id);
  res.json({ success: true });
}

export function save(req: Request, res: Response): void {
  const files = Array.isArray(req.files) ? req.files : [];
  const file = service.save(environmentIdOf(req), req.params.id, req.body?.revision, files[0]);
  record(req, file.id, 'edited');
  res.json({ success: true, data: file });
}

export function rename(req: Request, res: Response): void {
  const from = service.nameOf(environmentIdOf(req), req.params.id);
  const file = service.rename(environmentIdOf(req), req.params.id, req.body?.name);
  if (file.name !== from) record(req, file.id, 'renamed', { from, to: file.name });
  res.json({ success: true, data: file });
}

export function remove(req: Request, res: Response): void {
  service.remove(environmentIdOf(req), req.params.id);
  res.json({ success: true });
}
