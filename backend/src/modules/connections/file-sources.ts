import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { decryptCredentials, encryptCredentials } from './credentials';
import { ConnectionError } from './connections.service';

/** FTP, FTPS and SFTP servers of an environment, browsed in Files. Everything but their id is encrypted at rest. */
export const FILE_PROTOCOLS = ['ftp', 'ftps', 'sftp'] as const;
export type FileProtocol = (typeof FILE_PROTOCOLS)[number];

export type FileSourceConfig = {
  name: string; protocol: FileProtocol; host: string; port: number; username: string; password: string;
  /** Absolute folder shown as the source's root; empty: the folder the account logs into. */
  path: string;
  /** FTPS: TLS from the first byte (port 990) instead of AUTH TLS on the FTP port. */
  implicit: boolean;
  /** FTPS: refuse a certificate that is not trusted or not for this host. `ca` adds the server's own authority. */
  verifyCertificate: boolean; ca: string;
  /** SFTP: the only host key accepted, "SHA256:…". */
  hostFingerprint: string; privateKey: string; passphrase: string;
};
type Check = { at: string; success: boolean; error: string | null } | null;
export type FileSource = FileSourceConfig & {
  id: string; environmentId: string;
  /** Changes with every edit: open sessions and cached copies belong to one revision. */
  revision: string;
  createdAt: string; updatedAt: string; lastCheck: Check;
};
const SECRETS = ['password', 'privateKey', 'passphrase'] as const;
export type PublicFileSource = Omit<FileSource, (typeof SECRETS)[number] | 'revision' | 'environmentId'> & {
  hasPassword: boolean; hasPrivateKey: boolean; hasPassphrase: boolean;
};
export type UnreadableFileSource = { id: string; createdAt: string; updatedAt: string };

type Row = {
  id: string; environment_id: string; config: string; created_at: string; updated_at: string;
  checked_at: string | null; check_success: number | null; check_error: string | null;
};
let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`CREATE TABLE IF NOT EXISTS file_sources (
      id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      checked_at TEXT, check_success INTEGER, check_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_file_sources_env ON file_sources(environment_id);`);
    initializedDb = connection;
  }
  return connection;
}

const context = (environmentId: string, id: string) => `file-source:${environmentId}:${id}`;

const FIELDS = ['name', 'protocol', 'host', 'port', 'username', 'password', 'path', 'implicit', 'verifyCertificate', 'ca', 'hostFingerprint', 'privateKey', 'passphrase'];
const CONTROL = /[\x00-\x1f\x7f]/;
export const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}=?$/;

export function validateFileSource(value: unknown, previous?: FileSourceConfig): FileSourceConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('A JSON object is required.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !FIELDS.includes(key))) throw new ConnectionError('Unsupported field.');
  const merged: Record<string, unknown> = { ...previous, ...input };

  const line = (key: string, label: string, max: number, required = true): string => {
    const item = merged[key] ?? '';
    if (typeof item !== 'string' || item.length > max || CONTROL.test(item) || (required && !item.trim())) throw new ConnectionError(`${label} is ${item ? 'invalid' : 'required'}.`);
    return key === 'password' || key === 'passphrase' ? item : item.trim();
  };
  const block = (key: string, label: string): string => {
    const item = merged[key] ?? '';
    if (typeof item !== 'string' || item.length > 65_536 || item.includes('\0')) throw new ConnectionError(`${label} is invalid.`);
    return item.trim() ? `${item.trim()}\n` : '';
  };
  const flag = (key: string, fallback: boolean): boolean => {
    const item = merged[key] ?? fallback;
    if (typeof item !== 'boolean') throw new ConnectionError(`${key} must be true or false.`);
    return item;
  };

  const protocol = merged.protocol as FileProtocol;
  if (!FILE_PROTOCOLS.includes(protocol)) throw new ConnectionError('Protocol must be ftp, ftps or sftp.');
  const host = line('host', 'Host', 255);
  if (/[\s/@]/.test(host)) throw new ConnectionError('Host must be a name or an address, without ftp:// nor a path.');
  const { port } = merged;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) throw new ConnectionError('Port must be between 1 and 65535.');
  let folder = line('path', 'Remote folder', 1000, false);
  if (folder && !folder.startsWith('/')) throw new ConnectionError('Remote folder must start with /, or be empty to open the login folder.');
  if (folder.split('/').includes('..')) throw new ConnectionError('Remote folder is invalid.');
  if (folder) folder = folder.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');

  const config: FileSourceConfig = {
    name: line('name', 'Name', 200), protocol, host, port, username: line('username', 'Username', 255), path: folder,
    password: line('password', 'Password', 4096, false),
    implicit: protocol === 'ftps' && flag('implicit', false),
    verifyCertificate: protocol !== 'ftps' || flag('verifyCertificate', true),
    ca: protocol === 'ftps' ? block('ca', 'CA certificate') : '',
    hostFingerprint: protocol === 'sftp' ? line('hostFingerprint', 'Host key fingerprint', 100) : '',
    privateKey: protocol === 'sftp' ? block('privateKey', 'Private key') : '',
    passphrase: protocol === 'sftp' ? line('passphrase', 'Key passphrase', 4096, false) : '',
  };
  if (protocol === 'sftp') {
    if (!FINGERPRINT.test(config.hostFingerprint)) throw new ConnectionError('The host key fingerprint must be SHA256: followed by its base64 hash.');
    if (!config.password && !config.privateKey) throw new ConnectionError('A password or a private key is required.');
  }
  // Saved secrets go to the server they were given for: pointing the source elsewhere asks for them again.
  if (previous && (previous.host.toLowerCase() !== host.toLowerCase() || previous.port !== port || (previous.protocol !== protocol && protocol === 'ftp'))
    && SECRETS.some((key) => previous[key] && input[key] === undefined && config[key])) {
    throw new ConnectionError('The server changed: enter its password or private key again.');
  }
  return config;
}

