import { Router, type Request, type Response } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import { allowsRequest, environmentIdOf, refuseApp } from '../../middleware/environment';
import { AssetError, listAssets, resolveAssetLink, type AssetKind } from './assets.service';
import { createBinding, deleteBinding, listBindings, updateBinding } from './assets.bindings';

const KINDS: AssetKind[] = ['model', 'image', 'video', 'audio', 'document', 'other'];

/** GET /api/assets?kind=model – the assets apps can use, each with its capability link (session required). */
export const assetsRouter = Router();
/** Bindings join files of the common Assets to graph outputs: only for the environments that have it. */
const shared = (req: Request): boolean => req.environment?.serverAccess !== false;
assetsRouter.use((req, res, next) => {
  if (req.method !== 'GET' && !shared(req)) throw new AssetError('This environment has no access to the common Assets.', 403);
  if (req.method === 'GET' || !req.environment || allowsRequest(req, 'folders')) next();
  else refuseApp(req, res, 'folders');
});
assetsRouter.get('/', asyncHandler(async (req: Request, res: Response) => {
  const kind = typeof req.query.kind === 'string' && req.query.kind ? req.query.kind : undefined;
  if (kind && !KINDS.includes(kind as AssetKind)) throw new AssetError(`Unknown asset kind: use ${KINDS.join(', ')}.`);
  res.json({ success: true, data: await listAssets(environmentIdOf(req), kind as AssetKind | undefined) });
}));

/** Asset bindings: 3D models and images joined to the rows of Orbits / Locations outputs by a where clause. `?asset=` narrows to one file. */
assetsRouter.get('/bindings', asyncHandler(async (req: Request, res: Response) => {
  const asset = typeof req.query.asset === 'string' && req.query.asset ? req.query.asset : undefined;
  res.json({ success: true, data: shared(req) ? await listBindings(asset) : [] });
}));
assetsRouter.post('/bindings', asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await createBinding(environmentIdOf(req), req.body) });
}));
assetsRouter.put('/bindings/:id', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await updateBinding(environmentIdOf(req), req.params.id, req.body) });
}));
assetsRouter.delete('/bindings/:id', asyncHandler(async (req: Request, res: Response) => {
  await deleteBinding(req.params.id);
  res.json({ success: true });
}));
assetsRouter.use((error: unknown, _req: Request, res: Response, next: (error?: unknown) => void) => {
  if (error instanceof AssetError) { res.status(error.statusCode).json({ success: false, error: error.message }); return; }
  next(error);
});

/**
 * GET /api/assets/f/<folder token>/<path> – an asset's bytes, without a session header (the signed link is the
 * permission), so <img>, <video> and Cesium can load it. Ranges and content types come from sendFile.
 */
export const assetFilesRouter = Router();
assetFilesRouter.get(/^\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43})\/(.+)$/, asyncHandler(async (req: Request, res: Response) => {
  const params = req.params as unknown as Record<string, string>;
  try {
    const file = await resolveAssetLink(params[0], params[1]);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // SVG and HTML-like files are shown, never run as a page of this origin.
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.sendFile(file, { dotfiles: 'deny' });
  } catch (error) {
    if (error instanceof AssetError) { res.status(error.statusCode).json({ success: false, error: error.message }); return; }
    throw error;
  }
}));
