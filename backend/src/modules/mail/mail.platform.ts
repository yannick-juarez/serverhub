import { config } from '../../config/env';
import { MailError } from './mail.imap';
import type { OutgoingMessage } from './mail.send';

/**
 * Emails of the platform itself (invitations, password resets, email checks), sent with Resend. Set in backend/.env
 * with RESEND_API_KEY and APP_URL. Without them, a mail account of an environment is used instead when there is one.
 */
type PlatformMail = { from: string; origin: string };

export function platformMail(): PlatformMail | null {
  const { resendApiKey, from, appUrl } = config.mail;
  if (!resendApiKey || !appUrl) return null;
  // Links lead to APP_URL, never to an address taken from the request: anyone could make the platform vouch for theirs.
  const { origin, hostname } = new URL(appUrl);
  const sender = from || `no-reply@${hostname}`;
  // With an address alone, mail apps would show "no-reply" as the name.
  return { from: sender.includes('<') ? sender : `Polarstar <${sender}>`, origin };
}

const ENDPOINT = 'https://api.resend.com/emails';
const MAX_ATTEMPTS = 4;
const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function send(from: string, message: OutgoingMessage): Promise<void> {
  const body = JSON.stringify({
    from, to: message.to, subject: message.subject, html: message.html, text: message.text,
    headers: message.automatic ? { 'Auto-Submitted': 'auto-generated' } : undefined,
  });
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(ENDPOINT, {
        method: 'POST', body, signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${config.mail.resendApiKey}`, 'Content-Type': 'application/json', 'User-Agent': 'ServerHub' },
      });
    } catch { throw new MailError('Resend could not be reached.', 502); }
    if (response.ok) return;
    const { name, message: reason } = await response.json().catch(() => ({})) as { name?: string; message?: string };
    // A quota also answers 429, but waiting does not help it.
    if (response.status === 429 && name === 'rate_limit_exceeded' && attempt < MAX_ATTEMPTS) { await wait(attempt * 1000); continue; }
    throw new MailError(`Resend refused the email: ${reason ?? `HTTP ${response.status}`}`, 502);
  }
}

let last: Promise<unknown> = Promise.resolve();

/** One at a time: Resend limits the requests per second. */
export function sendPlatformMessage(message: OutgoingMessage): Promise<void> {
  const platform = platformMail();
  if (!platform) return Promise.reject(new MailError('The platform cannot send emails.', 409));
  const sent = last.then(() => send(platform.from, message));
  last = sent.catch(() => undefined);
  return sent;
}
