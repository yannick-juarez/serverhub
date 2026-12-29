import { spawn } from 'child_process';
import path from 'path';

/** What the files of Assets and those of the sources have in common. */

/** Pass `--` before file names: one starting with a dash is a name, never an option of tar. */
export function runTar(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('tar', args, { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => { if (code === 0) resolve(); else reject(new Error(`tar exited with code ${code ?? -1}`)); });
  });
}

const invalid = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

export function validatePermissionsInput(permissions: string): number {
  const trimmed = String(permissions).trim();
  if (!/^[0-7]{3,4}$/.test(trimmed)) throw invalid('permissions must be an octal string like 644 or 755');
  return Number.parseInt(trimmed, 8);
}

export function sanitizeArchiveName(input?: string): string {
  const cleaned = String(input ?? '').trim().replace(/\.tar\.gz$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 200);
  return cleaned || `archive-${new Date().toISOString().replace(/[:.]/g, '-')}`;
}

const MAX_UPLOAD_NAME = 200;

/** A file name safe on any filesystem: no folders, no control characters, not hidden by accident. */
export function uploadName(original: string): string {
  const base = path.basename(original.replace(/\\/g, '/')).normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '-').replace(/^\.+/, '').trim();
  const parsed = path.parse(base || 'upload');
  return `${parsed.name.slice(0, MAX_UPLOAD_NAME - parsed.ext.length)}${parsed.ext}` || 'upload';
}
