import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { STORAGE_DIR } from '../storage/paths';

function key(): Buffer {
  const configured = process.env.DB_CREDENTIAL_KEY;
  if (configured) {
    const decoded = Buffer.from(configured, 'base64');
    if (decoded.length !== 32) throw new Error('DB_CREDENTIAL_KEY must contain a base64-encoded 32-byte key.');
    return decoded;
  }
  const directory = STORAGE_DIR;
  const filename = path.join(directory, 'db-credentials.key');
  mkdirSync(directory, { recursive: true });
  try {
    writeFileSync(filename, randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  const value = readFileSync(filename);
  if (value.length !== 32 || (statSync(filename).mode & 0o077) !== 0) {
    throw new Error('Invalid database credential key file; expected 32 bytes and owner-only permissions.');
  }
  return value;
}

export function encryptCredentials(value: unknown, context: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), nonce);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [nonce, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64')).join('.');
}

export function decryptCredentials(value: string, context: string): unknown {
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('Invalid encrypted database credentials.');
  const [nonce, tag, encrypted] = parts.map((part) => Buffer.from(part, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key(), nonce);
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8'));
}
