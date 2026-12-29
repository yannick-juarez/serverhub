import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { ensureStorageReady, type StoredDbConnection } from '../storage/storage.service';
import { getPrimaryEnvironmentId } from '../environments/environments.service';
import { decryptCredentials, encryptCredentials } from './credentials';

export class ConnectionError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

export type SshTunnel = {
  host: string;
  port: number;
  username: string;
  hostFingerprint: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
};
export type DbConnectionInput = Pick<StoredDbConnection, 'name' | 'engine' | 'host' | 'port' | 'username' | 'password' | 'default_database'> & {
  tls: 'disabled' | 'verify';
  ca?: string;
  ssh?: SshTunnel | null;
};
export type DbConnection = DbConnectionInput & Pick<StoredDbConnection, 'db_id' | 'created_at' | 'updated_at'> & {
  environment_id: string;
  configRevision: string;
  lastCheck: { at: string; success: boolean; error: string | null } | null;
};
export type PublicDbConnection = Omit<DbConnection, 'password' | 'ssh' | 'configRevision'> & {
  hasPassword: boolean;
  ssh: (Omit<SshTunnel, 'password' | 'privateKey' | 'passphrase'> & {
    hasPassword: boolean; hasPrivateKey: boolean; hasPassphrase: boolean;
  }) | null;
};
/** A saved connection whose credentials can no longer be decrypted (credential key changed or lost): it can only be removed. */
export type UnreadableDbConnection = { db_id: string; created_at: string; updated_at: string };
export type ConnectionsResponse = { db: PublicDbConnection[]; ssh: []; unreadable: UnreadableDbConnection[] };
type Row = {
  db_id: string; environment_id: string; config: string; created_at: string; updated_at: string;
  checked_at: string | null; check_success: number | null; check_error: string | null;
};
let initialized: ReturnType<typeof getDb> | undefined;

function database() {
  const db = getDb();
  if (initialized !== db) {
    ensureStorageReady();
    const primary = getPrimaryEnvironmentId();
    db.exec(`CREATE TABLE IF NOT EXISTS environment_db_connections (
      db_id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      checked_at TEXT, check_success INTEGER, check_error TEXT
    );
    CREATE INDEX IF NOT EXISTS environment_db_connections_scope ON environment_db_connections(environment_id);
    CREATE TRIGGER IF NOT EXISTS environment_db_connections_delete_requests
    AFTER DELETE ON environment_db_connections BEGIN
      DELETE FROM sql_requests WHERE db_id = OLD.db_id;
      DELETE FROM request_folders WHERE db_id = OLD.db_id;
    END;`);
    const legacy = db.prepare('SELECT * FROM db_connections').all() as StoredDbConnection[];
    db.transaction(() => {
      const insert = db.prepare(`INSERT OR IGNORE INTO environment_db_connections
        (db_id, environment_id, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`);
      for (const connection of legacy) {
        const { db_id, created_at, updated_at, ...config } = connection;
        insert.run(db_id, primary, encryptCredentials({ ...config, tls: 'disabled', ssh: null }, `${primary}:${db_id}`), created_at, updated_at);
      }
      db.exec('DELETE FROM db_connections');
    })();
    initialized = db;
  }
  return db;
}

function readCredentials(row: Row): unknown {
  try {
    return decryptCredentials(row.config, `${row.environment_id}:${row.db_id}`);
  } catch {
    throw new ConnectionError('The saved credentials of this connection cannot be decrypted: the credential key '
      + '(DB_CREDENTIAL_KEY or storage/db-credentials.key) is not the one they were saved with. Remove the connection and create it again.', 409);
  }
}

