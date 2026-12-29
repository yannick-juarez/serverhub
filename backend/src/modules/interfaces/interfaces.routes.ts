import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './interfaces.controller';

const router = Router();
/** Small files in one request; bigger ones go through /uploads. */
const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: 10 * 1024 * 1024, files: 5, fields: 1 },
}).array('files', 5);

router.get('/files', asyncHandler(controller.list));
router.get('/files/:id', asyncHandler(controller.download));
function receiveFiles(req: Request, res: Response, next: NextFunction): void {
  upload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ success: false, error: error.message });
      return;
    }
    next(error);
  });
}

router.post('/files', receiveFiles, asyncHandler(controller.upload));
router.put('/files/:id', receiveFiles, asyncHandler(controller.save));
router.patch('/files/:id', asyncHandler(controller.rename));
router.delete('/files/:id', asyncHandler(controller.remove));

/** Folders of Assets, where files are stored. */
router.get('/folders', asyncHandler(controller.folders));

/** Files of any size: start, send the bytes in parts (`?offset=`), then complete. */
router.post('/uploads', asyncHandler(controller.startUpload));
router.put('/uploads/:id', asyncHandler(controller.receivePart));
router.post('/uploads/:id/complete', asyncHandler(controller.completeUpload));
router.delete('/uploads/:id', asyncHandler(controller.cancelUpload));

export { router as interfacesRouter };
