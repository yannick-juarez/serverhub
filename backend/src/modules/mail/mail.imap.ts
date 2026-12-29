import { isIP } from 'net';
import { reachableHost } from '../connections/network';
import { ImapFlow, type FetchMessageObject, type ListResponse, type MessageAddressObject, type MessageStructureObject, type SearchObject } from 'imapflow';
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { ConnectionError } from '../connections/connections.service';
import type { MailAccountTarget } from './mail.accounts';

/**
 * IMAP side of Mail: one pooled connection per account (closed after a few idle minutes, replaced when the account is
 * edited), folders, paged message lists with a text preview, a message parsed for display, flags, moves, attachments.
 */
export type Address = { name: string; address: string };
export type MailFolder = {
  path: string; name: string; delimiter: string; specialUse: string | null; depth: number; messages: number; unseen: number;
};
export type MessageSummary = {
  uid: number; messageId: string; subject: string; from: Address | null; to: Address[]; cc: Address[]; date: string;
  seen: boolean; flagged: boolean; answered: boolean; hasAttachments: boolean; size: number; snippet: string;
};
export type MessageList = { folder: string; total: number; unseen: number; offset: number; messages: MessageSummary[] };
export type MessageFilter = 'all' | 'unread' | 'read' | 'flagged';
export type AttachmentInfo = { index: number; filename: string; contentType: string; size: number; inline: boolean; cid: string | null };
export type FullMessage = {
  uid: number; folder: string; messageId: string; inReplyTo: string; references: string[]; subject: string; date: string;
  from: Address[]; to: Address[]; cc: Address[]; bcc: Address[]; replyTo: Address[];
  html: string | null; text: string; seen: boolean; flagged: boolean; answered: boolean; size: number;
  attachments: AttachmentInfo[]; listUnsubscribe: string | null;
};

const IDLE_CLOSE = 4 * 60_000;
const SNIPPET_LENGTH = 220;
const MAX_PAGE = 200;
/** Inline images (cid:) larger than this in total stay out of the page, shown as attachments only. */
const MAX_INLINE_BYTES = 8 * 1024 * 1024;

export class MailError extends ConnectionError {}

function clientFor(target: MailAccountTarget, host: string): ImapFlow {
  const { imap } = target;
  return new ImapFlow({
    host, ...(host === imap.host || isIP(imap.host) ? {} : { servername: imap.host }), port: imap.port, secure: imap.security === 'tls',
    // starttls must upgrade (credentials never in clear); none stays in clear text, as asked.
    doSTARTTLS: imap.security === 'starttls' ? true : imap.security === 'none' ? false : undefined,
    auth: { user: imap.user, pass: imap.password },
    tls: { rejectUnauthorized: !target.allowSelfSigned },
    logger: false, disableAutoIdle: true,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 120_000,
    clientInfo: { name: 'ServerHub Mail' },
  });
}

/** A readable reason from an IMAP failure (wrong password, unreachable server, certificate…). */
export function imapReason(error: unknown): string {
  const value = error as { message?: string; responseText?: string; authenticationFailed?: boolean; code?: string };
  if (value?.authenticationFailed) return `The IMAP server refused the login${value.responseText ? `: ${value.responseText}` : ''}. Check the user and password (many providers need an app password).`;
  if (value?.code === 'ENOTFOUND') return 'The IMAP server was not found: check its name.';
  if (value?.code === 'ECONNREFUSED') return 'The IMAP server refused the connection: check the port and security.';
  if (value?.code === 'ETIMEDOUT' || value?.code === 'CONNECT_TIMEOUT' || value?.code === 'GREETING_TIMEOUT') return 'The IMAP server did not answer in time: check the port and security.';
  if (/self[- ]signed|certificate/i.test(value?.message ?? '')) return `${value?.message}. For a server of the local network, allow self-signed certificates.`;
  return value?.responseText || value?.message || 'The IMAP server could not be reached.';
}