function fromRow(row: Row): FileSource {
  let config: FileSourceConfig;
  try { config = decryptCredentials(row.config, context(row.environment_id, row.id)) as FileSourceConfig; }
  catch { throw new ConnectionError('The saved credentials of this source cannot be decrypted: remove it and create it again.', 409); }
  return {
    ...config, id: row.id, environmentId: row.environment_id, revision: row.config, createdAt: row.created_at, updatedAt: row.updated_at,
    lastCheck: row.checked_at ? { at: row.checked_at, success: row.check_success === 1, error: row.check_error } : null,
  };
}

function toPublic({ password, privateKey, passphrase, revision: _revision, environmentId: _environmentId, ...source }: FileSource): PublicFileSource {
  return { ...source, hasPassword: !!password, hasPrivateKey: !!privateKey, hasPassphrase: !!passphrase };
}

export function listFileSources(environmentId: string): { sources: PublicFileSource[]; unreadable: UnreadableFileSource[] } {
  const rows = db().prepare('SELECT * FROM file_sources WHERE environment_id = ? ORDER BY created_at').all(environmentId) as Row[];
  const sources: PublicFileSource[] = [];
  const unreadable: UnreadableFileSource[] = [];
  for (const row of rows) {
    try { sources.push(toPublic(fromRow(row))); }
    catch { unreadable.push({ id: row.id, createdAt: row.created_at, updatedAt: row.updated_at }); }
  }
  return { sources, unreadable };
}

export function requireFileSource(environmentId: string, id: string): FileSource {
  const row = db().prepare('SELECT * FROM file_sources WHERE id = ? AND environment_id = ?').get(id, environmentId) as Row | undefined;
  if (!row) throw new ConnectionError('This source does not exist in this environment.', 404);
  return fromRow(row);
}

export function createFileSource(environmentId: string, payload: unknown): PublicFileSource {
  const config = validateFileSource(payload);
  const id = newId();
  const now = new Date().toISOString();
  db().prepare('INSERT INTO file_sources (id, environment_id, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, environmentId, encryptCredentials(config, context(environmentId, id)), now, now);
  return toPublic(requireFileSource(environmentId, id));
}

export function updateFileSource(environmentId: string, id: string, payload: unknown): PublicFileSource {
  const previous = requireFileSource(environmentId, id);
  const config = validateFileSource(payload, Object.fromEntries(FIELDS.map((key) => [key, previous[key as keyof FileSourceConfig]])) as FileSourceConfig);
  const changed = db().prepare(`UPDATE file_sources SET config = ?, updated_at = ?, checked_at = NULL, check_success = NULL, check_error = NULL
    WHERE id = ? AND environment_id = ? AND config = ?`)
    .run(encryptCredentials(config, context(environmentId, id)), new Date().toISOString(), id, environmentId, previous.revision);
  if (!changed.changes) throw new ConnectionError('This source changed or was removed: reload before editing.', 409);
  return toPublic(requireFileSource(environmentId, id));
}

/** No decryption here: a source whose credentials became unreadable can still be removed. */
export function deleteFileSource(environmentId: string, id: string): void {
  const removed = db().prepare('DELETE FROM file_sources WHERE id = ? AND environment_id = ?').run(id, environmentId);
  if (!removed.changes) throw new ConnectionError('This source does not exist in this environment.', 404);
}

export function recordFileSourceCheck(source: FileSource, error: string | null): void {
  db().prepare('UPDATE file_sources SET checked_at = ?, check_success = ?, check_error = ? WHERE id = ? AND environment_id = ? AND config = ?')
    .run(new Date().toISOString(), error === null ? 1 : 0, error, source.id, source.environmentId, source.revision);
}
