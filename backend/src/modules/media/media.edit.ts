import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { checkAssetsSpace, resolveFilePath } from '../files/files.service';
import { editSourceFile, parseSourcePath } from '../files/source-files.service';
import { invalidateCaches, isProtectedPath } from '../monitoring/storage.service';
import { mediaKind, type MediaSource } from './media.service';

/**
 * Media edits always write a new file next to the original (never in place), with ImageMagick for
 * images and ffmpeg for video frames. Binaries run without a shell, on absolute paths only.
 */

export class MediaEditError extends Error {
  constructor(message: string, public statusCode = 400) {
    super(message);
  }
}

const EDIT_TIMEOUT = 90_000;
/** Raster formats ImageMagick 6 edits reliably; GIF (animation), SVG and ICO are left alone. */
const EDITABLE_IMAGES = ['png', 'jpg', 'jpeg', 'webp', 'bmp'];
const MAX_DIMENSION = 20_000;
const OUTPUT_FORMATS = ['jpg', 'png', 'webp'] as const;

export type MediaEdit =
  | { op: 'resize'; width: number }
  | { op: 'crop'; x: number; y: number; width: number; height: number }
  | { op: 'rotate'; degrees: 90 | -90 | 180 }
  | { op: 'flip'; axis: 'horizontal' | 'vertical' }
  | { op: 'convert'; format: (typeof OUTPUT_FORMATS)[number] }
  | { op: 'frame'; time: number };

function exec(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: EDIT_TIMEOUT, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new MediaEditError(error.killed ? 'The edit took too long.' : `The edit failed: ${(stderr || error.message).trim().split('\n').pop()}`, error.killed ? 504 : 500));
        return;
      }
      resolve(stdout);
    });
  });
}

const fraction = (value: unknown): number => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1) throw new MediaEditError('Crop values must be between 0 and 1.');
  return number;
};

/** Checks the request body against the list of supported edits. */
export function parseEdit(input: unknown): MediaEdit {
  const body = (input ?? {}) as Record<string, unknown>;
  switch (body.op) {
    case 'resize': {
      const width = Number(body.width);
      if (!Number.isInteger(width) || width < 1 || width > MAX_DIMENSION) throw new MediaEditError('Enter a width in pixels.');
      return { op: 'resize', width };
    }
    case 'crop': {
      const crop = { op: 'crop' as const, x: fraction(body.x), y: fraction(body.y), width: fraction(body.width), height: fraction(body.height) };
      if (crop.width <= 0 || crop.height <= 0 || crop.x + crop.width > 1.0001 || crop.y + crop.height > 1.0001) throw new MediaEditError('The crop area is outside the image.');
      return crop;
    }
    case 'rotate':
      if (![90, -90, 180].includes(Number(body.degrees))) throw new MediaEditError('Rotate by 90, -90 or 180 degrees.');
      return { op: 'rotate', degrees: Number(body.degrees) as 90 | -90 | 180 };
    case 'flip':
      if (body.axis !== 'horizontal' && body.axis !== 'vertical') throw new MediaEditError('Flip horizontally or vertically.');
      return { op: 'flip', axis: body.axis };
    case 'convert':
      if (!OUTPUT_FORMATS.includes(body.format as (typeof OUTPUT_FORMATS)[number])) throw new MediaEditError('Convert to JPEG, PNG or WebP.');
      return { op: 'convert', format: body.format as (typeof OUTPUT_FORMATS)[number] };
    case 'frame': {
      const time = Number(body.time);
      if (!Number.isFinite(time) || time < 0 || time > 24 * 3600) throw new MediaEditError('Invalid video time.');
      return { op: 'frame', time };
    }
    default:
      throw new MediaEditError('Unknown edit.');
  }
}

async function resolveTarget(source: MediaSource, input: unknown, environmentId: string): Promise<string> {
  if (typeof input !== 'string' || !input) throw new MediaEditError('A file path is required.');
  if (source === 'files') return resolveFilePath(environmentId, input);
  if (!path.isAbsolute(input)) throw new MediaEditError('The path must be absolute.');
  const real = await fs.realpath(path.normalize(input)).catch(() => {
    throw new MediaEditError('This file no longer exists.', 404);
  });
  if (isProtectedPath(path.dirname(real))) throw new MediaEditError('Files cannot be written in system folders.', 403);
  return real;
}