type PoolEntry = { version: string; client: ImapFlow; ready: Promise<void>; busy: number; timer?: NodeJS.Timeout };
const pool = new Map<string, PoolEntry>();

function release(id: string, entry: PoolEntry): void {
  if (pool.get(id) === entry) pool.delete(id);
  if (entry.timer) clearTimeout(entry.timer);
  entry.client.logout().catch(() => entry.client.close());
}

function entryFor(target: MailAccountTarget, host: string): PoolEntry {
  const current = pool.get(target.id);
  if (current && current.version === target.version && (current.client.usable || current.busy > 0)) return current;
  if (current) release(target.id, current);
  const client = clientFor(target, host);
  const entry: PoolEntry = { version: target.version, client, busy: 0, ready: client.connect() };
  // A connection that fails or drops leaves the pool: the next request opens a new one.
  entry.ready.catch(() => { if (pool.get(target.id) === entry) pool.delete(target.id); });
  client.on('close', () => { if (pool.get(target.id) === entry) pool.delete(target.id); });
  client.on('error', () => { if (pool.get(target.id) === entry) pool.delete(target.id); });
  pool.set(target.id, entry);
  return entry;
}

/** Runs `fn` with the account's connection; drafts (tests) get their own, closed afterwards. */
export async function withImap<T>(target: MailAccountTarget, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const host = await reachableHost(target.environmentId, target.imap.host);
  if (target.id === 'draft') {
    const client = clientFor(target, host);
    try {
      await client.connect().catch((error) => { throw new MailError(imapReason(error), 400); });
      return await fn(client);
    } finally { await client.logout().catch(() => client.close()); }
  }
  const entry = entryFor(target, host);
  entry.busy++;
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = undefined; }
  try {
    await entry.ready.catch((error) => { throw new MailError(imapReason(error), 502); });
    return await fn(entry.client);
  } catch (error) {
    if (error instanceof ConnectionError) throw error;
    const value = error as { mailboxMissing?: boolean; responseText?: string; message?: string };
    if (value?.mailboxMissing) throw new MailError('This folder no longer exists on the server.', 404);
    throw new MailError(imapReason(error), 502);
  } finally {
    entry.busy--;
    if (entry.busy === 0 && pool.get(target.id) === entry) {
      entry.timer = setTimeout(() => release(target.id, entry), IDLE_CLOSE);
      entry.timer.unref();
    }
  }
}

/** Closes the pooled connection of an account (removed or edited). */
export function closeMailConnection(id: string): void {
  const entry = pool.get(id);
  if (entry) release(id, entry);
}
/** Closes every pooled connection (shutdown, tests). */
export function closeAllMailConnections(): void {
  for (const [id, entry] of [...pool]) release(id, entry);
}

async function inFolder<T>(client: ImapFlow, folder: string, fn: () => Promise<T>, readOnly = false): Promise<T> {
  const lock = await client.getMailboxLock(folder, { readOnly });
  try { return await fn(); } finally { lock.release(); }
}

// ── Folders ──────────────────────────────────────────────────────────────────────

const SPECIAL_ORDER = ['\\Inbox', '\\Flagged', '\\Drafts', '\\Sent', '\\Archive', '\\All', '\\Junk', '\\Trash'];

function folderOf(item: ListResponse): MailFolder {
  return {
    path: item.path, name: item.name, delimiter: item.delimiter, depth: item.parent.length,
    specialUse: item.specialUse ?? (item.path.toUpperCase() === 'INBOX' ? '\\Inbox' : null),
    messages: item.status?.messages ?? 0, unseen: item.status?.unseen ?? 0,
  };
}

/** Every selectable folder (with counts when `counts`), special ones first. */
export async function listAllFolders(client: ImapFlow, counts = true): Promise<MailFolder[]> {
  const listed = await client.list(counts ? { statusQuery: { messages: true, unseen: true } } : undefined);
  const rank = (folder: MailFolder) => {
    const index = folder.specialUse ? SPECIAL_ORDER.indexOf(folder.specialUse) : -1;
    return index < 0 ? SPECIAL_ORDER.length : index;
  };
  return listed.filter((item) => !item.flags.has('\\Noselect') && !item.flags.has('\\NonExistent')).map(folderOf)
    .sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }));
}

