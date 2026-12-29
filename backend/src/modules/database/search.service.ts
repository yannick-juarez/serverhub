import mysql from 'mysql2/promise';
import { type Pool as PgPool } from 'pg';
import { ConnectionError, requireDbConnection } from '../connections/connections.service';
import { withDatabase } from '../connections/database-client';

/**
 * Source-wide search: catalog matches (schemas, tables, columns) and rows holding a value.
 *
 * Built for production databases: everything runs read-only, each table gets a short
 * statement timeout, the whole search has a time budget, and substring scans (which cannot
 * use indexes) are only attempted in "full" mode on tables small enough to scan.
 */

export type SearchMode = 'quick' | 'full';

export type SearchResponse = {
  query: string;
  database: string;
  schemas: string[];
  tables: Array<{ schema?: string; name: string; type: 'table' | 'view' }>;
  columns: Array<{ schema?: string; table: string; column: string; dataType: string }>;
  rows: RowHit[];
  stats: { tablesSearched: number; tablesTotal: number; tablesSkipped: number; partial: boolean; durationMs: number };
};

export type RowHit = {
  schema?: string;
  table: string;
  /** Columns whose value matched the query. */
  matched: string[];
  /** Primary-key values identifying the row; empty when the table has no primary key. */
  key: Record<string, unknown>;
  /** Key, matched and a few label-like columns, for display. */
  preview: Record<string, unknown>;
};

type Candidate = {
  schema?: string;
  table: string;
  estimate: number;
  primaryKey: string[];
  columns: Array<{ name: string; category: 'string' | 'integer' | 'decimal' | 'uuid' | 'date' }>;
};

const LIMITS = {
  // Quick (suggestions while typing) scans only small tables, so it stays cheap but finds the same kind of rows.
  quick: { budgetMs: 2500, statementMs: 700, perTable: 2, total: 10, metadata: 6, scanRowLimit: 50_000 },
  full: { budgetMs: 20000, statementMs: 3000, perTable: 10, total: 200, metadata: 50, scanRowLimit: 500_000 },
} as const;
/** Substring scans need at least this many characters; shorter texts only match exactly. */
const MIN_SCAN_LENGTH = 3;
const MAX_PREVIEW_TEXT = 300;
const LABEL_COLUMNS = /^(name|title|label|email|username|slug|display_name|full_name|first_name|last_name|code|reference)$/i;

const INTEGER = /^-?\d{1,18}$/;
const DECIMAL = /^-?\d+\.\d*$|^-?\d*\.\d+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function trimValue(value: unknown): unknown {
  if (typeof value === 'string' && value.length > MAX_PREVIEW_TEXT) return `${value.slice(0, MAX_PREVIEW_TEXT)}…`;
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
    const text = JSON.stringify(value);
    return text.length > MAX_PREVIEW_TEXT ? `${text.slice(0, MAX_PREVIEW_TEXT)}…` : value;
  }
  return value;
}

/** Which columns of a returned row actually hold the query, so the UI can say why it matched. */
function matchedColumns(row: Record<string, unknown>, candidate: Candidate, q: string): string[] {
  const needle = q.toLowerCase();
  return candidate.columns
    .filter(({ name, category }) => {
      const value = row[name];
      if (value === null || value === undefined) return false;
      const text = (typeof value === 'object' ? JSON.stringify(value) : String(value)).toLowerCase();
      if (category === 'string') return text.includes(needle);
      if (category === 'decimal') return text.startsWith(needle);
      if (category === 'date') return DATE.test(q) && text.startsWith(needle);
      return text === needle;
    })
    .map(({ name }) => name);
}

function toHit(row: Record<string, unknown>, candidate: Candidate, q: string): RowHit {
  const matched = matchedColumns(row, candidate, q);
  const key = Object.fromEntries(candidate.primaryKey.map((column) => [column, row[column]]));
  const labels = Object.keys(row).filter((column) => LABEL_COLUMNS.test(column)).slice(0, 3);
  const previewColumns = [...new Set([...candidate.primaryKey, ...matched, ...labels])];
  return {
    ...(candidate.schema ? { schema: candidate.schema } : {}),
    table: candidate.table, matched, key,
    preview: Object.fromEntries(previewColumns.map((column) => [column, trimValue(row[column])])),
  };
}