function fromRow(row: Row): DbConnection {
  const config = validateDbInput(readCredentials(row));
  return {
    ...config, db_id: row.db_id, environment_id: row.environment_id,
    configRevision: row.config,
    created_at: row.created_at, updated_at: row.updated_at,
    lastCheck: row.checked_at ? { at: row.checked_at, success: row.check_success === 1, error: row.check_error } : null,
  };
}
function publicConnection(connection: DbConnection): PublicDbConnection {
  const { password, ssh, configRevision: _configRevision, ...rest } = connection;
  if (!ssh) return { ...rest, hasPassword: Boolean(password), ssh: null };
  const { password: sshPassword, privateKey, passphrase, ...tunnel } = ssh;
  return {
    ...rest, hasPassword: Boolean(password),
    ssh: { ...tunnel, hasPassword: Boolean(sshPassword), hasPrivateKey: Boolean(privateKey), hasPassphrase: Boolean(passphrase) },
  };
}

export function validateDbInput(value: unknown, previous?: DbConnectionInput): DbConnectionInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('Connection must be an object.');
  const input = value as Record<string, unknown>;
  const allowed = ['name', 'engine', 'host', 'port', 'username', 'password', 'default_database', 'tls', 'ca', 'ssh'];
  if (Object.keys(input).some((field) => !allowed.includes(field))) throw new ConnectionError('Unsupported connection field.');
  const merged: Record<string, unknown> = { ...previous, ...input };
  // Only input fields participate in validation; stored metadata is never editable.
  for (const field of Object.keys(merged)) if (!allowed.includes(field)) delete merged[field];
  function text(field: string, limit: number, empty = false): string {
    const value = merged[field];
    if (typeof value !== 'string' || value.length > limit || (!empty && !value.trim()) || value.includes('\0')) {
      throw new ConnectionError(`Invalid ${field}.`);
    }
    return field === 'password' || field === 'ca' ? value : value.trim();
  }
  const engine = merged.engine;
  if (engine !== 'mysql' && engine !== 'postgresql') throw new ConnectionError('Engine must be mysql or postgresql.');
  const port = merged.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new ConnectionError('Port must be between 1 and 65535.');
  const tls = merged.tls ?? 'verify';
  if (tls !== 'verify' && tls !== 'disabled') throw new ConnectionError('TLS must be disabled or verify.');
  const password = merged.password === undefined ? '' : text('password', 65536, true);
  const ca = merged.ca === undefined ? '' : text('ca', 65536, true);
  let ssh: SshTunnel | null = null;
  if (merged.ssh !== undefined && merged.ssh !== null) {
    if (typeof merged.ssh !== 'object' || Array.isArray(merged.ssh)) throw new ConnectionError('Invalid SSH tunnel.');
    const raw = merged.ssh as Record<string, unknown>;
    const fields = ['host', 'port', 'username', 'hostFingerprint', 'password', 'privateKey', 'passphrase'];
    if (Object.keys(raw).some((field) => !fields.includes(field))) throw new ConnectionError('Unsupported SSH field.');
    const tunnel: Record<string, unknown> = { ...previous?.ssh, ...raw };
    for (const field of Object.keys(tunnel)) if (!fields.includes(field)) delete tunnel[field];
    for (const field of ['host', 'username', 'hostFingerprint']) {
      if (typeof tunnel[field] !== 'string' || !tunnel[field].trim() || tunnel[field].length > 255 || tunnel[field].includes('\0')) {
        throw new ConnectionError(`Invalid SSH ${field}.`);
      }
    }
    if (typeof tunnel.port !== 'number' || !Number.isInteger(tunnel.port) || tunnel.port < 1 || tunnel.port > 65535) throw new ConnectionError('Invalid SSH port.');
    if (!/^SHA256:[A-Za-z0-9+/]{43}=?$/.test(String(tunnel.hostFingerprint))) throw new ConnectionError('SSH host fingerprint must be SHA256: followed by its base64 hash.');
    for (const field of ['password', 'privateKey', 'passphrase']) {
      if (tunnel[field] !== undefined && (typeof tunnel[field] !== 'string' || tunnel[field].length > 65536 || tunnel[field].includes('\0'))) {
        throw new ConnectionError(`Invalid SSH ${field}.`);
      }
    }
    if (!tunnel.password && !tunnel.privateKey) throw new ConnectionError('An SSH password or private key is required.');
    ssh = {
      host: String(tunnel.host).trim(), port: tunnel.port, username: String(tunnel.username).trim(),
      hostFingerprint: String(tunnel.hostFingerprint),
      ...(typeof tunnel.password === 'string' ? { password: tunnel.password } : {}),
      ...(typeof tunnel.privateKey === 'string' ? { privateKey: tunnel.privateKey } : {}),
      ...(typeof tunnel.passphrase === 'string' ? { passphrase: tunnel.passphrase } : {}),
    };
  }
  return { name: text('name', 200), engine, host: text('host', 255), port, username: text('username', 200),
    password, default_database: text('default_database', 255, true), tls, ca, ssh };
}