/** The folders shown for an account: its chosen boxes (inbox always), or all of them. */
export async function listFolders(target: MailAccountTarget): Promise<MailFolder[]> {
  return withImap(target, async (client) => {
    const folders = await listAllFolders(client);
    if (!target.mailboxes.length) return folders;
    const chosen = new Set(target.mailboxes);
    return folders.filter((folder) => folder.specialUse === '\\Inbox' || chosen.has(folder.path));
  });
}

/** The path of a special folder (Sent, Trash…), if the server has one. */
export async function specialFolder(client: ImapFlow, use: string): Promise<string | null> {
  const folders = await listAllFolders(client, false);
  const named: Record<string, RegExp> = {
    '\\Sent': /^(sent|sent items|sent messages|envoy[ée]s|[ée]l[ée]ments envoy[ée]s|messages envoy[ée]s)$/i,
    '\\Trash': /^(trash|deleted|deleted items|deleted messages|corbeille|bin)$/i,
    '\\Drafts': /^(drafts|brouillons)$/i,
    '\\Archive': /^(archive|archives)$/i,
    '\\Junk': /^(junk|spam|junk e-mail|courrier ind[ée]sirable|ind[ée]sirables)$/i,
  };
  return folders.find((folder) => folder.specialUse === use)?.path
    ?? folders.find((folder) => named[use]?.test(folder.name))?.path ?? null;
}

// ── Lists ────────────────────────────────────────────────────────────────────────

const addressOf = (item?: MessageAddressObject): Address | null => item?.address || item?.name
  ? { name: item.name?.trim() ?? '', address: item.address?.trim().toLowerCase() ?? '' } : null;
const addresses = (items?: MessageAddressObject[]): Address[] => (items ?? []).map(addressOf).filter((item): item is Address => !!item);
const isoDate = (value: unknown): string => {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
};

function walk(node: MessageStructureObject | undefined, visit: (node: MessageStructureObject) => void): void {
  if (!node) return;
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
}
function isAttachment(node: MessageStructureObject): boolean {
  if (node.disposition === 'attachment') return true;
  const type = node.type.toLowerCase();
  return !type.startsWith('multipart/') && !type.startsWith('text/') && type !== 'message/delivery-status' && node.disposition !== 'inline' && !node.id;
}
/** The part holding the readable text: the first text/plain that is not an attachment, else the first text/html. */
function textPart(structure: MessageStructureObject | undefined): { key: string; html: boolean; encoding: string; charset: string } | null {
  let plain: MessageStructureObject | undefined;
  let html: MessageStructureObject | undefined;
  walk(structure, (node) => {
    if (node.disposition === 'attachment') return;
    if (!plain && node.type.toLowerCase() === 'text/plain') plain = node;
    if (!html && node.type.toLowerCase() === 'text/html') html = node;
  });
  const chosen = plain ?? html;
  if (!chosen) return null;
  return { key: chosen.part ?? '1', html: chosen === html && !plain, encoding: (chosen.encoding ?? '').toLowerCase(), charset: chosen.parameters?.charset ?? 'utf-8' };
}

