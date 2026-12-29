/** Which addresses belong to the app, and which go to the user's browser. No Electron here: see tests/. */

export const PROTOCOL = 'polarstar';
const EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:', 'tel:']);
/** Pages that make no sense to reopen at the next launch. */
const TRANSIENT_PAGES = /^\/(login|landing|register|updating|invite|api)(\/|$)/;

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export const isPlatformUrl = (url: string, origin: string): boolean => parse(url)?.origin === origin;

/** Only addresses that are safe to hand to the system: never file:, javascript: or another app's protocol. */
export const isExternalUrl = (url: string): boolean => EXTERNAL_PROTOCOLS.has(parse(url)?.protocol ?? '');

/** polarstar://files?path=… → https://<platform>/files?path=…; null when the link is not one of ours. */
export function deepLinkToUrl(link: string, origin: string): string | null {
  const prefix = `${PROTOCOL}://`;
  if (!link.toLowerCase().startsWith(prefix)) return null;
  const url = parse(`${origin}/${link.slice(prefix.length).replace(/^[/\\]+/, '')}`);
  return url && url.origin === origin && !/^\/api(\/|$)/i.test(url.pathname) ? url.href : null;
}

/** The path to reopen at the next launch, or null when this page should not be. */
export function resumablePath(url: string, origin: string): string | null {
  const parsed = parse(url);
  if (!parsed || parsed.origin !== origin || TRANSIENT_PAGES.test(parsed.pathname)) return null;
  return parsed.pathname + parsed.search + parsed.hash;
}

/** Expiry of a session token, in seconds since 1970. */
export function tokenExpiry(token: string): number | null {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { exp?: unknown };
    return typeof exp === 'number' ? exp : null;
  } catch {
    return null;
  }
}
