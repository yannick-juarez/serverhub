import fs from 'fs/promises';
import path from 'path';
import type { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import { listFileSources } from '../connections/file-sources';
import * as assets from './files.service';
import { parseRemoteUrl, RemoteFileError } from './remote-download';
import { createRemoteFile, parseRefreshSeconds, remoteFileName, updateRemoteFile } from './remote-files.service';
import * as sources from './source-files.service';

/**
 * Files shows two kinds of spaces, told apart by the path: Assets (/assets/…) and the FTP, FTPS and SFTP servers of
 * Sources (/sources/<id>/…). Nothing else of the server has a path here.
 */
const isSource = (input: string): boolean => sources.parseSourcePath(input) !== null;

class RequestError extends Error { readonly statusCode = 400; }
function requiredPath(value: unknown, name = 'path'): string {
  if (typeof value !== 'string' || !value) throw new RequestError(`${name} is required`);
  return value;
}
/** The selected paths, all in Assets or all in sources. */
function requiredPaths(value: unknown): { paths: string[]; inSource: boolean } {
  if (!Array.isArray(value) || !value.length || value.some((item) => typeof item !== 'string' || !item)) throw new RequestError('paths is required and must be a non-empty array');
  const paths = value as string[];
  const inSource = isSource(paths[0]);
  if (paths.some((item) => isSource(item) !== inSource)) throw new RequestError('Select files of the same space.');
  return { paths, inSource };
}
const bodyOf = (req: Request): Record<string, unknown> => req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
const optionalText = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;

/** The spaces to choose from. Members see the name of a source, never how it is reached. */
export async function handleRoot(req: Request, res: Response): Promise<void> {
  const environmentId = environmentIdOf(req);
  await assets.environmentAssets(environmentId);
  res.json({ success: true, data: {
    root: assets.ASSETS_PATH, assets: assets.ASSETS_PATH,
    sources: listFileSources(environmentId).sources.map(({ id, name, protocol }) => ({ id, name, protocol, path: `${sources.SOURCES_PATH}/${id}` })),
  } });
}

export async function handleList(req: Request, res: Response): Promise<void> {
  const input = optionalText(req.query.path) ?? assets.ASSETS_PATH;
  res.json({ success: true, data: await (isSource(input) ? sources.listSourceFolder : assets.listDirectory)(environmentIdOf(req), input) });
}

export async function handleRead(req: Request, res: Response): Promise<void> {
  const input = requiredPath(req.query.path);
  const requested = Number.parseInt(String(req.query.maxBytes ?? ''), 10);
  const maxBytes = assets.readLimit(Number.isFinite(requested) ? requested : undefined);
  res.json({ success: true, data: await (isSource(input) ? sources.readSourceFile : assets.readFile)(environmentIdOf(req), input, maxBytes) });
}

export async function handleWrite(req: Request, res: Response): Promise<void> {
  const { path: value, content } = bodyOf(req);
  const input = requiredPath(value);
  if (typeof content !== 'string') throw new RequestError('path and content are required');
  await (isSource(input) ? sources.writeSourceFile : assets.writeFile)(environmentIdOf(req), input, content);
  res.json({ success: true, message: 'File saved' });
}

async function remove(req: Request, value: unknown, originals: boolean): Promise<void> {
  const { paths, inSource } = requiredPaths(value);
  if (inSource) await sources.deleteSourceEntries(environmentIdOf(req), paths);
  else await assets.deleteEntries(environmentIdOf(req), paths, { originals });
}
export async function handleDelete(req: Request, res: Response): Promise<void> {
  await remove(req, [req.query.path], req.query.originals === 'true');
  res.json({ success: true, message: 'Deleted' });
}
export async function handleDeleteMany(req: Request, res: Response): Promise<void> {
  const { paths, originals } = bodyOf(req);
  await remove(req, paths, originals === true);
  res.json({ success: true, message: 'Deleted' });
}

export async function handleDuplicate(req: Request, res: Response): Promise<void> {
  const input = requiredPath(bodyOf(req).path);
  res.json({ success: true, data: { path: await (isSource(input) ? sources.duplicateSourceEntry : assets.duplicateEntry)(environmentIdOf(req), input) } });
}

export async function handleRename(req: Request, res: Response): Promise<void> {
  const { path: value, newName } = bodyOf(req);
  const input = requiredPath(value);
  await (isSource(input) ? sources.renameSourceEntry : assets.renameEntry)(environmentIdOf(req), input, requiredPath(newName, 'newName'));
  res.json({ success: true, message: 'Renamed' });
}

async function setPermissions(req: Request, value: unknown): Promise<void> {
  const { paths, inSource } = requiredPaths(value);
  await (inSource ? sources.setSourcePermissions : assets.setEntriesPermissions)(environmentIdOf(req), paths, requiredPath(bodyOf(req).permissions, 'permissions'));
}
export async function handlePermissions(req: Request, res: Response): Promise<void> {
  await setPermissions(req, [bodyOf(req).path]);
  res.json({ success: true, message: 'Permissions updated' });
}
export async function handlePermissionsMany(req: Request, res: Response): Promise<void> {
  await setPermissions(req, bodyOf(req).paths);
  res.json({ success: true, message: 'Permissions updated' });
}

export async function handleCompress(req: Request, res: Response): Promise<void> {
  const { paths, inSource } = requiredPaths(bodyOf(req).paths);
  const archivePath = await (inSource ? sources.compressSourceEntries : assets.compressEntries)(environmentIdOf(req), paths, optionalText(bodyOf(req).archiveName));
  res.json({ success: true, data: { archivePath } });
}

async function sendArchive(req: Request, res: Response, paths: string[], inSource: boolean, name?: string): Promise<void> {
  const archive = await (inSource ? sources.archiveSourceEntries : assets.buildArchiveForDownload)(environmentIdOf(req), paths, name);
  res.download(archive.archivePath, archive.fileName, () => { void fs.rm(archive.cleanupDir, { recursive: true, force: true }); });
}

export async function handleDownload(req: Request, res: Response): Promise<void> {
  const input = requiredPath(req.query.path);
  const environmentId = environmentIdOf(req);
  if (isSource(input)) {
    if (await sources.isSourceFolder(environmentId, input)) { await sendArchive(req, res, [input], true, path.posix.basename(input)); return; }
    try {
      await sources.streamSourceFile(environmentId, input, res, ({ name, size }) => {
        res.attachment(name);
        res.type('application/octet-stream');
        if (size) res.setHeader('Content-Length', size);
      });
    } catch (error) {
      if (!res.headersSent) { res.removeHeader('Content-Length'); res.removeHeader('Content-Disposition'); throw error; }
      // Too late for an error message: an interrupted connection tells the browser that the file is incomplete.
      res.destroy();
    }
    return;
  }
  const file = await assets.resolveFilePath(environmentId, input);
  if ((await fs.stat(file)).isDirectory()) await sendArchive(req, res, [input], false, path.basename(file));
  else res.download(file, path.basename(file), { dotfiles: 'allow' });
}

export async function handleArchiveDownload(req: Request, res: Response): Promise<void> {
  const { paths, inSource } = requiredPaths(bodyOf(req).paths);
  await sendArchive(req, res, paths, inSource, optionalText(bodyOf(req).archiveName));
}

export async function handleMkdir(req: Request, res: Response): Promise<void> {
  const input = requiredPath(bodyOf(req).path);
  await (isSource(input) ? sources.createSourceFolder : assets.createDirectory)(environmentIdOf(req), input);
  res.json({ success: true, message: 'Directory created' });
}

/** POST /api/files/upload?path=<folder> – multipart `files`: stored in the folder, never overwriting (name-2.ext). */
export async function handleUpload(req: Request, res: Response): Promise<void> {
  const files = (req.files ?? []) as Express.Multer.File[];
  try {
    const folder = requiredPath(req.query.path);
    if (!files.length) throw new RequestError('No file received.');
    const paths = await (isSource(folder) ? sources.uploadToSource : assets.saveUploadedFiles)(environmentIdOf(req), folder,
      files.map((file) => ({ originalname: file.originalname, path: file.path, size: file.size })));
    res.json({ success: true, data: { paths }, message: `${paths.length} file${paths.length > 1 ? 's' : ''} uploaded` });
  } finally {
    // Whatever was not moved into the folder (an upload to a source, an error midway) leaves the temporary folder.
    await Promise.all(files.map((file) => fs.rm(file.path, { force: true }).catch(() => undefined)));
  }
}

/** A file downloaded from a web address, and downloaded again at intervals when it is in Assets. */
export async function handleRemoteFile(req: Request, res: Response): Promise<void> {
  const input = bodyOf(req);
  const environmentId = environmentIdOf(req);
  const folder = requiredPath(input.path);
  const url = parseRemoteUrl(input.url);
  const refreshSeconds = parseRefreshSeconds(input.refreshSeconds);
  if (isSource(folder)) {
    if (req.method === 'PUT' || refreshSeconds !== null) throw new RemoteFileError('Only files of Assets can be refreshed.');
    res.status(201).json({ success: true, data: { path: await sources.saveUrlToSource(environmentId, folder, remoteFileName(url, input.name), url.href) } });
    return;
  }
  await assets.checkAssetsSpace(environmentId, 1);
  if (req.method === 'PUT') {
    await updateRemoteFile(await assets.resolveRemoteFilePath(environmentId, folder), url.href, refreshSeconds, assets.checkRemoteFilePath);
    res.json({ success: true, message: 'Remote file updated.' });
    return;
  }
  const target = await assets.resolveRemoteFilePath(environmentId, path.posix.join(folder, remoteFileName(url, input.name)));
  const remote = await createRemoteFile(target, url.href, refreshSeconds, assets.checkRemoteFilePath);
  res.status(201).json({ success: true, data: { path: await assets.virtualPath(environmentId, target), remote } });
}