function decodeQuotedPrintable(text: string): Buffer {
  const bytes: number[] = [];
  const source = text.replace(/=\r?\n/g, '');
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === '=' && /^[0-9A-Fa-f]{2}$/.test(source.slice(index + 1, index + 3))) { bytes.push(parseInt(source.slice(index + 1, index + 3), 16)); index += 2; }
    else bytes.push(...Buffer.from(char, 'latin1'));
  }
  return Buffer.from(bytes);
}
function decodeText(raw: Buffer, encoding: string, charset: string): string {
  let bytes = raw;
  if (encoding === 'base64') {
    // A preview is cut mid-stream: only whole 4-character groups decode cleanly.
    const clean = raw.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, '');
    bytes = Buffer.from(clean.slice(0, clean.length - (clean.length % 4)), 'base64');
  }
  else if (encoding === 'quoted-printable') bytes = decodeQuotedPrintable(raw.toString('latin1'));
  try { return new TextDecoder(charset, { fatal: false }).decode(bytes); } catch { return bytes.toString('utf8'); }
}
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function htmlToText(html: string): string {
  return html.replace(/<(style|script|head|title)[\s\S]*?(<\/\1>|$)/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]*>?/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (entity, code: string) => code[0] === '#'
      ? String.fromCodePoint(parseInt(code.slice(code[1] === 'x' || code[1] === 'X' ? 2 : 1), code[1] === 'x' || code[1] === 'X' ? 16 : 10) || 32)
      : ENTITIES[code.toLowerCase()] ?? entity);
}
function snippetOf(raw: Buffer, part: NonNullable<ReturnType<typeof textPart>>): string {
  let text = decodeText(raw, part.encoding, part.charset);
  if (part.html) text = htmlToText(text);
  // Quoted replies (> …) and signatures add nothing to a preview.
  text = text.split(/\r?\n/).filter((line) => !line.trim().startsWith('>')).join(' ');
  return text.replace(/[\u200B-\u200D\uFEFF\u034F\u00AD]/g, '').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_LENGTH);
}

const snippets = new Map<string, string>();
function remember(key: string, value: string): void {
  if (snippets.size > 20_000) snippets.delete(snippets.keys().next().value as string);
  snippets.set(key, value);
}

function summaryOf(message: FetchMessageObject, snippet: string): MessageSummary {
  const envelope = message.envelope ?? {};
  let hasAttachments = false;
  walk(message.bodyStructure, (node) => { if (isAttachment(node)) hasAttachments = true; });
  const flags = message.flags ?? new Set<string>();
  return {
    uid: message.uid, messageId: envelope.messageId ?? '', subject: envelope.subject ?? '',
    from: addressOf(envelope.from?.[0]), to: addresses(envelope.to), cc: addresses(envelope.cc),
    date: isoDate(envelope.date ?? message.internalDate) || isoDate(message.internalDate),
    seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), answered: flags.has('\\Answered'),
    hasAttachments, size: message.size ?? 0, snippet,
  };
}

/** Fetches the summaries of these UIDs (newest first) and their text previews, read in a few batched requests. */
async function summaries(client: ImapFlow, target: MailAccountTarget, folder: string, uids: number[], withSnippets: boolean): Promise<MessageSummary[]> {
  if (!uids.length) return [];
  const fetched = await client.fetchAll(uids, { uid: true, envelope: true, flags: true, internalDate: true, size: true, bodyStructure: true }, { uid: true });
  const validity = String(client.mailbox && typeof client.mailbox === 'object' ? client.mailbox.uidValidity : '');
  const cacheKey = (uid: number) => `${target.id}:${folder}:${validity}:${uid}`;
  const texts = new Map<number, string>();
  if (withSnippets) {
    // One request per text part name ("1", "1.1"…): usually two or three for a page.
    const byPart = new Map<string, { uid: number; part: NonNullable<ReturnType<typeof textPart>> }[]>();
    for (const message of fetched) {
      const cached = snippets.get(cacheKey(message.uid));
      if (cached !== undefined) { texts.set(message.uid, cached); continue; }
      const part = textPart(message.bodyStructure);
      if (!part) { texts.set(message.uid, ''); continue; }
      byPart.set(part.key, [...(byPart.get(part.key) ?? []), { uid: message.uid, part }]);
    }
    for (const [key, items] of byPart) {
      const bodies = await client.fetchAll(items.map((item) => item.uid), { uid: true, bodyParts: [{ key, maxLength: 3072 }] }, { uid: true }).catch(() => []);
      for (const body of bodies) {
        const item = items.find((entry) => entry.uid === body.uid);
        const raw = body.bodyParts?.get(key) ?? body.bodyParts?.values().next().value;
        if (!item || !raw) continue;
        const snippet = snippetOf(raw, item.part);
        texts.set(body.uid, snippet);
        remember(cacheKey(body.uid), snippet);
      }
    }
  }
  return fetched.map((message) => summaryOf(message, texts.get(message.uid) ?? ''))
    .sort((a, b) => b.uid - a.uid);
}

