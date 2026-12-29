import { app, Notification, shell, systemPreferences, type BrowserWindow, type Session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { isPlatformUrl, tokenExpiry } from './links';
import type { Strings } from './strings';

const PERMISSIONS = new Set(['notifications', 'media', 'geolocation', 'fullscreen', 'pointerLock', 'clipboard-read', 'clipboard-sanitized-write']);
const USER_COOKIE_DAYS = 30;

/** Only the platform gets permissions, and only those its apps use (Feeds: camera, Maps: position, Messages: notifications). */
export function setupPermissions(session: Session, origin: string): void {
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    PERMISSIONS.has(permission) && isPlatformUrl(requestingOrigin, origin));
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (!PERMISSIONS.has(permission) || !isPlatformUrl(details.requestingUrl, origin)) { callback(false); return; }
    if (permission !== 'media' || process.platform !== 'darwin') { callback(true); return; }
    const types = 'mediaTypes' in details ? details.mediaTypes ?? [] : [];
    Promise.all(types.map((type) => systemPreferences.askForMediaAccess(type === 'audio' ? 'microphone' : 'camera')))
      .then((granted) => callback(granted.every(Boolean)), () => callback(false));
  });
}

/**
 * The platform keeps its session in cookies that last as long as the browser runs. Quitting an app is more common than
 * quitting a browser: keep them until the token itself expires, so that reopening the app does not ask to log in again.
 */
export function keepSignedIn(session: Session, origin: string): void {
  const { hostname, protocol } = new URL(origin);
  session.cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (removed || !cookie.session || cookie.domain?.replace(/^\./, '') !== hostname) return;
    const now = Date.now() / 1000;
    const expirationDate = cookie.name === 'token' ? tokenExpiry(cookie.value)
      : cookie.name === 'user' ? now + USER_COOKIE_DAYS * 86_400 : null;
    if (!expirationDate || expirationDate <= now) return;
    session.cookies.set({
      url: origin, name: cookie.name, value: cookie.value, path: cookie.path, sameSite: cookie.sameSite,
      secure: protocol === 'https:' && cookie.secure, expirationDate,
    }).catch((error) => console.error('Unable to keep the session', error));
  });
}

/** "report.pdf", then "report (1).pdf"… `taken` holds the names of downloads still running. */
function freePath(folder: string, name: string, taken: Set<string>): string {
  const { name: base, ext } = path.parse(name);
  for (let index = 0; ; index += 1) {
    const candidate = path.join(folder, index ? `${base} (${index})${ext}` : name);
    if (!taken.has(candidate) && !fs.existsSync(candidate)) return candidate;
  }
}

/** Files go straight to Downloads, with the progress on the app icon and a notification that shows the file. */
export function setupDownloads(session: Session, getWindow: () => BrowserWindow | null, strings: Strings): void {
  const running = new Map<string, number>();
  // Kept until they are clicked or closed: a collected notification loses its click.
  const shown = new Set<Notification>();

  const showProgress = () => {
    const values = [...running.values()];
    const known = values.filter((value) => value >= 0);
    // -1 removes the bar, 2 shows an indeterminate one.
    getWindow()?.setProgressBar(!values.length ? -1 : known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 2);
  };

  session.on('will-download', (_event, item) => {
    const target = freePath(app.getPath('downloads'), item.getFilename(), new Set(running.keys()));
    item.setSavePath(target);
    running.set(target, -1);
    showProgress();
    item.on('updated', () => {
      running.set(target, item.getTotalBytes() > 0 ? item.getReceivedBytes() / item.getTotalBytes() : -1);
      showProgress();
    });
    item.once('done', (_done, state) => {
      running.delete(target);
      showProgress();
      if (state === 'cancelled') return;
      if (state === 'completed' && process.platform === 'darwin') app.dock?.downloadFinished(target);
      if (!Notification.isSupported()) return;
      const notification = new Notification({
        title: state === 'completed' ? strings.downloaded : strings.downloadFailed, body: path.basename(target), silent: true,
      });
      shown.add(notification);
      notification.on('close', () => shown.delete(notification));
      notification.on('click', () => { shown.delete(notification); if (state === 'completed') shell.showItemInFolder(target); });
      notification.show();
    });
  });
}
