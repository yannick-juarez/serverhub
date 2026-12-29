import { newId } from '../storage/ids';
import { getDb } from '../storage/db';

/**
 * Desktops: boards of shortcuts (links, apps, files, folders, graphs) that each user arranges freely, per environment.
 * A desktop keeps both arrangements of every shortcut, the grid cell and the free position, so switching
 * layout never loses the other one.
 */
export type DesktopLayout = 'grid' | 'free';
export type DesktopIconSize = 'sm' | 'md' | 'lg';
/** `group` is a folder of the desktop itself, holding other shortcuts; `folder` is a shortcut to a server folder. */
export type DesktopItemKind = 'link' | 'app' | 'file' | 'folder' | 'graph' | 'group';
export type DesktopItem = {
  id: string;
  kind: DesktopItemKind;
  label: string;
  /**
   * URL (link), application id (app), server path (file, folder); empty for a group. A graph is `<graphId>` when it opens
   * in Graph, `<graphId>:<appId>:<nodeId>` for one of its outputs in its app (`*`: all those the app shows).
   */
  target: string;
  /** Group holding the shortcut, or null when it lies on the desktop. */
  parentId: string | null;
  color: string | null;
  grid: { col: number; row: number };
  free: { x: number; y: number };
};
export type DesktopSettings = { name: string; layout: DesktopLayout; iconSize: DesktopIconSize; items: DesktopItem[] };
export type Desktop = DesktopSettings & { id: string; createdAt: string; updatedAt: string };
export type DesktopActor = { username: string; environmentId: string };

type Row = { id: string; name: string; data: string; created_at: string; updated_at: string };

export class DesktopError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

export const DESKTOP_LIMITS = { desktops: 50, items: 500, label: 80, target: 2048, cell: 999, coordinate: 100_000 };

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS desktops (
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        owner TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(environment_id, owner, id)
      );
    `);
    initializedDb = connection;
  }
  return connection;
}

const ownerOf = (actor: DesktopActor): string => actor.username.trim().toLowerCase();

function toDesktop(row: Row): Desktop {
  const data = JSON.parse(row.data) as Omit<DesktopSettings, 'name'>;
  const items = data.items.map((item) => ({ ...item, parentId: item.parentId ?? null }));
  return { id: row.id, name: row.name, layout: data.layout, iconSize: data.iconSize, items, createdAt: row.created_at, updatedAt: row.updated_at };
}

const serialize = (settings: DesktopSettings): string =>
  JSON.stringify({ layout: settings.layout, iconSize: settings.iconSize, items: settings.items });

function insert(actor: DesktopActor, settings: DesktopSettings): Desktop {
  const now = new Date().toISOString();
  const id = newId();
  db().prepare('INSERT INTO desktops VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(actor.environmentId, ownerOf(actor), id, settings.name, serialize(settings), now, now);
  return get(actor, id);
}

function rows(actor: DesktopActor): Row[] {
  return db().prepare('SELECT id, name, data, created_at, updated_at FROM desktops WHERE environment_id = ? AND owner = ? ORDER BY created_at, rowid')
    .all(actor.environmentId, ownerOf(actor)) as Row[];
}

/** The user's desktops in this environment; a first, empty one is created on the first visit. */
export function list(actor: DesktopActor): Desktop[] {
  const existing = rows(actor);
  if (existing.length) return existing.map(toDesktop);
  insert(actor, { name: 'Desktop', layout: 'grid', iconSize: 'md', items: [] });
  return rows(actor).map(toDesktop);
}

export function get(actor: DesktopActor, id: string): Desktop {
  const row = db().prepare('SELECT id, name, data, created_at, updated_at FROM desktops WHERE environment_id = ? AND owner = ? AND id = ?')
    .get(actor.environmentId, ownerOf(actor), id) as Row | undefined;
  if (!row) throw new DesktopError('Desktop not found.', 404);
  return toDesktop(row);
}

export function create(actor: DesktopActor, settings: DesktopSettings): Desktop {
  return db().transaction(() => {
    if (rows(actor).length >= DESKTOP_LIMITS.desktops) throw new DesktopError(`At most ${DESKTOP_LIMITS.desktops} desktops.`, 409);
    return insert(actor, settings);
  })();
}

export function update(actor: DesktopActor, id: string, settings: DesktopSettings): Desktop {
  return db().transaction(() => {
    get(actor, id);
    db().prepare('UPDATE desktops SET name = ?, data = ?, updated_at = ? WHERE environment_id = ? AND owner = ? AND id = ?')
      .run(settings.name, serialize(settings), new Date().toISOString(), actor.environmentId, ownerOf(actor), id);
    return get(actor, id);
  })();
}

export function remove(actor: DesktopActor, id: string): void {
  db().transaction(() => {
    get(actor, id);
    if (rows(actor).length <= 1) throw new DesktopError('The last desktop cannot be deleted.', 409);
    db().prepare('DELETE FROM desktops WHERE environment_id = ? AND owner = ? AND id = ?').run(actor.environmentId, ownerOf(actor), id);
  })();
}