/** Per-table conditions for a value, per engine. Returns null when no column can hold it. */
function conditions(candidate: Candidate, q: string, mode: SearchMode, engine: 'mysql' | 'postgresql') {
  const quote = (ident: string) => engine === 'mysql' ? `\`${ident.replace(/`/g, '``')}\`` : `"${ident.replace(/"/g, '""')}"`;
  // Above the size limit, a table is only searched with index-friendly equality.
  const scan = q.length >= MIN_SCAN_LENGTH && candidate.estimate <= LIMITS[mode].scanRowLimit;
  const params: unknown[] = [];
  const param = (value: unknown) => {
    params.push(value);
    return engine === 'mysql' ? '?' : `$${params.length}`;
  };
  const parts: string[] = [];
  const isInteger = INTEGER.test(q);
  const isDecimal = DECIMAL.test(q);
  for (const column of candidate.columns) {
    const ref = quote(column.name);
    switch (column.category) {
      case 'string':
        parts.push(scan ? `${ref} ${engine === 'mysql' ? 'LIKE' : 'ILIKE'} ${param(likePattern(q))}` : `${ref} = ${param(q)}`);
        break;
      case 'integer':
        if (isInteger) parts.push(`${ref} = ${param(q)}`);
        break;
      case 'decimal':
        // A partial number such as 45.356 should find 45.3561234: prefix match on its text, when scanning is allowed.
        if (isInteger || isDecimal) {
          parts.push(scan
            ? `CAST(${ref} AS ${engine === 'mysql' ? 'CHAR' : 'TEXT'}) LIKE ${param(`${q.replace(/[\\%_]/g, '')}%`)}`
            : `${ref} = ${param(q)}`);
        }
        break;
      case 'uuid':
        if (UUID.test(q)) parts.push(`${ref} = ${param(q)}`);
        break;
      case 'date':
        if (DATE.test(q)) parts.push(engine === 'mysql' ? `DATE(${ref}) = ${param(q)}` : `${ref}::date = ${param(q)}`);
        break;
    }
  }
  if (!parts.length) return null;
  return { where: parts.join(' OR '), params, scan };
}

function pgCategory(typname: string, typcategory: string): Candidate['columns'][number]['category'] | null {
  if (typcategory === 'S') return 'string';
  if (['int2', 'int4', 'int8'].includes(typname)) return 'integer';
  if (['numeric', 'float4', 'float8', 'money'].includes(typname)) return 'decimal';
  if (typname === 'uuid') return 'uuid';
  if (['date', 'timestamp', 'timestamptz'].includes(typname)) return 'date';
  return null;
}

function mysqlCategory(dataType: string): Candidate['columns'][number]['category'] | null {
  const type = dataType.toLowerCase();
  if (['char', 'varchar', 'text', 'tinytext', 'mediumtext', 'longtext', 'enum', 'set'].includes(type)) return 'string';
  if (['tinyint', 'smallint', 'mediumint', 'int', 'integer', 'bigint', 'year'].includes(type)) return 'integer';
  if (['decimal', 'numeric', 'float', 'double', 'real'].includes(type)) return 'decimal';
  if (['date', 'datetime', 'timestamp'].includes(type)) return 'date';
  return null;
}

