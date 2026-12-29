/** Which addresses belong to the app, and which go to the user's browser. No Electron here: see tests/. */

export const PROTOCOL = 'polarstar';
const EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:', 'tel:']);
/** Pages that make no sense to reopen at the next launch. */
const TRANSIENT_PAGES = /^\/(login|landing|signup|register|updating|invite|open-app|api)(\/|$)/;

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

/** A path of the platform (/open-app/…) to open in the user's browser; null for anything else. */
export function browserUrl(path: unknown, origin: string): string | null {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  const url = parse(origin + path);
  return url && url.origin === origin && !/^\/api(\/|$)/i.test(url.pathname) ? url.href : null;
}

/** The environment's banner, shown in the title bar. Colors are #rrggbb. */
export type Banner = { label: string; background: string; foreground: string };
const COLOR = /^#[0-9a-f]{6}$/i;
export function parseBanner(value: unknown): Banner | null {
  const { label, background, foreground } = (value ?? {}) as Record<string, unknown>;
  if (typeof label !== 'string' || typeof background !== 'string' || typeof foreground !== 'string') return null;
  return COLOR.test(background) && COLOR.test(foreground) ? { label: label.slice(0, 300), background, foreground } : null;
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
