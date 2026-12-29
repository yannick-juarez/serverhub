import { matchPath } from 'react-router-dom';
import { apps, type AppDefinition } from './index';

/** Long enough to skip the apps the pointer only crosses. */
const HOVER_DELAY_MS = 60;
/** Leaves the network to the page being opened. */
const BACKGROUND_DELAY_MS = 1500;

function preload(app: AppDefinition): Promise<void> {
  // A failure is reported when the app is opened, which tries again.
  return app.preload().then(() => undefined, () => undefined);
}

/** Downloads the code of the app shown at this path, if there is one. */
export function preloadPath(pathname: string): void {
  const app = apps.find((item) => (item.routes?.length ? item.routes : [item.to]).some((path) => matchPath(path, pathname)));
  if (app) void preload(app);
}

/** Starts downloading an app when the pointer or the focus reaches a link to it, before the click. */
export function preloadOnIntent(): void {
  let timer = 0;
  const pathOf = (event: Event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    return link && link.origin === window.location.origin ? link.pathname : null;
  };
  const now = (event: Event) => {
    const path = pathOf(event);
    if (path) preloadPath(path);
  };

  document.addEventListener('pointerover', (event) => {
    window.clearTimeout(timer);
    const path = pathOf(event);
    if (path) timer = window.setTimeout(() => preloadPath(path), HOVER_DELAY_MS);
  }, { passive: true });
  document.addEventListener('pointerdown', now, { passive: true });
  document.addEventListener('focusin', now);
}

/** Downloads these apps one by one in the background, so opening them later is immediate. Returns a cancel function. */
export function preloadInBackground(list: AppDefinition[]): () => void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return () => undefined;

  let cancelled = false;
  const timer = window.setTimeout(async () => {
    for (const app of list) {
      if (cancelled) return;
      if (!app.heavy) await preload(app);
    }
  }, BACKGROUND_DELAY_MS);

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