/** "photo.jpg" + "1280" → "photo-1280.jpg", then "photo-1280 (2).jpg" if taken. */
async function freeName(directory: string, base: string, suffix: string, extension: string): Promise<string> {
  for (let attempt = 1; attempt < 1000; attempt++) {
    const name = `${base}-${suffix}${attempt > 1 ? ` (${attempt})` : ''}.${extension}`;
    if (!(await fs.lstat(path.join(directory, name)).catch(() => null))) return name;
  }
  throw new MediaEditError('Could not find a free file name.', 409);
}

async function imageSize(file: string): Promise<{ width: number; height: number }> {
  const [width, height] = (await exec('convert', [`${file}[0]`, '-auto-orient', '-format', '%w %h', 'info:'])).trim().split(' ').map(Number);
  if (!width || !height) throw new MediaEditError('The image size could not be read.', 500);
  return { width, height };
}

/**
 * Applies one edit and returns the new file. `relativeInput` is echoed back in the same form
 * (a path of Files for `files`, absolute for `storage`).
 */
export async function editMedia(source: MediaSource, relativeInput: unknown, editInput: unknown, environmentId: string) {
  const edit = parseEdit(editInput);
  if (source === 'files' && typeof relativeInput === 'string' && parseSourcePath(relativeInput)) {
    return editSourceFile(environmentId, relativeInput, (file) => editFile(file, edit));
  }
  const file = await resolveTarget(source, relativeInput, environmentId);
  if (source === 'files') await checkAssetsSpace(environmentId, 0);
  const { name, size } = await editFile(file, edit);
  if (source === 'storage') invalidateCaches();
  const directory = source === 'files' ? path.posix.dirname(String(relativeInput)) : path.dirname(file);
  return { path: path.posix.join(directory, name), name, size };
}

/** Writes the edited image, or the video frame, next to `file`. */
async function editFile(file: string, edit: MediaEdit): Promise<{ name: string; size: number }> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new MediaEditError('This file no longer exists.', 404);
  // ImageMagick reads "name[0]" as a frame selector and ffmpeg reads "proto:" prefixes: keep names plain.
  if (/[[\]]/.test(path.basename(file))) throw new MediaEditError('File names with square brackets cannot be edited.');

  const kind = mediaKind(file);
  const extension = path.extname(file).slice(1).toLowerCase();
  const base = path.basename(file, path.extname(file));
  const directory = path.dirname(file);
  let outName: string;

  if (edit.op === 'frame') {
    if (kind !== 'video') throw new MediaEditError('Frames can only be saved from videos.');
    outName = await freeName(directory, base, `frame-${edit.time.toFixed(1).replace('.', '_')}s`, 'jpg');
    await exec('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', edit.time.toFixed(3), '-i', file,
      '-frames:v', '1', '-q:v', '2', '-n', path.join(directory, outName)]);
  } else {
    if (kind !== 'image' || !EDITABLE_IMAGES.includes(extension)) throw new MediaEditError('Only PNG, JPEG, WebP and BMP images can be edited.');
    const args = [`${file}[0]`, '-auto-orient'];
    let suffix: string;
    let outExtension = extension === 'jpeg' ? 'jpg' : extension;
    switch (edit.op) {
      case 'resize': {
        // Width only keeps the aspect ratio; ">" never enlarges.
        const { width } = await imageSize(file);
        if (edit.width >= width) throw new MediaEditError(`The image is already ${width}px wide: choose a smaller width.`);
        args.push('-resize', `${edit.width}x>`);
        suffix = `${edit.width}w`;
        break;
      }
      case 'crop': {
        const { width, height } = await imageSize(file);
        const w = Math.max(1, Math.round(edit.width * width));
        const h = Math.max(1, Math.round(edit.height * height));
        const x = Math.min(width - w, Math.round(edit.x * width));
        const y = Math.min(height - h, Math.round(edit.y * height));
        args.push('-crop', `${w}x${h}+${x}+${y}`, '+repage');
        suffix = 'crop';
        break;
      }
      case 'rotate':
        args.push('-rotate', String(edit.degrees));
        suffix = edit.degrees === 180 ? 'rotated' : edit.degrees > 0 ? 'right' : 'left';
        break;
      case 'flip':
        args.push(edit.axis === 'horizontal' ? '-flop' : '-flip');
        suffix = 'flipped';
        break;
      case 'convert':
        outExtension = edit.format;
        suffix = edit.format;
        break;
    }
    if (outExtension === 'jpg') args.push('-quality', '88');
    outName = await freeName(directory, base, suffix, outExtension);
    args.push(path.join(directory, outName));
    await exec('convert', args);
  }

  return { name: outName, size: (await fs.stat(path.join(directory, outName))).size };
}
