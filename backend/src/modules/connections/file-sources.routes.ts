import { Router, type Request } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import { requireAuth } from '../../middleware/auth';
import { canSet, environmentIdOf, requireEnvironment } from '../../middleware/environment';
import { testFileSession } from '../files/source-files.service';
import { ConnectionError } from './connections.service';
import { closeFileSessions, fileSourceError, openFileSession, readHostFingerprint } from './file-sessions';
import {
  createFileSource, deleteFileSource, listFileSources, recordFileSourceCheck, requireFileSource, updateFileSource, validateFileSource, type FileSource,
} from './file-sources';

/** /api/connections/files: the FTP, FTPS and SFTP servers of the environment. Those who can change Sources manage them. */
const router = Router();
router.use(requireAuth, requireEnvironment);
router.use((req, _res, next) => {
  if (!canSet(req, 'sources')) throw new ConnectionError('You are not allowed to manage the sources of this environment.', 403);
  next();
});

/** Opens a new session on purpose, never a pooled one: what is tested is the login. */
async function check(source: FileSource): Promise<{ folder: string; entries: number; durationMs: number }> {
  const started = Date.now();
  const session = await openFileSession(source);
  try { return { ...await testFileSession(source, session), durationMs: Date.now() - started }; }
  catch (error) { throw fileSourceError(error, source); }
  finally { session.close(); }
}
const hasDraft = (req: Request) => !!req.body && typeof req.body === 'object' && Object.keys(req.body as object).length > 0;
const draft = (environmentId: string, config: ReturnType<typeof validateFileSource>): FileSource =>
  ({ ...config, id: 'draft', environmentId, revision: '', createdAt: '', updatedAt: '', lastCheck: null });

router.get('/', (req, res) => { res.json({ success: true, data: listFileSources(environmentIdOf(req)) }); });
router.post('/host-key', asyncHandler(async (req, res) => {
  const { host, port } = (req.body ?? {}) as Record<string, unknown>;
  res.json({ success: true, data: { fingerprint: await readHostFingerprint(environmentIdOf(req), host, port) } });
}));
router.post('/test', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await check(draft(environmentIdOf(req), validateFileSource(req.body))) });
}));
router.post('/:id/test', asyncHandler(async (req, res) => {
  const source = requireFileSource(environmentIdOf(req), req.params.id);
  if (hasDraft(req)) {
    const { id: _id, environmentId, revision: _revision, createdAt: _created, updatedAt: _updated, lastCheck: _check, ...saved } = source;
    res.json({ success: true, data: await check(draft(environmentId, validateFileSource(req.body, saved))) });
    return;
  }
  try {
    const result = await check(source);
    recordFileSourceCheck(source, null);
    res.json({ success: true, data: result });
  } catch (error) { recordFileSourceCheck(source, (error as Error).message.slice(0, 500)); throw error; }
}));
router.post('/', (req, res) => { res.status(201).json({ success: true, data: createFileSource(environmentIdOf(req), req.body) }); });
router.patch('/:id', (req, res) => {
  const saved = updateFileSource(environmentIdOf(req), req.params.id, req.body);
  closeFileSessions(req.params.id);
  res.json({ success: true, data: saved });
});
router.delete('/:id', (req, res) => {
  deleteFileSource(environmentIdOf(req), req.params.id);
  closeFileSessions(req.params.id);
  res.json({ success: true, message: 'Source removed.' });
});

export { router as fileSourcesRouter };
