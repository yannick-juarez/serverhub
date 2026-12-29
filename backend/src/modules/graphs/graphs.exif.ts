import { promises as fs } from 'node:fs';
import exifr from 'exifr';
import { isImageFile, signPhoto } from './graphs.photos';
import type { Row } from './graphs.engine';

/** Columns the Photo metadata node adds to the files; Bind → Location recognises the first four and `image` by name. */
export const PHOTO_COLUMNS = ['latitude', 'longitude', 'altitude', 'image', 'takenAt', 'camera'];

type PhotoMetadata = { latitude: number | null; longitude: number | null; altitude: number | null; takenAt: string | null; camera: string };
const EMPTY: PhotoMetadata = { latitude: null, longitude: null, altitude: null, takenAt: null, camera: '' };

/** Metadata already read, by file and version: a graph runs at every edit, its photos do not change. */
const known = new Map<string, PhotoMetadata>();
const MAX_KNOWN = 50_000;
const BATCH = 32;

const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** `2026:07:14 18:30:05` and `+02:00` as an ISO date. Without an offset it stays a local time, read in the server's time zone. */
export function exifDate(value: unknown, offset: unknown): string | null {
  const parts = typeof value === 'string' ? /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value) : null;
  if (!parts || parts[1] === '0000') return null;
  const [, year, month, day, hour, minute, second] = parts;
  const zone = typeof offset === 'string' && /^[+-]\d{2}:\d{2}$/.test(offset.trim()) ? offset.trim() : '';
  const date = `${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`;
  return Number.isNaN(Date.parse(date)) ? null : date;
}

export function photoMetadata(tags: Record<string, unknown> | undefined): PhotoMetadata {
  if (!tags) return EMPTY;
  const latitude = finite(tags.latitude);
  const longitude = finite(tags.longitude);
  // Cameras without a fix write 0, 0.
  const located = latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (latitude !== 0 || longitude !== 0);
  const altitude = finite(tags.GPSAltitude);
  const reference = tags.GPSAltitudeRef;
  const below = Number(reference && typeof reference === 'object' ? (reference as ArrayLike<number>)[0] : reference) === 1;
  const text = (key: string) => typeof tags[key] === 'string' ? (tags[key] as string).replace(/\0/g, '').trim() : '';
  const [make, model] = [text('Make'), text('Model')];
  return {
    latitude: located ? latitude : null, longitude: located ? longitude : null,
    altitude: located && altitude !== null ? (below ? -Math.abs(altitude) : altitude) : null,
    takenAt: exifDate(tags.DateTimeOriginal, tags.OffsetTimeOriginal) ?? exifDate(tags.CreateDate, tags.OffsetTimeDigitized),
    camera: model.toLowerCase().startsWith(make.toLowerCase()) ? model : [make, model].filter(Boolean).join(' '),
  };
}

async function readMetadata(file: string): Promise<PhotoMetadata> {
  const stat = await fs.stat(file);
  const key = `${file}|${stat.size}|${stat.mtimeMs}`;
  const cached = known.get(key);
  if (cached) return cached;
  // Raw values: exifr would turn dates without an offset into dates of its own.
  const tags = await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, reviveValues: false, translateValues: false })
    .catch(() => undefined) as Record<string, unknown> | undefined;
  const metadata = photoMetadata(tags);
  if (known.size >= MAX_KNOWN) known.delete(known.keys().next().value!);
  known.set(key, metadata);
  return metadata;
}

/** Each photo with where and when it was taken, and a signed link showing it. */
export async function photoRows(rows: Row[], located: boolean, warnings: string[]): Promise<Row[]> {
  const kept: Row[] = [];
  let others = 0;
  let unlocated = 0;
  for (let index = 0; index < rows.length; index += BATCH) {
    const read = await Promise.all(rows.slice(index, index + BATCH).map(async (row): Promise<Row | null> => {
      const file = typeof row.path === 'string' ? row.path : '';
      if (!file || !isImageFile(file)) return null;
      const metadata = await readMetadata(file).catch(() => null);
      return metadata && { ...row, ...metadata, image: signPhoto('file', file) };
    }));
    for (const row of read) {
      if (!row) { others++; continue; }
      if (row.latitude === null) { unlocated++; if (located) continue; }
      kept.push(row);
    }
  }
  if (others) warnings.push(`${others} file${others > 1 ? 's are not photos' : ' is not a photo'} that can be read (JPEG, PNG, WebP, GIF, AVIF): left out.`);
  if (unlocated) warnings.push(`${unlocated} photo${unlocated > 1 ? 's have' : ' has'} no GPS position${located ? ': left out' : ''}.`);
  return kept;
}
