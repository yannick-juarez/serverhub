import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { SAMPLE_SITUATIONS } from './samples';

export type CategoryKind = 'priority' | 'status' | 'tag';
export type CategoryColor = 'rose' | 'orange' | 'amber' | 'blue' | 'violet' | 'emerald' | 'neutral';
export type Category = { id: string; label: string; color: CategoryColor; closed: boolean };
export type CategoryInput = Omit<Category, 'id'>;
type Situation = Omit<(typeof SAMPLE_SITUATIONS)[number], 'priority' | 'status' | 'tags'> & {
  priority: string; status: string; tags: string[];
};
export type SituationData = { priorities: Category[]; statuses: Category[]; tags: Category[]; situations: Situation[] };
type CategoryRow = { kind: CategoryKind; id: string; label: string; color: CategoryColor; closed: number };
type SituationRow = { data: string };

export class SituationError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

const defaults: Record<CategoryKind, Category[]> = {
  priority: [
    { id: 'critical', label: 'critical', color: 'rose', closed: false },
    { id: 'high', label: 'high', color: 'orange', closed: false },
    { id: 'medium', label: 'medium', color: 'amber', closed: false },
    { id: 'low', label: 'low', color: 'blue', closed: false },
  ],
  status: [
    { id: 'open', label: 'open', color: 'neutral', closed: false },
    { id: 'investigating', label: 'investigating', color: 'violet', closed: false },
    { id: 'mitigating', label: 'mitigating', color: 'amber', closed: false },
    { id: 'resolved', label: 'resolved', color: 'emerald', closed: true },
    { id: 'closed', label: 'closed', color: 'neutral', closed: true },
  ],
  tag: ['Security', 'Infrastructure', 'Network', 'Database', 'API', 'Compliance', 'Finance', 'Operations', 'Global', 'Tech']
    .map((label) => ({ id: label, label, color: 'neutral', closed: false })),
};

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS situation_environments (
        environment_id TEXT PRIMARY KEY REFERENCES environments(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS situation_categories (
        environment_id TEXT NOT NULL REFERENCES situation_environments(environment_id) ON DELETE CASCADE,
        kind TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL, color TEXT NOT NULL, closed INTEGER NOT NULL,
        PRIMARY KEY(environment_id, kind, id)
      );
      CREATE TABLE IF NOT EXISTS situation_items (
        environment_id TEXT NOT NULL REFERENCES situation_environments(environment_id) ON DELETE CASCADE,
        id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(environment_id, id)
      );
    `);
    initializedDb = connection;
  }
  return connection;
}

function initialize(environmentId: string): void {
  const connection = db();
  connection.transaction(() => {
    const created = connection.prepare('INSERT OR IGNORE INTO situation_environments(environment_id) VALUES (?)').run(environmentId);
    if (!created.changes) return;
    const insertCategory = connection.prepare('INSERT INTO situation_categories VALUES (?, ?, ?, ?, ?, ?)');
    for (const kind of Object.keys(defaults) as CategoryKind[]) {
      for (const category of defaults[kind]) {
        insertCategory.run(environmentId, kind, category.id, category.label, category.color, Number(category.closed));
      }
    }
    const insertSituation = connection.prepare('INSERT INTO situation_items VALUES (?, ?, ?)');
    for (const situation of SAMPLE_SITUATIONS) insertSituation.run(environmentId, situation.id, JSON.stringify(situation));
  })();
}

export function list(environmentId: string): SituationData {
  initialize(environmentId);
  const rows = db().prepare('SELECT kind, id, label, color, closed FROM situation_categories WHERE environment_id = ? ORDER BY rowid')
    .all(environmentId) as CategoryRow[];
  const categories = (kind: CategoryKind): Category[] => rows.filter((row) => row.kind === kind)
    .map(({ id, label, color, closed }) => ({ id, label, color, closed: Boolean(closed) }));
  const situations = (db().prepare('SELECT data FROM situation_items WHERE environment_id = ? ORDER BY rowid')
    .all(environmentId) as SituationRow[]).map((row) => JSON.parse(row.data) as Situation);
  return { priorities: categories('priority'), statuses: categories('status'), tags: categories('tag'), situations };
}

function ensureUnique(environmentId: string, kind: CategoryKind, label: string, except?: string): void {
  const rows = db().prepare('SELECT id, label FROM situation_categories WHERE environment_id = ? AND kind = ?')
    .all(environmentId, kind) as Pick<Category, 'id' | 'label'>[];
  if (rows.some((row) => row.id !== except && row.label.toLocaleLowerCase() === label.toLocaleLowerCase())) {
    throw new SituationError('A category with this name already exists.', 409);
  }
}

function find(environmentId: string, kind: CategoryKind, id: string): CategoryRow {
  const row = db().prepare('SELECT kind, id, label, color, closed FROM situation_categories WHERE environment_id = ? AND kind = ? AND id = ?')
    .get(environmentId, kind, id) as CategoryRow | undefined;
  if (!row) throw new SituationError('Category not found.', 404);
  return row;
}

function insert(environmentId: string, kind: CategoryKind, input: CategoryInput): string {
  ensureUnique(environmentId, kind, input.label);
  const id = newId();
  db().prepare('INSERT INTO situation_categories VALUES (?, ?, ?, ?, ?, ?)')
    .run(environmentId, kind, id, input.label, input.color, Number(input.closed));
  return id;
}

export function create(environmentId: string, kind: CategoryKind, input: CategoryInput): SituationData {
  initialize(environmentId);
  db().transaction(() => insert(environmentId, kind, input))();
  return list(environmentId);
}

export function update(environmentId: string, kind: CategoryKind, id: string, input: CategoryInput): SituationData {
  initialize(environmentId);
  db().transaction(() => {
    find(environmentId, kind, id);
    ensureUnique(environmentId, kind, input.label, id);
    db().prepare('UPDATE situation_categories SET label = ?, color = ?, closed = ? WHERE environment_id = ? AND kind = ? AND id = ?')
      .run(input.label, input.color, Number(input.closed), environmentId, kind, id);
  })();
  return list(environmentId);
}

export function remove(environmentId: string, kind: CategoryKind, id: string, targetId?: string, newTarget?: CategoryInput): SituationData {
  initialize(environmentId);
  db().transaction(() => {
    find(environmentId, kind, id);
    if (targetId && newTarget) throw new SituationError('Choose an existing or a new replacement, not both.');
    const items = (db().prepare('SELECT id, data FROM situation_items WHERE environment_id = ?').all(environmentId) as Array<{ id: string; data: string }>)
      .map((row) => ({ id: row.id, situation: JSON.parse(row.data) as Situation }));
    const affected = items.filter(({ situation }) => kind === 'tag' ? situation.tags.includes(id) : situation[kind] === id);
    let target = targetId;
    if (newTarget) target = insert(environmentId, kind, newTarget);
    if (target) {
      if (target === id) throw new SituationError('The replacement must be different.');
      find(environmentId, kind, target);
    } else if (affected.length > 0) {
      throw new SituationError('A replacement is required for categories in use.');
    } else if (kind !== 'tag') {
      const count = (db().prepare('SELECT COUNT(*) AS count FROM situation_categories WHERE environment_id = ? AND kind = ?')
        .get(environmentId, kind) as { count: number }).count;
      if (count === 1) throw new SituationError('At least one category is required.');
    }
    if (target) {
      const save = db().prepare('UPDATE situation_items SET data = ? WHERE environment_id = ? AND id = ?');
      for (const { id: situationId, situation } of affected) {
        if (kind === 'tag') situation.tags = [...new Set(situation.tags.map((tag) => tag === id ? target : tag))];
        else situation[kind] = target;
        save.run(JSON.stringify(situation), environmentId, situationId);
      }
    }
    db().prepare('DELETE FROM situation_categories WHERE environment_id = ? AND kind = ? AND id = ?').run(environmentId, kind, id);
  })();
  return list(environmentId);
}
