import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const originalCwd = process.cwd();
const directory = mkdtempSync(path.join(tmpdir(), 'serverhub-short-ids-'));
process.chdir(directory);
after(() => { process.chdir(originalCwd); rmSync(directory, { recursive: true, force: true }); });

test('short id migration keeps saved connection credentials readable', async () => {
  const { migrateToShortIds } = await import('../src/modules/storage/short-ids.migration');
  const { decryptCredentials, encryptCredentials } = await import('../src/modules/connections/credentials');
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE environment_db_connections (db_id TEXT PRIMARY KEY, environment_id TEXT NOT NULL, config TEXT NOT NULL);
    CREATE TABLE sql_requests (id TEXT PRIMARY KEY, db_id TEXT)`);
  const dbId = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const secret = { name: 'Main', password: 'hunter2' };
  db.prepare('INSERT INTO environment_db_connections VALUES (?, ?, ?)').run(dbId, 'demo', encryptCredentials(secret, `demo:${dbId}`));
  db.prepare('INSERT INTO environment_db_connections VALUES (?, ?, ?)').run('7c9e6679-7425-40de-944b-e07fc1f90ae7', 'demo', 'broken.config.value');

  assert.equal(migrateToShortIds(db, null)?.mapped, 2);
  const rows = db.prepare('SELECT db_id, environment_id, config FROM environment_db_connections ORDER BY config = ? DESC').all('broken.config.value') as Array<{ db_id: string; environment_id: string; config: string }>;
  assert.equal(rows[0].config, 'broken.config.value');
  const migrated = rows[1];
  assert.notEqual(migrated.db_id, dbId);
  assert.deepEqual(decryptCredentials(migrated.config, `${migrated.environment_id}:${migrated.db_id}`), secret);
});
