import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import sharp from 'sharp';

const originalCwd = process.cwd();
const temporary = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-photos-test-')));
const folder = path.join(temporary, 'files');
mkdirSync(folder);
process.chdir(temporary);

let server: Server;
let origin: string;
const file = (name: string) => path.join(folder, name);
const at = (name: string) => ({ name, path: file(name) });

before(async () => {
  const picture = () => sharp({ create: { width: 1200, height: 800, channels: 3, background: '#336699' } }).jpeg();
  await picture().withExif({
    IFD0: { Make: 'Canon', Model: 'Canon EOS R6' },
    IFD2: { DateTimeOriginal: '2026:07:14 18:30:05', OffsetTimeOriginal: '+02:00' },
    IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '33/1 51/1 3000/100', GPSLongitudeRef: 'W', GPSLongitude: '70/1 30/1 0/1', GPSAltitudeRef: '0', GPSAltitude: '570/1' },
  }).toFile(file('located.jpg'));
  await picture().toFile(file('plain.jpg'));
  await picture().withMetadata({ orientation: 6 }).toFile(file('turned.jpg'));
  writeFileSync(file('drawing.jpg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
  writeFileSync(file('notes.txt'), 'text');
  const { graphPhotosRouter } = await import('../src/modules/graphs/graphs.photos');
  server = express().use('/api/graph-photos', graphPhotosRouter).listen(0);
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); process.chdir(originalCwd); rmSync(temporary, { recursive: true, force: true }); });

test('photo metadata: position, date and camera, with a link', async () => {
  const { photoRows } = await import('../src/modules/graphs/graphs.exif');
  const warnings: string[] = [];
  const rows = await photoRows([at('located.jpg'), at('plain.jpg'), at('notes.txt')], true, warnings);
  assert.equal(rows.length, 1);
  assert.ok(Math.abs((rows[0].latitude as number) + 33.858333) < 1e-5, String(rows[0].latitude));
  assert.equal(rows[0].longitude, -70.5);
  assert.equal(rows[0].altitude, 570);
  assert.equal(rows[0].takenAt, '2026-07-14T18:30:05+02:00');
  assert.equal(rows[0].camera, 'Canon EOS R6');
  assert.match(String(rows[0].image), /^\/api\/graph-photos\//);
  assert.equal(warnings.length, 2);
  assert.equal((await photoRows([at('located.jpg'), at('plain.jpg')], false, [])).length, 2);
});

test('photo metadata: absent, null and local values', async () => {
  const { exifDate, photoMetadata } = await import('../src/modules/graphs/graphs.exif');
  assert.equal(photoMetadata({ latitude: 0, longitude: 0 }).latitude, null);
  assert.equal(photoMetadata({ latitude: 1, longitude: 2, GPSAltitude: 12, GPSAltitudeRef: new Uint8Array([1]) }).altitude, -12);
  assert.equal(exifDate('2026:01:02 03:04:05', undefined), '2026-01-02T03:04:05');
  assert.equal(exifDate('0000:00:00 00:00:00', undefined), null);
});

test('reduced photos: small, upright, kept on disk; unknown sizes give the original', async () => {
  const { signPhoto } = await import('../src/modules/graphs/graphs.photos');
  const { STORAGE_DIR } = await import('../src/modules/storage/paths');
  const get = async (name: string, query: string) => {
    const response = await fetch(`${origin}${signPhoto('file', file(name))}${query}`);
    return { status: response.status, type: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) };
  };
  const [small, same] = await Promise.all([get('plain.jpg', '?w=256'), get('plain.jpg', '?w=256')]);
  assert.equal(small.type, 'image/webp');
  assert.deepEqual(small.body, same.body);
  const size = await sharp(small.body).metadata();
  assert.deepEqual([size.width, size.height], [256, 171]);
  const avatar = await sharp((await get('plain.jpg', '?w=128')).body).metadata();
  assert.deepEqual([avatar.width, avatar.height], [128, 85]);
  const turned = await sharp((await get('turned.jpg', '?w=256')).body).metadata();
  assert.deepEqual([turned.width, turned.height], [171, 256]);
  assert.ok(path.resolve(STORAGE_DIR).startsWith(temporary), 'the test writes in its own storage');
  assert.equal(readdirSync(path.join(STORAGE_DIR, 'cache', 'thumbs')).length, 3);
  assert.equal((await get('plain.jpg', '?w=300')).type, 'image/jpeg');
  assert.equal((await get('drawing.jpg', '?w=256')).status, 404);
  assert.equal((await fetch(`${origin}/api/graph-photos/forged.${'a'.repeat(43)}?w=256`)).status, 404);
});

test('a Locations output tells how to draw its images', async () => {
  const { locationImageStyle } = await import('../src/modules/graphs/graphs.locations');
  assert.equal(locationImageStyle({ kind: 'output.locations', config: {} }), null);
  assert.deepEqual(locationImageStyle({ kind: 'output.locations', config: { display: 'images', size: 'huge', caption: 'hover' } }),
    { shape: 'card', size: 'medium', caption: 'hover', withoutImage: 'point' });
});
