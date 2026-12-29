import os from 'os';
import path from 'path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  handleList,
  handleRead,
  handleWrite,
  handleDelete,
  handleDeleteMany,
  handleRename,
  handleDuplicate,
  handlePermissions,
  handlePermissionsMany,
  handleCompress,
  handleDownload,
  handleArchiveDownload,
  handleMkdir,
  handleRoot,
  handleRemoteFile,
  handleUpload,
} from './files.controller';
import { requireAuth } from '../../middleware/auth';
import { environmentIdOf, requireEnvironment } from '../../middleware/environment';
import { checkAssetsSpace } from './files.service';
import { parseSourcePath } from './source-files.service';
import { asyncHandler } from '../../middleware/asyncHandler';

const router = Router();

router.use(requireAuth, requireEnvironment);

/** Uploads land in a temporary folder first, then move into the Files folder: large 3D models never sit in memory. */
const upload = multer({
  dest: path.join(os.tmpdir(), 'serverhub-uploads'),
  limits: { fileSize: 2 * 1024 * 1024 * 1024, files: 100, fields: 0 },
  defParamCharset: 'utf8',
});
function receiveFiles(req: Request, res: Response, next: NextFunction): void {
  upload.array('files')(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ success: false, error: error.code === 'LIMIT_FILE_SIZE' ? 'A file is larger than 2 GB.' : error.message });
      return;
    }
    next(error);
  });
}
/** POST /api/files/upload?path=… – multipart `files` into a folder of Assets or of a source. */
/** Refused before a byte is stored when the environment has no room left. */
const hasRoom = asyncHandler(async (req, _res, next) => {
  if (!parseSourcePath(req.query.path)) await checkAssetsSpace(environmentIdOf(req), Number(req.headers['content-length']) || 0);
  next();
});
router.post('/upload', hasRoom, receiveFiles, asyncHandler(handleUpload));

router.post('/remote', asyncHandler(handleRemoteFile));
router.put('/remote', asyncHandler(handleRemoteFile));

/** GET  /api/files/root – the spaces to choose from: Assets and the sources */
router.get('/root', asyncHandler(handleRoot));

/** GET  /api/files?path=… – liste un dossier (/assets/… ou /sources/<id>/…) */
router.get('/', asyncHandler(handleList));

/** GET  /api/files/read?path=… – lit un fichier */
router.get('/read', asyncHandler(handleRead));

/** PUT  /api/files/write – sauvegarde un fichier */
router.put('/write', asyncHandler(handleWrite));

/** DELETE /api/files?path=… – supprime fichier ou dossier */
router.delete('/', asyncHandler(handleDelete));

/** DELETE /api/files/batch – supprime plusieurs entrées */
router.delete('/batch', asyncHandler(handleDeleteMany));

/** PATCH /api/files/rename – renomme */
router.patch('/rename', asyncHandler(handleRename));

// POST /api/files/duplicate – copies a file or folder next to itself ("name copy.ext").
router.post('/duplicate', asyncHandler(handleDuplicate));

/** PATCH /api/files/permissions – modifie les permissions */
router.patch('/permissions', asyncHandler(handlePermissions));

/** PATCH /api/files/permissions/batch – permissions en masse */
router.patch('/permissions/batch', asyncHandler(handlePermissionsMany));

/** POST /api/files/compress – compresse des fichiers/dossiers */
router.post('/compress', asyncHandler(handleCompress));

/** GET /api/files/download?path=… – télécharge un fichier ou dossier (archive) */
router.get('/download', asyncHandler(handleDownload));

/** POST /api/files/archive/download – télécharge une archive multi-sélection */
router.post('/archive/download', asyncHandler(handleArchiveDownload));

/** POST /api/files/mkdir – crée un dossier */
router.post('/mkdir', asyncHandler(handleMkdir));

/** The messages of the file system quote real paths of the server: say what happened without them. */
const FILE_ERRORS: Record<string, [number, string]> = {
  ENOENT: [404, 'This file or folder no longer exists.'], ENOTDIR: [400, 'This is not a folder.'], EISDIR: [400, 'This is a folder.'],
  EEXIST: [409, 'A file or folder already has this name.'], EACCES: [403, 'Permission denied.'], EPERM: [403, 'Permission denied.'],
  ENOSPC: [507, 'The disk is full.'], ENAMETOOLONG: [400, 'This name is too long.'], ELOOP: [400, 'This link points to itself.'],
};
router.use((error: unknown, _req: Request, _res: Response, next: NextFunction) => {
  const { code, syscall } = (error ?? {}) as NodeJS.ErrnoException;
  if (!syscall || !code) { next(error); return; }
  const [statusCode, message] = FILE_ERRORS[code] ?? [500, 'The file operation failed.'];
  next(Object.assign(new Error(message, { cause: error }), { statusCode }));
});

export { router as filesRouter };
