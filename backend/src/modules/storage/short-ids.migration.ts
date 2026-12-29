/**
 * One-off migration: replaces every UUID id of the platform with a short id.
 *
 * Which UUIDs are migrated:
 *  - every UUID that is the single-column primary key of a row (an object the
 *    platform owns: user, contact, graph, calendar, message, …);
 *  - UUIDs in graph_sync_links.target_id, which always name a platform record,
 *    even one deleted since.
 * Each of these is then rewritten wherever it occurs in any text column: foreign
 * keys, JSON documents (graph configs, task dependencies, contact profiles…),
 * message bodies and preference keys.
 *
 * UUIDs the platform does not own (graph_sync_links.external_key, keys from
 * external sources, file names) are left as they are.
 *
 * Saved database connection credentials are encrypted with their
 * "environment_id:db_id" as authenticated data, so they are decrypted before
 * the ids change and encrypted again under the new ids.
 *
 * A copy of the database is written to storage/app.db.pre-short-ids.bak first.
 */

import fs from 'fs';
import type Database from 'better-sqlite3';
import { claimShortId, ensureShortIdRegistry, reserveShortIds, SHORT_ID_PATTERN } from './ids';
import { decryptCredentials, encryptCredentials } from '../connections/credentials';

const MIGRATION = 'short-ids-v1';
const UUID_FULL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_ANY = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// Cheap SQL prefilter for "contains something shaped like a UUID".
const UUID_GLOB = '*[0-9a-fA-F]-[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-*';
const PLATFORM_REFERENCE_COLUMNS: Array<[table: string, column: string]> = [['graph_sync_links', 'target_id']];

type Column = { name: string; type: string; pk: number };

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

function tablesOf(db: Database.Database): Array<{ name: string; withoutRowid: boolean }> {
  return (db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string; sql: string }>)
    .map((row) => ({ name: row.name, withoutRowid: /WITHOUT\s+ROWID/i.test(row.sql ?? '') }));
}

function columnsOf(db: Database.Database, table: string): Column[] {
  return db.prepare(`PRAGMA table_info(${quote(table)})`).all() as Column[];
}

