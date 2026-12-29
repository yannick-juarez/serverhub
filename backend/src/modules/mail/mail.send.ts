import { isIP } from 'net';
import { reachableHost } from '../connections/network';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import type Mail from 'nodemailer/lib/mailer';
import { ConnectionError } from '../connections/connections.service';
import type { MailAccountTarget } from './mail.accounts';
import { appendToSent, MailError, setFlags } from './mail.imap';

/**
 * Sending with an account's SMTP server. The message is built once: the same bytes go to SMTP and into the Sent
 * folder (except on Gmail, which files them itself). A reply carries In-Reply-To / References, and the original
 * message gets the Answered flag.
 */
export type OutgoingAttachment = { filename: string; contentType?: string; content: string };
export type OutgoingMessage = {
  to: string[]; cc: string[]; bcc: string[]; subject: string; html: string; text: string;
  inReplyTo?: string; references?: string[];
  /** The message replied to, in this account: it gets the Answered flag. */
  original?: { folder: string; uid: number };
  attachments: OutgoingAttachment[];
  /** Sent by a graph without anyone reading it: told to the other side's auto-responders, so they do not answer. */
  automatic?: boolean;
  /** Leaves no copy in the Sent folder, for a message holding a secret the mailbox's other readers must not get. */
  confidential?: boolean;
};
export type SendResult = { messageId: string; accepted: string[]; rejected: string[]; savedIn: string | null };

const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
const MAX_RECIPIENTS = 100;
// Requests are JSON (10 MB at most): base64 makes attachments a third larger.
const MAX_ATTACHMENTS_BYTES = 7 * 1024 * 1024;

async function transport(target: MailAccountTarget) {
  const { smtp } = target;
  const host = await reachableHost(target.environmentId, smtp.host);
  return nodemailer.createTransport({
    host, port: smtp.port, secure: smtp.security === 'tls',
    requireTLS: smtp.security === 'starttls', ignoreTLS: smtp.security === 'none',
    auth: { user: smtp.user, pass: smtp.password },
    tls: { rejectUnauthorized: !target.allowSelfSigned, ...(host === smtp.host || isIP(smtp.host) ? {} : { servername: smtp.host }) },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000,
  });
}

export function smtpReason(error: unknown): string {
  const value = error as { code?: string; responseCode?: number; response?: string; message?: string };
  if (value?.code === 'EAUTH') return `The SMTP server refused the login${value.response ? `: ${value.response}` : ''}. Check the user and password (many providers need an app password).`;
  if (value?.code === 'EDNS' || /ENOTFOUND/.test(value?.message ?? '')) return 'The SMTP server was not found: check its name.';
  if (value?.code === 'ESOCKET' && /ECONNREFUSED/.test(value?.message ?? '')) return 'The SMTP server refused the connection: check the port and security.';
  if (value?.code === 'ETIMEDOUT' || value?.code === 'ECONNECTION') return 'The SMTP server did not answer in time: check the port and security.';
  if (value?.code === 'EENVELOPE') return `A recipient was refused: ${value.response ?? value.message}`;
  return value?.response || value?.message || 'The SMTP server could not be reached.';
}

/** Logs in to the SMTP server without sending anything. */
export async function verifySmtp(target: MailAccountTarget): Promise<void> {
  const transporter = await transport(target);
  try { await transporter.verify(); }
  catch (error) { throw new MailError(smtpReason(error), 400); }
  finally { transporter.close(); }
}

/** "Name <a@b.c>, d@e.f" or an array of those, as bare valid addresses. */
export function recipients(value: unknown, field: string): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? [value] : value === undefined ? [] : null;
  if (!items || items.some((item) => typeof item !== 'string')) throw new MailError(`Invalid ${field}.`);
  const parsed = (items as string[]).flatMap((item) => item.split(/[,;\n]/)).map((item) => item.trim()).filter(Boolean)
    .map((item) => /<([^>]+)>\s*$/.exec(item)?.[1]?.trim() ?? item);
  const invalid = parsed.find((item) => !EMAIL.test(item));
  if (invalid) throw new MailError(`“${invalid}” is not a valid address.`);
  return [...new Set(parsed.map((item) => item.toLowerCase()))];
}

