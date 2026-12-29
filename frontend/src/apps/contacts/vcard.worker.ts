import { parseVcardFile } from './vcard';
import type { VcardFileMessage } from './vcard-file';
import { makeContactAvatar } from './photo';

const send = (message: VcardFileMessage) => self.postMessage(message);
self.onmessage = async ({ data }: MessageEvent<File>) => {
  let lastProgress = 0;
  try {
    const entries = await parseVcardFile(data, (loaded, contacts) => {
      const now = performance.now();
      if (now - lastProgress >= 100 || lastProgress === 0) {
        send({ type: 'progress', loaded, contacts }); lastProgress = now;
      }
    }, makeContactAvatar);
    send({ type: 'complete', entries });
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : 'The file could not be read.' });
  }
};
