import { contextBridge, ipcRenderer } from 'electron';

/** All the platform can ask of the app (see frontend/src/hooks/useMessagesWebSocket.ts). */
contextBridge.exposeInMainWorld('polarstarDesktop', {
  /** Bring the window to the front, after a click on a notification. */
  focus: () => ipcRenderer.send('page:focus'),
  /** Something arrived: mark the app icon while the window is in the background. */
  notified: () => ipcRenderer.send('page:notified'),
});
