import { contextBridge, ipcRenderer } from 'electron';

/** Whether this is the page under the title bar, rather than a window it opened, which has no such bar. */
const isMain = ipcRenderer.sendSync('page:is-main') === true;

/** All the platform can ask of the app (see frontend/src/core/desktopApp.ts). */
contextBridge.exposeInMainWorld('polarstarDesktop', {
  /** Bring the window to the front, after a click on a notification. */
  focus: () => ipcRenderer.send('page:focus'),
  /** Something arrived: mark the app icon while the window is in the background. */
  notified: () => ipcRenderer.send('page:notified'),
  /** Open a path of the platform in the user's browser, which has their passkeys and saved passwords. */
  openInBrowser: (path: string) => ipcRenderer.send('page:open-in-browser', path),
  /** Show the environment's banner in the title bar; null removes it. */
  ...(isMain ? { setBanner: (banner: unknown) => ipcRenderer.send('page:banner', banner) } : {}),
});