function tableExists(db: Database.Database, table: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

export function migrateToShortIds(db: Database.Database, backupPath: string | null): { mapped: number; rowsUpdated: number } | null {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)');
  ensureShortIdRegistry(db);
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?').get(MIGRATION)) return null;

  const tables = tablesOf(db).filter((table) => table.name !== 'short_ids' && table.name !== 'schema_migrations');

  // Collect owned UUIDs, and reserve existing short-looking ids so they are never reissued.
  const uuids = new Set<string>();
  const existingShort = new Set<string>();
  for (const table of tables) {
    const primary = columnsOf(db, table.name).filter((column) => column.pk > 0);
    if (primary.length !== 1) continue;
    for (const row of db.prepare(`SELECT ${quote(primary[0].name)} AS v FROM ${quote(table.name)}`).all() as Array<{ v: unknown }>) {
      if (typeof row.v !== 'string') continue;
      if (UUID_FULL.test(row.v)) uuids.add(row.v.toLowerCase());
      else if (SHORT_ID_PATTERN.test(row.v)) existingShort.add(row.v);
    }
  }
  for (const [table, column] of PLATFORM_REFERENCE_COLUMNS) {
    if (!tableExists(db, table)) continue;
    for (const row of db.prepare(`SELECT DISTINCT ${quote(column)} AS v FROM ${quote(table)}`).all() as Array<{ v: unknown }>) {
      if (typeof row.v === 'string' && UUID_FULL.test(row.v)) uuids.add(row.v.toLowerCase());
    }
  }

  const markApplied = db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)');
  if (uuids.size === 0) {
    db.transaction(() => { reserveShortIds(db, existingShort); markApplied.run(MIGRATION, new Date().toISOString()); })();
    return { mapped: 0, rowsUpdated: 0 };
  }

  if (backupPath && !fs.existsSync(backupPath)) db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);

  const foreignKeys = db.pragma('foreign_keys', { simple: true });
  db.pragma('foreign_keys = OFF');
  const violationsBefore = (db.pragma('foreign_key_check') as unknown[]).length;
  let rowsUpdated = 0;
  try {
    db.transaction(() => {
      reserveShortIds(db, existingShort);
      const mapping = new Map<string, string>();
      for (const uuid of uuids) mapping.set(uuid, claimShortId(db));
      const rewrite = (text: string) => text.replace(UUID_ANY, (match) => mapping.get(match.toLowerCase()) ?? match);
      const credentials = readConnectionCredentials(db);

      for (const table of tables) {
        const columns = columnsOf(db, table.name).filter((column) => !/BLOB/i.test(column.type));
        if (!columns.length) continue;
        if (table.withoutRowid) {
          // No rowid to address rows by: rewrite column by column with SQL replace().
          for (const column of columns) {
            const values = db.prepare(`SELECT DISTINCT ${quote(column.name)} AS v FROM ${quote(table.name)} WHERE typeof(${quote(column.name)}) = 'text' AND ${quote(column.name)} GLOB ?`).all(UUID_GLOB) as Array<{ v: string }>;
            const update = db.prepare(`UPDATE ${quote(table.name)} SET ${quote(column.name)} = ? WHERE ${quote(column.name)} = ?`);
            for (const { v } of values) {
              const next = rewrite(v);
              if (next !== v) rowsUpdated += update.run(next, v).changes;
            }
          }
          continue;
        }
        const filter = columns.map((column) => `(typeof(${quote(column.name)}) = 'text' AND ${quote(column.name)} GLOB @glob)`).join(' OR ');
        const rows = db.prepare(`SELECT rowid AS __rowid, ${columns.map((column) => quote(column.name)).join(', ')} FROM ${quote(table.name)} WHERE ${filter}`).all({ glob: UUID_GLOB }) as Array<Record<string, unknown>>;
        for (const row of rows) {
          const changes: Array<[string, string]> = [];
          for (const column of columns) {
            const value = row[column.name];
            if (typeof value !== 'string') continue;
            const next = rewrite(value);
            if (next !== value) changes.push([column.name, next]);
          }
          if (!changes.length) continue;
          db.prepare(`UPDATE ${quote(table.name)} SET ${changes.map(([name]) => `${quote(name)} = ?`).join(', ')} WHERE rowid = ?`)
            .run(...changes.map(([, next]) => next), row.__rowid);
          rowsUpdated += 1;
        }
      }

      rewriteConnectionCredentials(db, credentials);

      const violations = db.pragma('foreign_key_check') as unknown[];
      if (violations.length > violationsBefore) throw new Error(`Short id migration would break ${violations.length - violationsBefore} foreign key(s)`);
      markApplied.run(MIGRATION, new Date().toISOString());
    })();
  } finally {
    db.pragma(`foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`);
  }
  return { mapped: uuids.size, rowsUpdated };
}

type ConnectionSecret = { rowid: number; config: string; value: unknown };

/** Decrypts saved connection credentials while their rows still carry the ids they were encrypted under. */
function readConnectionCredentials(db: Database.Database): ConnectionSecret[] {
  if (!tableExists(db, 'environment_db_connections')) return [];
  const rows = db.prepare('SELECT rowid AS rowid, environment_id, db_id, config FROM environment_db_connections')
    .all() as Array<{ rowid: number; environment_id: string; db_id: string; config: string }>;
  const secrets: ConnectionSecret[] = [];
  for (const row of rows) {
    // Credentials that are already unreadable stay as they are: they can only be removed.
    try { secrets.push({ rowid: row.rowid, config: row.config, value: decryptCredentials(row.config, `${row.environment_id}:${row.db_id}`) }); }
    catch { /* unreadable */ }
  }
  return secrets;
}

/** Encrypts the credentials read by readConnectionCredentials again, under the rows' new ids. */
function rewriteConnectionCredentials(db: Database.Database, secrets: ConnectionSecret[]): void {
  const select = db.prepare('SELECT environment_id, db_id FROM environment_db_connections WHERE rowid = ? AND config = ?');
  const update = db.prepare('UPDATE environment_db_connections SET config = ? WHERE rowid = ?');
  for (const secret of secrets) {
    const row = select.get(secret.rowid, secret.config) as { environment_id: string; db_id: string } | undefined;
    if (row) update.run(encryptCredentials(secret.value, `${row.environment_id}:${row.db_id}`), secret.rowid);
  }
}
