import type { VcardEntry } from './vcard';

export type VcardFileMessage =
  | { type: 'progress'; loaded: number; contacts: number }
  | { type: 'complete'; entries: VcardEntry[] }
  | { type: 'error'; message: string };

export function readVcardFile(file: File, signal: AbortSignal, onProgress: (loaded: number, contacts: number) => void): Promise<VcardEntry[]> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Import cancelled.', 'AbortError')); return; }
    const worker = new Worker(new URL('./vcard.worker.ts', import.meta.url), { type: 'module' });
    let timer: ReturnType<typeof setTimeout>;
    const cleanup = () => { clearTimeout(timer); worker.terminate(); signal.removeEventListener('abort', abort); };
    const abort = () => { cleanup(); reject(new DOMException('Import cancelled.', 'AbortError')); };
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        cleanup(); reject(new Error('The import reader stopped responding. Cancel and try the file again.'));
      }, 120_000);
    };
    signal.addEventListener('abort', abort, { once: true });
    watch();
    worker.onmessage = ({ data }: MessageEvent<VcardFileMessage>) => {
      if (data.type === 'progress') { watch(); onProgress(data.loaded, data.contacts); }
      else if (data.type === 'complete') { cleanup(); resolve(data.entries); }
      else { cleanup(); reject(new Error(data.message)); }
    };
    worker.onerror = (event) => { event.preventDefault(); cleanup(); reject(new Error(event.message || 'The import reader failed.')); };
    worker.onmessageerror = () => { cleanup(); reject(new Error('The import reader returned an unreadable response.')); };
    try { worker.postMessage(file); }
    catch (error) { cleanup(); reject(error); }
  });
}
