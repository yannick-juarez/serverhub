import path from 'path';
import { Router, type Request, type Response } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import { requireAdmin } from '../../middleware/auth';
import { environmentIdOf } from '../../middleware/environment';
import { createTicket, readTicket, type MediaSource } from './media.service';
import { editMedia } from './media.edit';

const ticketHandler = (source: MediaSource) => async (req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await createTicket(source, req.body?.path, req.user?.username ?? '', environmentIdOf(req)) });
};

/** POST /api/media/ticket/files – file of Assets or of a source (mounted behind the folders app guard). */
export const mediaFilesTicketRouter = Router().post('/', asyncHandler(ticketHandler('files')));

/** POST /api/media/ticket/storage – any media file on the server, admins only (behind the monitoring guard). */
export const mediaStorageTicketRouter = Router().post('/', requireAdmin, asyncHandler(ticketHandler('storage')));

/**
 * GET /api/media/stream?ticket=…[&download=1] – no session header: the ticket is the credential.
 * sendFile answers Range requests, so videos seek without downloading the whole file.
 */
export const mediaStreamRouter = Router().get('/', asyncHandler(async (req: Request, res: Response) => {
  const filePath = readTicket(req.query.ticket);
  const download = req.query.download === '1';
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (path.extname(filePath).toLowerCase() === '.pdf') {
    // Browsers' built-in PDF viewers refuse to render under a sandbox or object-src 'none' policy; a PDF cannot script our origin.
    res.removeHeader('Content-Security-Policy');
  } else {
    // Uploaded SVG or HTML must never run scripts in the platform's origin.
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  }
  if (download) {
    res.download(filePath, (error) => { if (error && !res.headersSent) res.status(404).end(); });
    return;
  }
  res.sendFile(filePath, { dotfiles: 'allow', headers: { 'Content-Disposition': 'inline' } }, (error) => {
    if (error && !res.headersSent) res.status(404).json({ success: false, error: 'This file is no longer available.' });
  });
}));

const editHandler = (source: MediaSource) => async (req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await editMedia(source, req.body?.path, req.body?.edit, environmentIdOf(req)) });
};

/** POST /api/media/edit/files – crop, resize, rotate… a Folders image (or save a video frame) as a new file. */
export const mediaFilesEditRouter = Router().post('/', asyncHandler(editHandler('files')));

/** POST /api/media/edit/storage – same for any media file on the server, admins only. */
export const mediaStorageEditRouter = Router().post('/', requireAdmin, asyncHandler(editHandler('storage')));
