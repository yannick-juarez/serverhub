/**
 * Draws the app icons from the Polarstar mark (same geometry as frontend/src/components/Polarstar.tsx).
 * Usage: npm run icons. The results in assets/ are committed; run it again only after changing the drawing.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');

/** The mark, centred on 0,0. `minor` hides the three short bars, which only blur the smallest sizes. */
function star(size, thickness, { minor = true, color = '#fff' } = {}) {
  const bar = (length, width, angle, opacity = 1) =>
    `<rect x="${-width / 2}" y="${-length / 2}" width="${width}" height="${length}" rx="${width / 2}" transform="rotate(${angle})" fill="${color}" opacity="${opacity}"/>`;
  return [
    ...(minor ? [38, -38, 90].map((angle) => bar(size * 0.4, thickness / 2, angle, 0.6)) : []),
    bar(size * 0.8, thickness, 66), bar(size * 0.8, thickness, -66), bar(size, thickness, 0),
  ].join('');
}

/** `margin`: transparent border macOS expects around its icons (100 px of 1024). */
function icon({ margin, thickness, minor, scale = 0.6 }) {
  const side = 1024 - margin * 2;
  const mark = star(side * scale, side * thickness, { minor });
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    <defs>
      <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26262b"/><stop offset="1" stop-color="#050506"/></linearGradient>
      <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#fff" stop-opacity=".1"/></linearGradient>
      <radialGradient id="halo"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${side * 0.018}"/></filter>
    </defs>
    <rect x="${margin}" y="${margin}" width="${side}" height="${side}" rx="${side * 0.225}" fill="url(#tile)"/>
    <rect x="${margin + 3}" y="${margin + 3}" width="${side - 6}" height="${side - 6}" rx="${side * 0.225 - 3}" fill="none" stroke="url(#edge)" stroke-width="6"/>
    <circle cx="512" cy="512" r="${side * 0.4}" fill="url(#halo)"/>
    <g transform="translate(512 512)"><g filter="url(#glow)" opacity=".55">${mark}</g>${mark}</g>
  </svg>`);
}

const png = (svg, size) => sharp(svg).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

/** Thin bars vanish when the icon is small: thicker, then simpler. */
const forSize = (size) => size <= 24 ? icon({ margin: 0, thickness: 0.085, minor: false, scale: 0.74 })
  : size <= 48 ? icon({ margin: 0, thickness: 0.06, minor: true, scale: 0.68 })
  : icon({ margin: 0, thickness: 0.029, minor: true });

/** An .ico holding PNG images (Windows Vista and later). */
function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const at = 6 + index * 16;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

const windows = await Promise.all([16, 20, 24, 32, 40, 48, 64, 128, 256].map(async (size) => ({ size, data: await png(forSize(size), size) })));
await Promise.all([
  png(icon({ margin: 100, thickness: 0.029, minor: true }), 1024).then((data) => writeFile(path.join(assets, 'icon-mac.png'), data)),
  png(forSize(512), 512).then((data) => writeFile(path.join(assets, 'icon.png'), data)),
  writeFile(path.join(assets, 'icon.ico'), ico(windows)),
  writeFile(path.join(assets, 'star.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 100 100">${star(100, 3)}</svg>\n`),
]);
console.log('Icons written to desktop/assets');
