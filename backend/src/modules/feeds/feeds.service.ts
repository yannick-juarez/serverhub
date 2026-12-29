import { newId } from '../storage/ids';
import { getDb } from '../storage/db';

export type FeedInput = {
  name: string;
  m3uUrl: string;
  type: 'tv' | 'cctv' | 'feed';
  country: string | null;
  category: string | null;
};
export type Feed = FeedInput & { id: string };

export class FeedError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS feeds (
        id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        name TEXT NOT NULL, m3u_url TEXT NOT NULL, type TEXT NOT NULL,
        country TEXT, category TEXT, created_at TEXT NOT NULL,
        UNIQUE(environment_id, m3u_url)
      );
    `);
    initializedDb = connection;
  }
  return connection;
}

type FeedRow = { id: string; name: string; m3u_url: string; type: FeedInput['type']; country: string | null; category: string | null };
function map(row: FeedRow): Feed {
  return { id: row.id, name: row.name, m3uUrl: row.m3u_url, type: row.type, country: row.country, category: row.category };
}
export function list(environmentId: string): Feed[] {
  return (db().prepare('SELECT id, name, m3u_url, type, country, category FROM feeds WHERE environment_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(environmentId) as FeedRow[]).map(map);
}
function find(environmentId: string, id: string): Feed {
  const row = db().prepare('SELECT id, name, m3u_url, type, country, category FROM feeds WHERE environment_id = ? AND id = ?')
    .get(environmentId, id) as FeedRow | undefined;
  if (!row) throw new FeedError('Feed not found.', 404);
  return map(row);
}
function ensureUnique(environmentId: string, url: string, exceptId = ''): void {
  if (db().prepare('SELECT 1 FROM feeds WHERE environment_id = ? AND m3u_url = ? AND id != ?').get(environmentId, url, exceptId)) {
    throw new FeedError('This feed URL already exists.', 409);
  }
}
export function create(environmentId: string, input: FeedInput): Feed {
  const connection = db();
  return connection.transaction(() => {
    ensureUnique(environmentId, input.m3uUrl);
    const id = newId();
    connection.prepare('INSERT INTO feeds VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      id, environmentId, input.name, input.m3uUrl, input.type, input.country, input.category, new Date().toISOString(),
    );
    return find(environmentId, id);
  })();
}
export function update(environmentId: string, id: string, input: FeedInput): Feed {
  const connection = db();
  return connection.transaction(() => {
    find(environmentId, id);
    ensureUnique(environmentId, input.m3uUrl, id);
    connection.prepare('UPDATE feeds SET name = ?, m3u_url = ?, type = ?, country = ?, category = ? WHERE environment_id = ? AND id = ?')
      .run(input.name, input.m3uUrl, input.type, input.country, input.category, environmentId, id);
    return find(environmentId, id);
  })();
}
export function remove(environmentId: string, id: string): void {
  if (!db().prepare('DELETE FROM feeds WHERE environment_id = ? AND id = ?').run(environmentId, id).changes) {
    throw new FeedError('Feed not found.', 404);
  }
}

export function importFeeds(environmentId: string, inputs: FeedInput[]): { imported: number; skipped: number } {
  const connection = db();
  return connection.transaction(() => {
    let imported = 0;
    for (const input of inputs) {
      if (connection.prepare('SELECT 1 FROM feeds WHERE environment_id = ? AND m3u_url = ?').get(environmentId, input.m3uUrl)) continue;
      create(environmentId, input);
      imported++;
    }
    return { imported, skipped: inputs.length - imported };
  })();
}
