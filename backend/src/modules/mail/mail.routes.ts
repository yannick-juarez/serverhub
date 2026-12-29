import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { canSet, requireEnvironment } from '../../middleware/environment';
import { ConnectionError } from '../connections/connections.service';
import * as accounts from './mail.accounts';
import * as imap from './mail.imap';
import { parseOutgoing, sendMessage, verifySmtp } from './mail.send';
import { countReviews, listReviews, rejectReview, restoreReview, sendReview, updateReview } from './mail.reviews';
import { readGraphMailState, writeGraphMailState } from './mail.graphState';

const environmentId = (req: Request): string => {
  if (!req.environment) throw new ConnectionError('Environment required.', 400);
  return req.environment.id;
};
const manage = (req: Request, _res: Response, next: () => void): void => {
  if (!canSet(req, 'sources')) throw new ConnectionError('You are not allowed to manage the sources of this environment.', 403);
  next();
};

/** IMAP login and folder list, then SMTP login: what a test checks. */
async function check(target: accounts.MailAccountTarget) {
  const started = Date.now();
  const folders = await imap.withImap(target, (client) => imap.listAllFolders(client));
  await verifySmtp(target);
  return { folders, durationMs: Date.now() - started };
}

/**
 * /api/connections/mail: mail accounts of the active environment (Sources → Mail).
 * Members list them (Mail, Graph pickers); administrators manage and test them.
 */
const connections = Router();
connections.use(requireAuth, requireEnvironment);
connections.get('/', (req, res) => {
  res.json({ success: true, data: accounts.listMailAccounts(environmentId(req)) });
});
/** Tests unsaved settings; `id` (optional) fills in the saved passwords of the account being edited. */
connections.post('/test', manage, asyncHandler(async (req, res) => {
  const body = (req.body ?? {}) as { id?: unknown; account?: unknown };
  const id = typeof body.id === 'string' && body.id ? body.id : undefined;
  res.json({ success: true, data: await check(accounts.draftTarget(environmentId(req), body.account, id)) });
}));
connections.post('/', manage, (req, res) => {
  res.status(201).json({ success: true, data: accounts.createMailAccount(environmentId(req), req.body) });
});
connections.patch('/:id', manage, (req, res) => {
  const updated = accounts.updateMailAccount(environmentId(req), req.params.id, req.body);
  imap.closeMailConnection(req.params.id);
  res.json({ success: true, data: updated });
});
connections.delete('/:id', manage, (req, res) => {
  accounts.deleteMailAccount(environmentId(req), req.params.id);
  imap.closeMailConnection(req.params.id);
  res.json({ success: true, message: 'Mail account removed.' });
});
connections.post('/:id/test', manage, asyncHandler(async (req, res) => {
  const scope = environmentId(req);
  try {
    const result = await check(accounts.mailAccountTarget(scope, req.params.id));
    accounts.recordMailCheck(scope, req.params.id, true, null);
    res.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof ConnectionError && error.statusCode !== 404) accounts.recordMailCheck(scope, req.params.id, false, error.message);
    throw error;
  }
}));
export { connections as mailConnectionsRouter };

// ── The Mail app ────────────────────────────────────────────────────────────────

const folderOf = (value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > 1000) throw new ConnectionError('Choose a folder.');
  return value;
};
const uidOf = (value: unknown): number => {
  const uid = Number(value);
  if (!Number.isInteger(uid) || uid < 1) throw new ConnectionError('Invalid message.');
  return uid;
};
const target = (req: Request) => accounts.mailAccountTarget(environmentId(req), req.params.id);
const FILTERS = ['all', 'unread', 'read', 'flagged'];

/** /api/mail: reading and sending with the environment's accounts, and the state of graph mailboxes. */
const router = Router();
router.get('/accounts', (req, res) => {
  res.json({ success: true, data: accounts.listMailAccounts(environmentId(req)).accounts });
});
router.get('/accounts/:id/folders', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await imap.listFolders(target(req)) });
}));
router.get('/accounts/:id/messages', asyncHandler(async (req, res) => {
  const filter = typeof req.query.filter === 'string' && FILTERS.includes(req.query.filter) ? req.query.filter as imap.MessageFilter : 'all';
  res.json({ success: true, data: await imap.listMessages(target(req), folderOf(req.query.folder), {
    offset: Number(req.query.offset) || 0, limit: Number(req.query.limit) || 50, filter,
    search: typeof req.query.search === 'string' ? req.query.search : '',
  }) });
}));
router.get('/accounts/:id/message', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await imap.getMessage(target(req), folderOf(req.query.folder), uidOf(req.query.uid), req.query.markSeen !== '0') });
}));
router.get('/accounts/:id/attachment', asyncHandler(async (req, res) => {
  const index = Number(req.query.index);
  if (!Number.isInteger(index) || index < 0) throw new ConnectionError('Invalid attachment.');
  const file = await imap.getAttachment(target(req), folderOf(req.query.folder), uidOf(req.query.uid), index);
  // Always a download: an attachment never runs as a page of ServerHub.
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('X-Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(file.content);
}));
router.post('/accounts/:id/flags', asyncHandler(async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  await imap.setFlags(target(req), folderOf(body.folder), imap.validUids(body.uids), { seen: body.seen, flagged: body.flagged });
  res.json({ success: true });
}));
router.post('/accounts/:id/move', asyncHandler(async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  await imap.moveMessages(target(req), folderOf(body.folder), imap.validUids(body.uids), folderOf(body.to));
  res.json({ success: true });
}));
router.post('/accounts/:id/delete', asyncHandler(async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  res.json({ success: true, data: await imap.deleteMessages(target(req), folderOf(body.folder), imap.validUids(body.uids)) });
}));
/** Sends a message; `graphRecord` ({ graphId, nodeId, key }) marks the graph message replied to as replied. */
router.post('/accounts/:id/send', asyncHandler(async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { graphRecord, ...message } = body;
  const result = await sendMessage(target(req), parseOutgoing(message));
  if (graphRecord && typeof graphRecord === 'object') {
    const record = graphRecord as Record<string, unknown>;
    try { writeGraphMailState(environmentId(req), { graphId: record.graphId, nodeId: record.nodeId, keys: [record.key], replied: true, seen: true }); }
    catch { /* the message is sent: a bad record reference must not report a failure */ }
  }
  res.json({ success: true, data: result });
}));
router.get('/graph-state', (req, res) => {
  res.json({ success: true, data: readGraphMailState(environmentId(req), req.query.graphId, req.query.nodeId) });
});
router.post('/graph-state', (req, res) => {
  writeGraphMailState(environmentId(req), req.body);
  res.json({ success: true });
});
// ── To review: messages written by graphs, sent once someone approves them ─────
router.get('/reviews', (req, res) => {
  res.json({ success: true, data: listReviews(environmentId(req), req.query.status === 'decided' ? 'decided' : 'waiting') });
});
router.get('/reviews/count', (req, res) => {
  res.json({ success: true, data: { waiting: countReviews(environmentId(req)) } });
});
router.patch('/reviews/:id', (req, res) => {
  res.json({ success: true, data: updateReview(environmentId(req), req.params.id, req.body) });
});
router.post('/reviews/:id/send', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await sendReview(environmentId(req), req.params.id, req.user?.username ?? 'unknown') });
}));
router.post('/reviews/:id/reject', (req, res) => {
  res.json({ success: true, data: rejectReview(environmentId(req), req.params.id, req.user?.username ?? 'unknown') });
});
router.post('/reviews/:id/restore', (req, res) => {
  res.json({ success: true, data: restoreReview(environmentId(req), req.params.id) });
});
export { router as mailRouter };
