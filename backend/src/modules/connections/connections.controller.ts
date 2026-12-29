import type { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import {
  createDbConnection, deleteDbConnection, listConnections, updateDbConnection,
} from './connections.service';
import { testDatabaseConnection } from './database-client';
import * as localFolders from './local-folders';

export async function handleListConnections(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await listConnections(environmentIdOf(req)) });
}
export async function handleCreateDbConnection(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: await createDbConnection(req.body, environmentIdOf(req)) });
}
export async function handleUpdateDbConnection(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await updateDbConnection(req.params.dbId, req.body, environmentIdOf(req)) });
}
export async function handleDeleteDbConnection(req: Request, res: Response): Promise<void> {
  await deleteDbConnection(req.params.dbId, environmentIdOf(req));
  res.json({ success: true, message: 'DB connection deleted' });
}
export async function handleTestDbConnection(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await testDatabaseConnection(environmentIdOf(req), req.params.dbId, req.body) });
}

export async function handleListLocalFolders(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: localFolders.listLocalFolders(environmentIdOf(req)) });
}
export async function handleCreateLocalFolder(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: await localFolders.createLocalFolder(environmentIdOf(req), req.body, { isAdmin: !!req.user?.is_admin }) });
}
export async function handleUpdateLocalFolder(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await localFolders.updateLocalFolder(environmentIdOf(req), req.params.folderId, req.body, { isAdmin: !!req.user?.is_admin }) });
}
export async function handleDeleteLocalFolder(req: Request, res: Response): Promise<void> {
  localFolders.deleteLocalFolder(environmentIdOf(req), req.params.folderId);
  res.json({ success: true, message: 'Local folder source deleted' });
}
export async function handleTestLocalFolder(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await localFolders.testLocalFolder(environmentIdOf(req), req.params.folderId, req.body, { isAdmin: !!req.user?.is_admin }) });
}
