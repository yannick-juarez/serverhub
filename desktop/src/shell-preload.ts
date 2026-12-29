import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('shell', {
  onState: (listener: (state: unknown) => void) => { ipcRenderer.on('shell:state', (_event, state) => listener(state)); },
  send: (command: string) => ipcRenderer.send('shell:command', command),
});
