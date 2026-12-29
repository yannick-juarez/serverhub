import { getMailAccount, mailAccountTarget } from '../mail/mail.accounts';
import { readMessagesForGraph, type MessageFilter } from '../mail/mail.imap';

/**
 * Mail nodes of Graph: a mail account of Sources, then the messages of one of its folders. The server's answer is
 * reused for `cacheTtl` seconds (by account, settings and account version), so editing the graph does not read the
 * mailbox on every run; simultaneous runs share one read.
 */
export class MailNodeError extends Error {}

export const MAIL_COLUMNS = ['key', 'date', 'from', 'fromName', 'replyTo', 'to', 'cc', 'subject', 'text', 'html', 'read', 'flagged', 'answered',
  'attachments', 'accountId', 'folder', 'uid', 'messageId'];
const MAX_MESSAGES = 2000;
const cache = new Map<string, { at: number; rows: Promise<Record<string, unknown>[]> }>();

export function mailAccountInfo(environmentId: string, id: string): { name: string; email: string } {
  try {
    const account = getMailAccount(environmentId, id);
    return { name: account.name, email: account.email };
  } catch (error) { throw new MailNodeError((error as Error).message); }
}

export async function mailMessages(environmentId: string, accountId: string, config: Record<string, unknown>, warnings: string[]): Promise<Record<string, unknown>[]> {
  let target;
  try { target = mailAccountTarget(environmentId, accountId); } catch (error) { throw new MailNodeError((error as Error).message); }
  const folder = typeof config.folder === 'string' && config.folder.trim() ? config.folder.trim() : 'INBOX';
  const filter = (['all', 'unread', 'read', 'flagged'].includes(String(config.filter)) ? config.filter : 'all') as MessageFilter;
  const search = typeof config.search === 'string' ? config.search.trim().slice(0, 200) : '';
  const days = Math.max(0, Math.floor(Number(config.days ?? 30) || 0));
  const requested = Math.floor(Number(config.limit ?? 100) || 100);
  const limit = Math.min(MAX_MESSAGES, Math.max(1, requested));
  if (requested > MAX_MESSAGES) warnings.push(`Keep at most is capped at ${MAX_MESSAGES.toLocaleString('en')} messages.`);
  const bodies = config.bodies !== false;
  const order = config.order === 'oldest' ? 'oldest' : 'newest';
  const ttl = Math.max(0, Number(config.cacheTtl ?? 120) || 0) * 1000;
  const key = JSON.stringify([environmentId, accountId, target.version, folder, filter, search, days, limit, bodies, order]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.rows;
  const rows = readMessagesForGraph(target, { folder, filter, search, days, limit, bodies, order });
  cache.set(key, { at: Date.now(), rows });
  if (cache.size > 64) cache.delete(cache.keys().next().value as string);
  try { return await rows; }
  catch (error) {
    cache.delete(key);
    throw new MailNodeError((error as Error).message);
  }
}