function searchQuery(filter: MessageFilter, search: string, since?: Date): SearchObject {
  const query: SearchObject = {};
  if (filter === 'unread') query.seen = false;
  if (filter === 'read') query.seen = true;
  if (filter === 'flagged') query.flagged = true;
  if (since) query.since = since;
  const text = search.trim();
  if (text) query.or = [{ subject: text }, { from: text }, { to: text }, { body: text }];
  if (!Object.keys(query).length) query.all = true;
  return query;
}

/** A page of a folder, newest first. Without filter nor search, read by position (no SEARCH). */
export async function listMessages(target: MailAccountTarget, folder: string, options: { offset?: number; limit?: number; filter?: MessageFilter; search?: string }): Promise<MessageList> {
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(options.limit ?? 50)));
  const filter = options.filter ?? 'all';
  const search = (options.search ?? '').slice(0, 200);
  return withImap(target, (client) => inFolder(client, folder, async () => {
    const mailbox = client.mailbox;
    if (!mailbox || typeof mailbox !== 'object') throw new MailError('The folder could not be opened.', 502);
    const exists = mailbox.exists;
    const status = await client.status(folder, { unseen: true }).catch(() => false as const);
    const unseen = status ? status.unseen ?? 0 : 0;
    let uids: number[];
    let total: number;
    if (filter === 'all' && !search) {
      total = exists;
      if (offset >= exists) return { folder, total, unseen, offset, messages: [] };
      const last = exists - offset;
      const first = Math.max(1, last - limit + 1);
      const positions = await client.fetchAll(`${first}:${last}`, { uid: true });
      uids = positions.map((item) => item.uid);
    } else {
      const found = await client.search(searchQuery(filter, search), { uid: true });
      const sorted = (found || []).sort((a, b) => b - a);
      total = sorted.length;
      uids = sorted.slice(offset, offset + limit);
    }
    return { folder, total, unseen, offset, messages: await summaries(client, target, folder, uids, true) };
  }, true));
}

// ── One message ─────────────────────────────────────────────────────────────────

const parsedCache = new Map<string, { parsed: ParsedMail; flags: Set<string>; size: number }>();
const listOf = (value: AddressObject | AddressObject[] | undefined): Address[] =>
  (Array.isArray(value) ? value : value ? [value] : []).flatMap((item) => item.value)
    .flatMap((item) => item.group ? item.group : [item])
    .map((item) => ({ name: item.name?.trim() ?? '', address: item.address?.trim().toLowerCase() ?? '' })).filter((item) => item.address || item.name);

async function parsedMessage(client: ImapFlow, target: MailAccountTarget, folder: string, uid: number) {
  const validity = String(client.mailbox && typeof client.mailbox === 'object' ? client.mailbox.uidValidity : '');
  const key = `${target.id}:${target.version}:${folder}:${validity}:${uid}`;
  const fetched = await client.fetchOne(String(uid), { uid: true, flags: true, size: true, ...(parsedCache.has(key) ? {} : { source: true }) }, { uid: true });
  if (!fetched) throw new MailError('This message no longer exists (moved or deleted).', 404);
  let entry = parsedCache.get(key);
  if (!entry) {
    if (!fetched.source) throw new MailError('The server sent no content for this message.', 502);
    entry = { parsed: await simpleParser(fetched.source, { skipImageLinks: true }), flags: new Set(), size: fetched.size ?? fetched.source.length };
    if (parsedCache.size >= 24) parsedCache.delete(parsedCache.keys().next().value as string);
    parsedCache.set(key, entry);
  }
  entry.flags = fetched.flags ?? new Set();
  return entry;
}