export function parseOutgoing(body: unknown): OutgoingMessage {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new MailError('The message must be an object.');
  const input = body as Record<string, unknown>;
  const to = recipients(input.to, 'To');
  const cc = recipients(input.cc, 'Cc');
  const bcc = recipients(input.bcc, 'Bcc');
  if (!to.length && !cc.length && !bcc.length) throw new MailError('Add at least one recipient.');
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) throw new MailError(`At most ${MAX_RECIPIENTS} recipients.`);
  const string = (value: unknown, field: string, max: number) => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string' || value.length > max) throw new MailError(`Invalid ${field}.`);
    return value;
  };
  const subject = string(input.subject, 'subject', 998).replace(/[\r\n]+/g, ' ').trim();
  const html = string(input.html, 'body', 5_000_000);
  const text = string(input.text, 'text', 5_000_000);
  if (!html.trim() && !text.trim() && !subject) throw new MailError('The message is empty.');
  const messageIdPattern = /^<[^<>\s]{1,900}>$/;
  const inReplyTo = string(input.inReplyTo, 'inReplyTo', 1000).trim();
  if (inReplyTo && !messageIdPattern.test(inReplyTo)) throw new MailError('Invalid inReplyTo.');
  const references = Array.isArray(input.references) ? input.references : [];
  if (references.length > 100 || references.some((item) => typeof item !== 'string' || !messageIdPattern.test(item))) throw new MailError('Invalid references.');
  let original: OutgoingMessage['original'];
  if (input.original !== undefined && input.original !== null) {
    const value = input.original as Record<string, unknown>;
    if (typeof value.folder !== 'string' || !value.folder || !Number.isInteger(value.uid)) throw new MailError('Invalid original message.');
    original = { folder: value.folder, uid: value.uid as number };
  }
  const attachments = Array.isArray(input.attachments) ? input.attachments : [];
  let bytes = 0;
  const parsedAttachments = attachments.map((item): OutgoingAttachment => {
    const value = (item ?? {}) as Record<string, unknown>;
    if (typeof value.filename !== 'string' || !value.filename || value.filename.length > 255 || typeof value.content !== 'string') throw new MailError('Invalid attachment.');
    bytes += Math.floor(value.content.length * 3 / 4);
    return { filename: value.filename.replace(/[\r\n/\\]/g, '_'), contentType: typeof value.contentType === 'string' ? value.contentType.slice(0, 200) : undefined, content: value.content };
  });
  if (bytes > MAX_ATTACHMENTS_BYTES) throw new MailError('Attachments are limited to 7 MB in all.');
  return { to, cc, bcc, subject, html, text, inReplyTo: inReplyTo || undefined, references: references as string[], original, attachments: parsedAttachments };
}

const savesSentItself = (host: string) => /(^|\.)gmail\.com$|(^|\.)googlemail\.com$/i.test(host);

export async function sendMessage(target: MailAccountTarget, message: OutgoingMessage): Promise<SendResult> {
  const domain = target.email.split('@')[1] ?? 'serverhub.local';
  const options: Mail.Options = {
    from: target.displayName ? { name: target.displayName, address: target.email } : target.email,
    to: message.to, cc: message.cc, bcc: message.bcc, subject: message.subject,
    html: message.html || undefined, text: message.text || undefined,
    inReplyTo: message.inReplyTo, references: message.references?.length ? message.references : undefined,
    messageId: `<${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 12)}@${domain}>`,
    headers: { 'X-Mailer': 'ServerHub Mail', ...(message.automatic ? { 'Auto-Submitted': message.inReplyTo ? 'auto-replied' : 'auto-generated' } : {}) },
    attachments: message.attachments.map((item) => ({ filename: item.filename, contentType: item.contentType, content: Buffer.from(item.content, 'base64') })),
  };
  // Bcc stays in the envelope only, never in the stored or sent headers.
  const raw = await new MailComposer({ ...options, bcc: undefined }).compile().build();
  const transporter = await transport(target);
  let info: { accepted?: unknown[]; rejected?: unknown[] };
  try {
    info = await transporter.sendMail({ envelope: { from: target.email, to: [...message.to, ...message.cc, ...message.bcc] }, raw });
  } catch (error) {
    throw new MailError(smtpReason(error), error instanceof ConnectionError ? error.statusCode : 502);
  } finally { transporter.close(); }
  let savedIn: string | null = null;
  if (!message.confidential && !savesSentItself(target.smtp.host)) savedIn = await appendToSent(target, raw).catch(() => null);
  if (message.original) await setFlags(target, message.original.folder, [message.original.uid], { answered: true }).catch(() => undefined);
  const text = (items?: unknown[]) => (items ?? []).map((item) => typeof item === 'string' ? item : (item as { address?: string })?.address ?? '').filter(Boolean);
  return { messageId: String(options.messageId), accepted: text(info.accepted), rejected: text(info.rejected), savedIn };
}
