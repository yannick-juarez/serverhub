const SIDE = 320;

/** A picture chosen by someone, cropped to its centre square and reduced here: the server only accepts small images. */
export async function avatarFromFile(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("This file is not an image your browser can read. Try a PNG or a JPEG."); }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const context = canvas.getContext("2d")!;
  // JPEG has no transparency: without this a logo would get a black background.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, SIDE, SIDE);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIDE, SIDE);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.88);
}

const ICON_SIDE = 256;

/** A logo chosen for an environment: shown whole, its transparency kept, reduced to a square PNG. SVG files work too. */
export async function iconFromFile(file: File): Promise<string> {
  // Not an object URL: the page's security policy only lets images come from this server or from data URLs.
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("This file could not be read."));
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = url;
  // `createImageBitmap` refuses SVG files; an <img> reads them, and draws them without running anything they hold.
  try { await image.decode(); }
  catch { throw new Error("This file is not an image your browser can read. Try a PNG, a JPEG or an SVG."); }
  // An SVG may not say its size.
  const width = image.naturalWidth || ICON_SIDE, height = image.naturalHeight || ICON_SIDE;
  const scale = ICON_SIDE / Math.max(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ICON_SIDE;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, (ICON_SIDE - width * scale) / 2, (ICON_SIDE - height * scale) / 2, width * scale, height * scale);
  return canvas.toDataURL("image/png");
}