/** Replaces cid: references by the inline images themselves, so the page shows them without another request. */
function inlineImages(html: string, parsed: ParsedMail): string {
  let budget = MAX_INLINE_BYTES;
  const byCid = new Map(parsed.attachments.filter((item) => item.cid).map((item) => [item.cid!.replace(/^<|>$/g, ''), item]));
  return html.replace(/cid:([^"'\s)>]+)/gi, (whole, cid: string) => {
    const item = byCid.get(decodeURIComponent(cid));
    if (!item || item.size > budget || !/^image\//i.test(item.contentType)) return whole;
    budget -= item.size;
    return `data:${item.contentType};base64,${item.content.toString('base64')}`;
  });
}

/** A message ready to show: HTML (inline images resolved) or text, addresses, attachments. Opening it marks it read. */
export async function getMessage(target: MailAccountTarget, folder: string, uid: number, markSeen = true): Promise<FullMessage> {
  return withImap(target, (client) => inFolder(client, folder, async () => {
    const { parsed, flags, size } = await parsedMessage(client, target, folder, uid);
    if (markSeen && !flags.has('\\Seen')) {
      await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => undefined);
      flags.add('\\Seen');
    }
    const references = Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [];
    const unsubscribe = parsed.headers.get('list-unsubscribe');
    return {
      uid, folder, messageId: parsed.messageId ?? '', inReplyTo: parsed.inReplyTo ?? '', references,
      subject: parsed.subject ?? '', date: isoDate(parsed.date) || '',
      from: listOf(parsed.from), to: listOf(parsed.to), cc: listOf(parsed.cc), bcc: listOf(parsed.bcc), replyTo: listOf(parsed.replyTo),
      html: typeof parsed.html === 'string' && parsed.html.trim() ? inlineImages(parsed.html, parsed) : null,
      text: parsed.text ?? (typeof parsed.html === 'string' ? htmlToText(parsed.html) : ''),
      seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), answered: flags.has('\\Answered'), size,
      attachments: parsed.attachments.map((item, index) => ({
        index, filename: item.filename || `attachment-${index + 1}`, contentType: item.contentType, size: item.size,
        inline: item.contentDisposition === 'inline' && !!item.cid, cid: item.cid ?? null,
      })),
      listUnsubscribe: typeof unsubscribe === 'string' ? unsubscribe : null,
    };
  }));
}

export async function getAttachment(target: MailAccountTarget, folder: string, uid: number, index: number): Promise<{ filename: string; contentType: string; content: Buffer }> {
  return withImap(target, (client) => inFolder(client, folder, async () => {
    const { parsed } = await parsedMessage(client, target, folder, uid);
    const item = parsed.attachments[index];
    if (!item) throw new MailError('Attachment not found.', 404);
    return { filename: item.filename || `attachment-${index + 1}`, contentType: item.contentType || 'application/octet-stream', content: item.content };
  }, true));
}

// ── Changes ─────────────────────────────────────────────────────────────────────

const FLAGS: Record<string, string> = { seen: '\\Seen', flagged: '\\Flagged', answered: '\\Answered' };
export function validUids(value: unknown): number[] {
  if (!Array.isArray(value) || !value.length || value.length > 1000 || value.some((uid) => !Number.isInteger(uid) || uid < 1)) {
    throw new MailError('Choose one or more messages.');
  }
  return value as number[];
}

/** Sets or clears flags: `{ seen: true, flagged: false }`. */
export async function setFlags(target: MailAccountTarget, folder: string, uids: number[], changes: Record<string, unknown>): Promise<void> {
  const add = Object.entries(changes).filter(([key, value]) => FLAGS[key] && value === true).map(([key]) => FLAGS[key]);
  const remove = Object.entries(changes).filter(([key, value]) => FLAGS[key] && value === false).map(([key]) => FLAGS[key]);
  if (!add.length && !remove.length) throw new MailError('Nothing to change.');
  await withImap(target, (client) => inFolder(client, folder, async () => {
    if (add.length) await client.messageFlagsAdd(uids, add, { uid: true });
    if (remove.length) await client.messageFlagsRemove(uids, remove, { uid: true });
  }));
}