export async function listConnections(environmentId: string): Promise<ConnectionsResponse> {
  const rows = database().prepare('SELECT * FROM environment_db_connections WHERE environment_id = ? ORDER BY created_at').all(environmentId) as Row[];
  const db: PublicDbConnection[] = [];
  const unreadable: UnreadableDbConnection[] = [];
  for (const row of rows) {
    // One connection saved with another credential key must not hide the others.
    try { db.push(publicConnection(fromRow(row))); }
    catch { unreadable.push({ db_id: row.db_id, created_at: row.created_at, updated_at: row.updated_at }); }
  }
  return { db, ssh: [], unreadable };
}
export async function getDbConnectionById(dbId: string, environmentId: string): Promise<DbConnection | null> {
  const row = database().prepare('SELECT * FROM environment_db_connections WHERE db_id = ? AND environment_id = ?').get(dbId, environmentId) as Row | undefined;
  return row ? fromRow(row) : null;
}
export async function requireDbConnection(dbId: string, environmentId: string): Promise<DbConnection> {
  const connection = await getDbConnectionById(dbId, environmentId);
  if (!connection) throw new ConnectionError('Database connection not found in this environment.', 404);
  return connection;
}
export async function createDbConnection(payload: unknown, environmentId: string): Promise<PublicDbConnection> {
  const config = validateDbInput(payload);
  const db_id = newId();
  const now = new Date().toISOString();
  const db = database();
  const configRevision = encryptCredentials(config, `${environmentId}:${db_id}`);
  db.prepare(`INSERT INTO environment_db_connections (db_id, environment_id, config, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(db_id, environmentId, configRevision, now, now);
  return publicConnection({ ...config, db_id, configRevision, environment_id: environmentId, created_at: now, updated_at: now, lastCheck: null });
}
export async function updateDbConnection(dbId: string, patch: unknown, environmentId: string): Promise<PublicDbConnection> {
  const previous = await requireDbConnection(dbId, environmentId);
  const config = validateDbInput(patch, previous);
  const now = new Date().toISOString();
  const configRevision = encryptCredentials(config, `${environmentId}:${dbId}`);
  const result = database().prepare(`UPDATE environment_db_connections SET config = ?, updated_at = ?,
    checked_at = NULL, check_success = NULL, check_error = NULL WHERE db_id = ? AND environment_id = ? AND config = ?`)
    .run(configRevision, now, dbId, environmentId, previous.configRevision);
  if (!result.changes) throw new ConnectionError('Connection changed or was removed; reload before editing.', 409);
  return publicConnection({ ...previous, ...config, configRevision, updated_at: now, lastCheck: null });
}
export async function deleteDbConnection(dbId: string, environmentId: string): Promise<void> {
  // No decryption here, so connections whose credentials became unreadable can still be removed.
  const result = database().prepare('DELETE FROM environment_db_connections WHERE db_id = ? AND environment_id = ?').run(dbId, environmentId);
  if (!result.changes) throw new ConnectionError('Database connection not found in this environment.', 404);
}
export function recordConnectionCheck(connection: DbConnection, success: boolean, error: string | null): void {
  database().prepare(`UPDATE environment_db_connections SET checked_at = ?, check_success = ?, check_error = ?
    WHERE db_id = ? AND environment_id = ? AND config = ?`)
    .run(new Date().toISOString(), Number(success), error, connection.db_id, connection.environment_id, connection.configRevision);
}