async function searchPostgres(pool: PgPool, q: string, mode: SearchMode, started: number): Promise<Omit<SearchResponse, 'query' | 'database'>> {
  const limits = LIMITS[mode];
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const like = likePattern(q);
    const visible = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_(toast|temp_|toast_temp_)' AND has_schema_privilege(n.oid, 'USAGE')`;

    const schemas = await client.query<{ nspname: string }>(
      `SELECT n.nspname FROM pg_namespace n WHERE ${visible} AND n.nspname ILIKE $1 ORDER BY n.nspname LIMIT ${limits.metadata}`, [like]);
    const tables = await client.query<{ schema: string; name: string; relkind: string }>(`
      SELECT n.nspname AS schema, c.relname AS name, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND ${visible} AND c.relname ILIKE $1
      ORDER BY (c.relname ILIKE $2) DESC, length(c.relname), c.relname LIMIT ${limits.metadata}`, [like, q.replace(/[\\%_]/g, '\\$&')]);
    const columns = await client.query<{ schema: string; table: string; column: string; data_type: string }>(`
      SELECT n.nspname AS schema, c.relname AS table, a.attname AS column, format_type(a.atttypid, a.atttypmod) AS data_type
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
        AND ${visible} AND a.attname ILIKE $1
      ORDER BY (a.attname ILIKE $2) DESC, c.relname, a.attnum LIMIT ${limits.metadata}`, [like, q.replace(/[\\%_]/g, '\\$&')]);

    // Every searchable column of every readable base table, with its primary key and size estimate, in one catalog query.
    const catalog = await client.query<{ schema: string; table: string; estimate: string; pk: string[] | null; cols: Array<{ name: string; typname: string; typcategory: string }> }>(`
      SELECT n.nspname AS schema, c.relname AS table, GREATEST(c.reltuples, 0)::bigint AS estimate,
        (SELECT array_agg(a2.attname::text ORDER BY k.ord) FROM pg_constraint con
           JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
           JOIN pg_attribute a2 ON a2.attrelid = con.conrelid AND a2.attnum = k.attnum
          WHERE con.conrelid = c.oid AND con.contype = 'p') AS pk,
        json_agg(json_build_object('name', a.attname, 'typname', t.typname, 'typcategory', t.typcategory) ORDER BY a.attnum) AS cols
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      JOIN pg_type t ON t.oid = a.atttypid
      WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND ${visible} AND has_table_privilege(c.oid, 'SELECT')
      GROUP BY n.nspname, c.relname, c.oid, c.reltuples
      ORDER BY c.reltuples, c.relname
    `);
    const candidates: Candidate[] = catalog.rows.map((row) => ({
      schema: row.schema, table: row.table, estimate: Number(row.estimate), primaryKey: row.pk ?? [],
      columns: row.cols.flatMap((column) => {
        const category = pgCategory(column.typname, column.typcategory);
        return category ? [{ name: column.name, category }] : [];
      }),
    }));

    await client.query(`SET LOCAL statement_timeout = ${Number(limits.statementMs)}`);
    const rows: RowHit[] = [];
    let searched = 0;
    let skipped = 0;
    let partial = false;
    for (const candidate of candidates) {
      if (Date.now() - started > limits.budgetMs || rows.length >= limits.total) { partial = true; break; }
      const condition = conditions(candidate, q, mode, 'postgresql');
      if (!condition) continue;
      const ref = `"${candidate.schema!.replace(/"/g, '""')}"."${candidate.table.replace(/"/g, '""')}"`;
      await client.query('SAVEPOINT search_table');
      try {
        const result = await client.query(`SELECT * FROM ${ref} WHERE ${condition.where} LIMIT ${limits.perTable}`, condition.params);
        for (const row of result.rows) rows.push(toHit(row, candidate, q));
        await client.query('RELEASE SAVEPOINT search_table');
        searched += 1;
      } catch {
        // Timeout, permission or type error on one table: skip it, keep the transaction usable.
        await client.query('ROLLBACK TO SAVEPOINT search_table');
        skipped += 1;
      }
    }
    await client.query('COMMIT');
    return {
      schemas: schemas.rows.map((row) => row.nspname),
      tables: tables.rows.map((row) => ({ schema: row.schema, name: row.name, type: row.relkind === 'v' || row.relkind === 'm' ? 'view' : 'table' })),
      columns: columns.rows.map((row) => ({ schema: row.schema, table: row.table, column: row.column, dataType: row.data_type })),
      rows: rows.slice(0, limits.total),
      stats: { tablesSearched: searched, tablesTotal: candidates.length, tablesSkipped: skipped, partial: partial || skipped > 0, durationMs: Date.now() - started },
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function searchMysql(conn: mysql.Connection, q: string, mode: SearchMode, started: number): Promise<Omit<SearchResponse, 'query' | 'database'>> {
  const limits = LIMITS[mode];
  const like = likePattern(q);
  const [tables] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE ? ORDER BY LENGTH(TABLE_NAME), TABLE_NAME LIMIT ${limits.metadata}`, [like]);
  const [columns] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col, COLUMN_TYPE AS type FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME LIKE ? ORDER BY TABLE_NAME, ORDINAL_POSITION LIMIT ${limits.metadata}`, [like]);
  const [catalog] = await conn.query<mysql.RowDataPacket[]>(`
    SELECT c.TABLE_NAME AS tbl, c.COLUMN_NAME AS col, c.DATA_TYPE AS type, c.COLUMN_KEY AS ckey, IFNULL(t.TABLE_ROWS, 0) AS estimate
    FROM information_schema.columns c JOIN information_schema.tables t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
    WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'
    ORDER BY t.TABLE_ROWS, c.TABLE_NAME, c.ORDINAL_POSITION`);
  const byTable = new Map<string, Candidate>();
  for (const row of catalog) {
    const name = String(row.tbl);
    const candidate = byTable.get(name) ?? { table: name, estimate: Number(row.estimate), primaryKey: [], columns: [] };
    if (row.ckey === 'PRI') candidate.primaryKey.push(String(row.col));
    const category = mysqlCategory(String(row.type));
    if (category && category !== 'uuid') candidate.columns.push({ name: String(row.col), category });
    byTable.set(name, candidate);
  }
  const candidates = [...byTable.values()];
  await conn.query(`SET SESSION MAX_EXECUTION_TIME = ${Number(limits.statementMs)}`).catch(() => undefined); // MySQL only, not MariaDB

  const rows: RowHit[] = [];
  let searched = 0;
  let skipped = 0;
  let partial = false;
  for (const candidate of candidates) {
    if (Date.now() - started > limits.budgetMs || rows.length >= limits.total) { partial = true; break; }
    const condition = conditions(candidate, q, mode, 'mysql');
    if (!condition) continue;
    try {
      const [result] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT * FROM \`${candidate.table.replace(/`/g, '``')}\` WHERE ${condition.where} LIMIT ${limits.perTable}`, condition.params);
      for (const row of result) rows.push(toHit(row as Record<string, unknown>, candidate, q));
      searched += 1;
    } catch {
      skipped += 1;
    }
  }
  return {
    schemas: [],
    tables: tables.map((row) => ({ name: String(row.name), type: String(row.type) === 'VIEW' ? 'view' : 'table' })),
    columns: columns.map((row) => ({ table: String(row.tbl), column: String(row.col), dataType: String(row.type) })),
    rows: rows.slice(0, limits.total),
    stats: { tablesSearched: searched, tablesTotal: candidates.length, tablesSkipped: skipped, partial: partial || skipped > 0, durationMs: Date.now() - started },
  };
}

export async function searchSource(params: {
  dbId: string; environmentId: string; q: string; mode: SearchMode; database?: string;
}): Promise<SearchResponse> {
  const q = params.q.trim();
  if (!q || q.length > 200 || q.includes('\0')) throw new ConnectionError('Search text must be 1 to 200 characters.');
  const conn = await requireDbConnection(params.dbId, params.environmentId);
  const database = conn.default_database.trim() || params.database || (conn.engine === 'postgresql' ? 'postgres' : '');
  const started = Date.now();
  const result = await withDatabase(conn, async ({ engine, mysqlConn, pgPool }) => (
    engine === 'postgresql' ? searchPostgres(pgPool!, q, params.mode, started) : searchMysql(mysqlConn!, q, params.mode, started)
  ), database || undefined);
  return { query: q, database, ...result };
}