export async function moveMessages(target: MailAccountTarget, folder: string, uids: number[], destination: string): Promise<void> {
  if (destination === folder) return;
  await withImap(target, (client) => inFolder(client, folder, async () => {
    const result = await client.messageMove(uids, destination, { uid: true });
    if (!result) throw new MailError('The server refused to move these messages.', 502);
  }));
}

/** Moves to the Trash; in the Trash itself (or without one), deletes for good. */
export async function deleteMessages(target: MailAccountTarget, folder: string, uids: number[]): Promise<{ permanently: boolean }> {
  return withImap(target, async (client) => {
    const trash = await specialFolder(client, '\\Trash');
    return inFolder(client, folder, async () => {
      if (trash && trash !== folder) {
        const moved = await client.messageMove(uids, trash, { uid: true });
        if (!moved) throw new MailError('The server refused to move these messages to the Trash.', 502);
        return { permanently: false };
      }
      await client.messageDelete(uids, { uid: true });
      return { permanently: true };
    });
  });
}

/** Saves a sent message into the Sent folder (most servers do not do it for SMTP). */
export async function appendToSent(target: MailAccountTarget, raw: Buffer): Promise<string | null> {
  return withImap(target, async (client) => {
    const sent = await specialFolder(client, '\\Sent');
    if (!sent) return null;
    await client.append(sent, raw, ['\\Seen']);
    return sent;
  });
}

// ── For Graph ───────────────────────────────────────────────────────────────────

export type GraphMailOptions = { folder: string; filter: MessageFilter; search: string; days: number; limit: number; bodies: boolean; order?: 'newest' | 'oldest' };

/** Messages of a folder as rows for Graph (newest or oldest first), bodies included when asked (parsed one by one). */
export async function readMessagesForGraph(target: MailAccountTarget, options: GraphMailOptions): Promise<Record<string, unknown>[]> {
  return withImap(target, (client) => inFolder(client, options.folder, async () => {
    const since = options.days > 0 ? new Date(Date.now() - options.days * 86_400_000) : undefined;
    const found = await client.search(searchQuery(options.filter, options.search, since), { uid: true });
    // UIDs grow with arrival in the folder: the newest (or oldest) ones are kept, and listed in that order.
    const uids = (found || []).sort((a, b) => options.order === 'oldest' ? a - b : b - a).slice(0, options.limit);
    const list = await summaries(client, target, options.folder, uids, !options.bodies);
    if (options.order === 'oldest') list.reverse();
    const rows: Record<string, unknown>[] = [];
    for (const message of list) {
      let text = message.snippet;
      let html = '';
      let replyTo = '';
      let attachments: string[] = [];
      if (options.bodies) {
        const entry = await parsedMessage(client, target, options.folder, message.uid).catch(() => null);
        if (entry) {
          text = entry.parsed.text ?? '';
          html = typeof entry.parsed.html === 'string' ? inlineImages(entry.parsed.html, entry.parsed) : '';
          replyTo = listOf(entry.parsed.replyTo)[0]?.address ?? '';
          attachments = entry.parsed.attachments.filter((item) => item.contentDisposition !== 'inline').map((item) => item.filename || 'attachment');
        }
      }
      rows.push({
        key: `${target.id}:${options.folder}:${message.uid}`, messageId: message.messageId, date: message.date,
        from: message.from?.address ?? '', fromName: message.from?.name ?? '', replyTo: replyTo || message.from?.address || '',
        to: message.to.map((item) => item.address), cc: message.cc.map((item) => item.address), subject: message.subject,
        text, html, read: message.seen, flagged: message.flagged, answered: message.answered,
        attachments, accountId: target.id, folder: options.folder, uid: message.uid,
      });
    }
    return rows;
  }, true));
}
