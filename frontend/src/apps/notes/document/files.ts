/** Bytes, data URLs and downloads. Data URLs are decoded here: the site's security policy forbids fetching them. */

export function bytesFromDataUrl(url: string): { type: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]*)(;[^,]*)?,/.exec(url);
  if (!match) return null;
  const data = url.slice(match[0].length);
  if (!/;base64$/i.test(match[2] ?? '')) return { type: match[1], bytes: new TextEncoder().encode(decodeURIComponent(data)) };
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return { type: match[1], bytes };
}

export async function loadBytes(url: string): Promise<Uint8Array> {
  if (url.startsWith('data:')) {
    const data = bytesFromDataUrl(url);
    if (!data) throw new Error('Unreadable file.');
    return data.bytes;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`A file of the app could not be loaded (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const readDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(new Error('The file could not be read.'));
  reader.readAsDataURL(blob);
});

export const loadImage = (source: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('This picture cannot be opened.'));
  image.src = source;
});

const MAX_SIDE = 1800;
/** Characters of a data URL kept as is. */
const LIGHT = 500_000;

/** A picture ready to live in a document: PNG or JPEG, resized for print when it is heavier than needed. */
export async function preparePicture(blob: Blob): Promise<string> {
  const original = await readDataUrl(blob);
  const image = await loadImage(original);
  const width = image.naturalWidth || 800;
  const height = image.naturalHeight || 600;
  const ratio = Math.min(1, MAX_SIDE / Math.max(width, height));
  if (ratio === 1 && original.length <= LIGHT && /^data:image\/(png|jpeg);/.test(original)) return original;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot resize pictures.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (blob.type !== 'image/jpeg') {
    const png = canvas.toDataURL('image/png');
    if (png.length <= LIGHT) return png;
  }
  // JPEG has no transparency: put the picture on the white of the paper.
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}
