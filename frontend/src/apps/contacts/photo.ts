export async function makeContactAvatar(source: string): Promise<string> {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(source);
  if (!match) throw new Error('Unsupported embedded image.');
  const bytes = Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0));
  return makeContactAvatarFromBlob(new Blob([bytes], { type: `image/${match[1].toLowerCase()}` }));
}

export async function makeContactAvatarFromBlob(source: Blob): Promise<string> {
  if (!/^image\/(?:jpeg|png|webp)$/i.test(source.type)) throw new Error('Choose a JPEG, PNG or WebP image.');
  if (source.size > 20 * 1024 * 1024) throw new Error('The image exceeds 20 MB.');
  const image = await createImageBitmap(source);
  try {
    for (const size of [160, 96, 64, 32]) {
      const canvas = new OffscreenCanvas(size, size);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image resizing is unavailable.');
      context.fillStyle = '#181818'; context.fillRect(0, 0, size, size);
      const side = Math.min(image.width, image.height);
      context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
      if (blob.size <= 4096) {
        const data = new Uint8Array(await blob.arrayBuffer());
        return `data:image/jpeg;base64,${btoa(Array.from(data, (byte) => String.fromCharCode(byte)).join(''))}`;
      }
    }
    throw new Error('The image could not be reduced to avatar size.');
  } finally { image.close(); }
}
