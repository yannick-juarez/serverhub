import mysql from 'mysql2/promise';
import { type Pool as PgPool, type QueryResult } from 'pg';
import { ConnectionError, requireDbConnection } from '../connections/connections.service';
import { withDatabase } from '../connections/database-client';
import { readStorage, updateStorage } from '../storage/storage.service';

type Engine = 'mysql' | 'postgresql';

export type ExplorerTable = {
  name: string;
  /** PostgreSQL schema (namespace). Absent for MySQL, where the database is the namespace. */
  schema?: string;
  type: 'table' | 'view' | 'materialized view' | 'foreign table' | 'partitioned table';
};

type DatabaseTree = {
  name: string;
  tables: ExplorerTable[];
  /** Set when this database could not be inspected (e.g. no CONNECT or USAGE privilege). */
  error?: string;
};

export type ColumnInfo = {
  column_name: string;
  data_type: string;
  is_nullable: string;
  column_default: string | null;
  character_maximum_length: number | null;
  numeric_precision?: number | null;
  numeric_scale?: number | null;
  column_key?: string | null;
  extra?: string | null;
  enum_values?: string[] | null;
  /** Row this column points to: a declared foreign key, or inferred from a `<table>_id` name. */
  references?: ColumnReference | null;
};

export type ColumnReference = {
  /** PostgreSQL schema of the referenced table; absent for MySQL. */
  schema?: string;
  table: string;
  column: string;
  /** True when guessed from the column name rather than declared as a foreign key. */
  inferred?: boolean;
};

/** Display family of a result column, so the browser can format values reliably. */
export type ColumnKind =
  | 'integer' | 'number' | 'boolean' | 'date' | 'datetime' | 'time' | 'interval'
  | 'json' | 'uuid' | 'binary' | 'array' | 'text';

const PG_KIND: Record<number, ColumnKind> = {
  16: 'boolean', 20: 'integer', 21: 'integer', 23: 'integer', 26: 'integer',
  700: 'number', 701: 'number', 1700: 'number', 790: 'number',
  1082: 'date', 1114: 'datetime', 1184: 'datetime', 1083: 'time', 1266: 'time', 1186: 'interval',
  114: 'json', 3802: 'json', 2950: 'uuid', 17: 'binary',
};
const PG_ARRAY_OIDS = new Set([1000, 1001, 1005, 1007, 1009, 1014, 1015, 1016, 1021, 1022, 1028, 1115, 1182, 1185, 1231, 199, 3807, 2951]);

function pgColumnTypes(fields: QueryResult['fields']): Record<string, ColumnKind> {
  return Object.fromEntries(fields.map((field) => [
    field.name, PG_KIND[field.dataTypeID] ?? (PG_ARRAY_OIDS.has(field.dataTypeID) ? 'array' : 'text'),
  ]));
}

function mysqlColumnTypes(fields: mysql.FieldPacket[]): Record<string, ColumnKind> {
  const kind = (field: mysql.FieldPacket): ColumnKind => {
    const type = field.type ?? -1;
    if (type === 1 && field.columnLength === 1) return 'boolean'; // TINYINT(1)
    if ([1, 2, 3, 8, 9, 13].includes(type)) return 'integer';
    if ([0, 4, 5, 246].includes(type)) return 'number';
    if (type === 10 || type === 14) return 'date';
    if (type === 7 || type === 12) return 'datetime';
    if (type === 11) return 'time';
    if (type === 245) return 'json';
    if ([249, 250, 251, 252, 253, 254].includes(type) && field.characterSet === 63) return 'binary';
    return 'text';
  };
  return Object.fromEntries(fields.map((field) => [field.name, kind(field)]));
}

type TableTarget = { dbId: string; environmentId: string; database: string; table: string; schema?: string };

const MAX_RESULT_ROWS = 10000;
const EXPLORER_CONCURRENCY = 4;
/** Schemas that hold PostgreSQL internals rather than user data. */
const PG_SYSTEM_SCHEMA_FILTER = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_(toast|temp_|toast_temp_)'`;

function quoteIdent(engine: Engine, ident: string): string {
  if (engine === 'mysql') {
    return `\`${ident.replace(/`/g, '``')}\``;
  }
  return `"${ident.replace(/"/g, '""')}"`;
}

function tableRef(engine: Engine, target: Pick<TableTarget, 'table' | 'schema'>): string {
  if (engine === 'mysql') return quoteIdent(engine, target.table);
  return `${quoteIdent(engine, target.schema || 'public')}.${quoteIdent(engine, target.table)}`;
}

function identifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 255 || value.includes('\0')) {
    throw new ConnectionError(`Invalid ${field}.`);
  }
  return value;
}

function normalizeSql(sql: string): string {
  return sql.replace(/;\s*$/g, '').trim();
}

async function withDbConnection<T>(
  dbId: string,
  environmentId: string,
  handler: (ctx: {
    engine: Engine;
    mysqlConn?: mysql.Connection;
    pgPool?: PgPool;
    defaultDatabase: string;
  }) => Promise<T>,
  databaseOverride?: string,
): Promise<T> {
  const conn = await requireDbConnection(dbId, environmentId);
  const targetDb = databaseOverride || conn.default_database || (conn.engine === 'postgresql' ? 'postgres' : '');
  return withDatabase(conn, (session) => handler({ ...session, defaultDatabase: targetDb }), targetDb);
}

/** Runs fn inside a READ ONLY transaction so browsing can never modify the source. */
async function pgReadOnly<T>(pool: PgPool, fn: (query: PgPool['query']) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const result = await fn(client.query.bind(client) as PgPool['query']);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }));
  return results;
}

const PG_RELKIND: Record<string, ExplorerTable['type']> = {
  r: 'table', p: 'partitioned table', v: 'view', m: 'materialized view', f: 'foreign table',
};

async function listPgRelations(pool: PgPool): Promise<ExplorerTable[]> {
  // Partitions are hidden behind their parent; only relations the account can see are listed.
  const result = await pool.query<{ schema: string; name: string; relkind: string }>(`
    SELECT n.nspname AS schema, c.relname AS name, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT c.relispartition
      AND ${PG_SYSTEM_SCHEMA_FILTER}
      AND has_schema_privilege(n.oid, 'USAGE')
    ORDER BY n.nspname = 'public' DESC, n.nspname, c.relname
  `);
  return result.rows.map((row) => ({ name: row.name, schema: row.schema, type: PG_RELKIND[row.relkind] ?? 'table' }));
}

export async function getSourceExplorer(dbId: string, environmentId: string): Promise<{ databases: DatabaseTree[]; scoped: boolean }> {
  const conn = await requireDbConnection(dbId, environmentId);
  const scopedTo = conn.default_database.trim();

  // A connection that names a database is scoped to it: only that database is opened and listed.
  if (scopedTo) {
    const tables = await withDbConnection(dbId, environmentId, async ({ engine, mysqlConn, pgPool }) => {
      if (engine === 'postgresql') return listPgRelations(pgPool!);
      const [rows] = await mysqlConn!.query<mysql.RowDataPacket[]>(
        'SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
      );
      return rows.map((row): ExplorerTable => ({ name: String(row.name), type: String(row.type) === 'VIEW' ? 'view' : 'table' }));
    }, scopedTo);
    return { databases: [{ name: scopedTo, tables }], scoped: true };
  }

  if (conn.engine === 'mysql') {
    // One session: list databases, then every visible table in a single information_schema query.
    return withDbConnection(dbId, environmentId, async ({ mysqlConn }) => {
      const [dbRows] = await mysqlConn!.query<mysql.RowDataPacket[]>('SHOW DATABASES');
      const [tableRows] = await mysqlConn!.query<mysql.RowDataPacket[]>(
        'SELECT TABLE_SCHEMA AS db, TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.tables ORDER BY TABLE_SCHEMA, TABLE_NAME',
      );
      const byDb = new Map<string, ExplorerTable[]>();
      for (const row of tableRows) {
        const list = byDb.get(String(row.db)) ?? [];
        list.push({ name: String(row.name), type: String(row.type) === 'VIEW' ? 'view' : 'table' });
        byDb.set(String(row.db), list);
      }
      return { databases: dbRows.map((row) => String(row.Database)).map((name) => ({ name, tables: byDb.get(name) ?? [] })), scoped: false };
    });
  }

  const databaseNames = await withDbConnection(dbId, environmentId, async ({ pgPool }) => {
    const result = await pgPool!.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE datistemplate = false AND datallowconn AND has_database_privilege(datname, 'CONNECT') ORDER BY datname",
    );
    return result.rows.map((r) => r.datname);
  });

  // PostgreSQL needs one session per database; inspect a few at a time and isolate failures.
  const databases = await mapLimited(databaseNames, EXPLORER_CONCURRENCY, async (name): Promise<DatabaseTree> => {
    try {
      const tables = await withDbConnection(dbId, environmentId, ({ pgPool }) => listPgRelations(pgPool!), name);
      return { name, tables };
    } catch (error) {
      return { name, tables: [], error: error instanceof Error ? error.message : 'Unable to inspect this database.' };
    }
  });
  return { databases, scoped: false };
}

async function pgPrimaryKey(query: PgPool['query'], schema: string, table: string): Promise<string[]> {
  const result = await query<{ column_name: string }>(`
    SELECT a.attname AS column_name
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
    WHERE con.contype = 'p' AND n.nspname = $1 AND c.relname = $2
    ORDER BY k.ord
  `, [schema, table]);
  return result.rows.map((row) => row.column_name);
}

export type TablePreview = {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  /** Approximate total from planner statistics (PostgreSQL) or table status (MySQL); null when unknown. */
  totalEstimate: number | null;
  columnTypes: Record<string, ColumnKind>;
};

export async function fetchTablePreview(params: TableTarget & { limit: number; offset?: number }): Promise<TablePreview> {
  const table = identifier(params.table, 'table');
  const schema = params.schema === undefined || params.schema === '' ? undefined : identifier(params.schema, 'schema');
  const limit = Math.max(1, Math.min(Number.isFinite(params.limit) ? params.limit : 200, 5000));
  const offset = Math.max(0, Math.min(Number.isFinite(params.offset) ? params.offset! : 0, 1_000_000_000));

  return withDbConnection(
    params.dbId,
    params.environmentId,
    async ({ engine, mysqlConn, pgPool }) => {
      const ref = tableRef(engine, { table, schema });

      if (engine === 'mysql') {
        const [rows, fields] = await mysqlConn!.query<mysql.RowDataPacket[]>(`SELECT * FROM ${ref} LIMIT ? OFFSET ?`, [limit + 1, offset]);
        const [status] = await mysqlConn!.query<mysql.RowDataPacket[]>(
          'SELECT TABLE_ROWS AS total FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table],
        );
        const columns = (fields as mysql.FieldPacket[]).map((f) => f.name);
        const page = (rows as Record<string, unknown>[]).slice(0, limit);
        const total = status[0]?.total;
        return {
          columns, columnTypes: mysqlColumnTypes(fields as mysql.FieldPacket[]),
          rows: page, rowCount: page.length, offset, limit, hasMore: rows.length > limit,
          totalEstimate: total === null || total === undefined ? null : Number(total),
        };
      }

      const ns = schema || 'public';
      return pgReadOnly(pgPool!, async (query) => {
        // Order by primary key when there is one so pages are stable and index-backed.
        const primaryKey = await pgPrimaryKey(query, ns, table);
        const orderBy = primaryKey.length ? ` ORDER BY ${primaryKey.map((column) => quoteIdent(engine, column)).join(', ')}` : '';
        const result: QueryResult = await query(`SELECT * FROM ${ref}${orderBy} LIMIT $1 OFFSET $2`, [limit + 1, offset]);
        const estimate = await query<{ estimate: string | null }>(`
          SELECT CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples::bigint END AS estimate
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relname = $2
        `, [ns, table]);
        const page = result.rows.slice(0, limit);
        const raw = estimate.rows[0]?.estimate;
        return {
          columns: result.fields.map((f) => f.name), columnTypes: pgColumnTypes(result.fields),
          rows: page, rowCount: page.length, offset, limit,
          hasMore: result.rows.length > limit,
          totalEstimate: raw === null || raw === undefined ? null : Math.max(Number(raw), offset + page.length),
        };
      });
    },
    params.database,
  );
}

/** Table names a `<name>_id` column may point to: artist_id → artist, artists; category_id → categories. */
function referencedTableCandidates(column: string): string[] {
  const match = /^(.+?)_?id$/i.exec(column);
  if (!match || !/_id$|[a-z]Id$/.test(column)) return [];
  const base = match[1].replace(/_$/, '').toLowerCase();
  if (!base) return [];
  const candidates = [base, `${base}s`, `${base}es`];
  if (base.endsWith('y')) candidates.push(`${base.slice(0, -1)}ies`);
  return candidates;
}

/**
 * Fills `references` for `<name>_id` columns without a declared foreign key, when a table of that name
 * exists with an `id` column. `tables` lists [schema, table] pairs that have an `id` column.
 */
function inferReferences(columns: ColumnInfo[], ownTable: string, ownSchema: string | undefined, tables: Array<{ schema?: string; table: string }>): void {
  const byName = new Map<string, Array<{ schema?: string; table: string }>>();
  for (const entry of tables) {
    const key = entry.table.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), entry]);
  }
  // A lone primary key is the row's own id (artist_id in artists), not a link; a composite one is (join tables).
  const primaryKeys = columns.filter((column) => `${column.column_key ?? ''}`.toUpperCase().startsWith('PRI'));
  for (const column of columns) {
    if (column.references || (primaryKeys.length === 1 && primaryKeys[0] === column)) continue;
    for (const candidate of referencedTableCandidates(column.column_name)) {
      const matches = byName.get(candidate);
      if (!matches) continue;
      const target = matches.find((entry) => entry.schema === ownSchema) ?? matches.find((entry) => entry.schema === 'public') ?? matches[0];
      if (target.table === ownTable && target.schema === ownSchema) break;
      column.references = { ...(target.schema ? { schema: target.schema } : {}), table: target.table, column: 'id', inferred: true };
      break;
    }
  }
}

export async function fetchTableStructure(params: TableTarget): Promise<{ columns: ColumnInfo[] }> {
  const table = identifier(params.table, 'table');
  const schema = params.schema ? identifier(params.schema, 'schema') : 'public';
  return withDbConnection(
    params.dbId,
    params.environmentId,
    async ({ engine, mysqlConn, pgPool }) => {
      if (engine === 'mysql') {
        const [rows] = await mysqlConn!.query<mysql.RowDataPacket[]>(
          `
            SELECT
              COLUMN_NAME AS column_name,
              DATA_TYPE AS data_type,
              IS_NULLABLE AS is_nullable,
              COLUMN_DEFAULT AS column_default,
              CHARACTER_MAXIMUM_LENGTH AS character_maximum_length,
              NUMERIC_PRECISION AS numeric_precision,
              NUMERIC_SCALE AS numeric_scale,
              COLUMN_KEY AS column_key,
              EXTRA AS extra,
              COLUMN_TYPE AS column_type
            FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = ?
            ORDER BY ordinal_position
          `,
          [table],
        );

        const columns: ColumnInfo[] = rows.map((r) => {
          const columnType = String(r.column_type ?? '');
          const enumValues = columnType.startsWith('enum(')
            ? columnType
                .slice(5, -1)
                .split(',')
                .map((v) => v.trim().replace(/^'/, '').replace(/'$/, ''))
            : null;

          return {
            column_name: String(r.column_name),
            data_type: String(r.data_type),
            is_nullable: String(r.is_nullable),
            column_default: r.column_default === null ? null : String(r.column_default),
            character_maximum_length:
              r.character_maximum_length === null ? null : Number(r.character_maximum_length),
            numeric_precision: r.numeric_precision === null ? null : Number(r.numeric_precision),
            numeric_scale: r.numeric_scale === null ? null : Number(r.numeric_scale),
            column_key: r.column_key ? String(r.column_key) : null,
            extra: r.extra ? String(r.extra) : null,
            enum_values: enumValues,
          };
        });

        // Single-column foreign keys within this database.
        const [fkRows] = await mysqlConn!.query<mysql.RowDataPacket[]>(`
          SELECT k.COLUMN_NAME AS column_name, k.REFERENCED_TABLE_NAME AS ref_table, k.REFERENCED_COLUMN_NAME AS ref_column
          FROM information_schema.KEY_COLUMN_USAGE k
          WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL
            AND k.REFERENCED_TABLE_SCHEMA = DATABASE()
            AND (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE k2
                 WHERE k2.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND k2.TABLE_NAME = k.TABLE_NAME AND k2.CONSTRAINT_NAME = k.CONSTRAINT_NAME) = 1
        `, [table]);
        for (const row of fkRows) {
          const column = columns.find((entry) => entry.column_name === String(row.column_name));
          if (column) column.references = { table: String(row.ref_table), column: String(row.ref_column) };
        }
        const [idTables] = await mysqlConn!.query<mysql.RowDataPacket[]>(
          "SELECT TABLE_NAME AS name FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'id'",
        );
        inferReferences(columns, table, undefined, idTables.map((row) => ({ table: String(row.name) })));

        return { columns };
      }

      return pgReadOnly(pgPool!, async (query) => {
        // pg_catalog rather than information_schema: it also covers materialized views and
        // reports real type names (enums, domains, arrays) instead of "USER-DEFINED"/"ARRAY".
        const columnsResult = await query<{
          column_name: string;
          data_type: string;
          is_nullable: string;
          column_default: string | null;
          character_maximum_length: number | null;
          numeric_precision: number | null;
          numeric_scale: number | null;
          identity: string;
          generated: string;
          enum_values: string[] | null;
        }>(
          `
            SELECT
              a.attname AS column_name,
              format_type(a.atttypid, a.atttypmod) AS data_type,
              CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
              pg_get_expr(d.adbin, d.adrelid) AS column_default,
              CASE WHEN a.atttypid IN (1042, 1043) AND a.atttypmod > 4 THEN a.atttypmod - 4 END AS character_maximum_length,
              information_schema._pg_numeric_precision(a.atttypid, a.atttypmod)::int AS numeric_precision,
              information_schema._pg_numeric_scale(a.atttypid, a.atttypmod)::int AS numeric_scale,
              a.attidentity AS identity,
              a.attgenerated AS generated,
              (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid) AS enum_values
            FROM pg_attribute a
            JOIN pg_class c ON c.oid = a.attrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
            WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
            ORDER BY a.attnum
          `,
          [schema, table],
        );
        if (!columnsResult.rows.length) throw new ConnectionError(`Table ${schema}.${table} was not found or is not visible to this account.`, 404);

        const pkSet = new Set(await pgPrimaryKey(query, schema, table));
        const columns: ColumnInfo[] = columnsResult.rows.map((r) => ({
          column_name: r.column_name,
          data_type: r.data_type,
          is_nullable: r.is_nullable,
          column_default: r.column_default,
          character_maximum_length: r.character_maximum_length,
          numeric_precision: r.numeric_precision,
          numeric_scale: r.numeric_scale,
          column_key: pkSet.has(r.column_name) ? 'PRI' : null,
          extra: r.identity ? `identity ${r.identity === 'a' ? 'always' : 'by default'}` : r.generated ? 'generated' : null,
          enum_values: r.enum_values,
        }));

        // Single-column foreign keys; then guesses for undeclared `<table>_id` columns.
        const fkResult = await query<{ column_name: string; ref_schema: string; ref_table: string; ref_column: string }>(`
          SELECT a.attname AS column_name, fn.nspname AS ref_schema, fc.relname AS ref_table, fa.attname AS ref_column
          FROM pg_constraint con
          JOIN pg_class c ON c.oid = con.conrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_class fc ON fc.oid = con.confrelid
          JOIN pg_namespace fn ON fn.oid = fc.relnamespace
          JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
          JOIN pg_attribute fa ON fa.attrelid = con.confrelid AND fa.attnum = con.confkey[1]
          WHERE con.contype = 'f' AND array_length(con.conkey, 1) = 1 AND n.nspname = $1 AND c.relname = $2
        `, [schema, table]);
        for (const row of fkResult.rows) {
          const column = columns.find((entry) => entry.column_name === row.column_name);
          if (column) column.references = { schema: row.ref_schema, table: row.ref_table, column: row.ref_column };
        }
        if (columns.some((column) => !column.references && referencedTableCandidates(column.column_name).length)) {
          const idTables = await query<{ schema: string; table: string }>(`
            SELECT n.nspname AS schema, c.relname AS table
            FROM pg_attribute a
            JOIN pg_class c ON c.oid = a.attrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE a.attname = 'id' AND NOT a.attisdropped AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
              AND ${PG_SYSTEM_SCHEMA_FILTER} AND has_schema_privilege(n.oid, 'USAGE')
          `);
          inferReferences(columns, table, schema, idTables.rows);
        }

        return { columns };
      });
    },
    params.database,
  );
}

export async function runSourceSql(params: {
  dbId: string;
  environmentId: string;
  database?: string;
  sql: string;
}): Promise<{
  command: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  durationMs: number;
  truncated?: boolean;
  columnTypes?: Record<string, ColumnKind>;
}> {
  const statement = normalizeSql(params.sql);
  if (!statement) throw new ConnectionError('SQL is empty');

  const start = Date.now();
  const cap = (rows: Record<string, unknown>[]) =>
    rows.length > MAX_RESULT_ROWS ? { rows: rows.slice(0, MAX_RESULT_ROWS), truncated: true } : { rows };

  return withDbConnection(
    params.dbId,
    params.environmentId,
    async ({ engine, mysqlConn, pgPool }) => {
      if (engine === 'mysql') {
        const [rows, fields] = await mysqlConn!.query(statement);
        const durationMs = Date.now() - start;

        if (Array.isArray(rows)) {
          const columns = (fields as mysql.FieldPacket[]).map((f) => f.name);
          return {
            command: statement.split(/\s+/)[0].toUpperCase(),
            columns,
            columnTypes: mysqlColumnTypes(fields as mysql.FieldPacket[]),
            ...cap(rows as Record<string, unknown>[]),
            rowCount: rows.length,
            durationMs,
          };
        }

        const packet = rows as mysql.ResultSetHeader;
        return {
          command: statement.split(/\s+/)[0].toUpperCase(),
          columns: [],
          rows: [],
          rowCount: packet.affectedRows ?? 0,
          durationMs,
        };
      }

      const raw = await pgPool!.query(statement) as QueryResult | QueryResult[];
      // A multi-statement script returns one result per statement: show the last one.
      const result = Array.isArray(raw) ? raw[raw.length - 1] : raw;
      const durationMs = Date.now() - start;
      return {
        command: result?.command ?? 'QUERY',
        columns: result?.fields?.map((f) => f.name) ?? [],
        columnTypes: result?.fields ? pgColumnTypes(result.fields) : {},
        ...cap(result?.rows ?? []),
        rowCount: result?.rowCount ?? result?.rows?.length ?? 0,
        durationMs,
      };
    },
    params.database,
  );
}

export async function insertTableRow(params: TableTarget & { data: Record<string, unknown> }): Promise<void> {
  const table = identifier(params.table, 'table');
  const schema = params.schema ? identifier(params.schema, 'schema') : undefined;
  if (!params.data || typeof params.data !== 'object' || Array.isArray(params.data)) throw new ConnectionError('Invalid row data.');
  const entries = Object.entries(params.data);
  if (entries.length === 0) throw new ConnectionError('No values to insert');

  await withDbConnection(
    params.dbId,
    params.environmentId,
    async ({ engine, mysqlConn, pgPool }) => {
      const columns = entries.map(([k]) => quoteIdent(engine, k));
      const values = entries.map(([, v]) => v);
      const ref = tableRef(engine, { table, schema });

      if (engine === 'mysql') {
        const placeholders = entries.map(() => '?').join(', ');
        await mysqlConn!.query(`INSERT INTO ${ref} (${columns.join(', ')}) VALUES (${placeholders})`, values);
        return;
      }

      const placeholders = entries.map((_, idx) => `$${idx + 1}`).join(', ');
      await pgPool!.query(`INSERT INTO ${ref} (${columns.join(', ')}) VALUES (${placeholders})`, values);
    },
    params.database,
  );
}

export type LabelLookup = { schema?: string; table: string; column: string; values: unknown[] };
export type LabelResult = {
  /** Columns of the referenced table that make the label; empty when none fits. */
  labelColumns: string[];
  /** Label by referenced value (as text). */
  labels: Record<string, string>;
  error?: string;
};

const MAX_LABEL_LOOKUPS = 40;
const MAX_LABEL_VALUES = 500;
const MAX_LABEL_LENGTH = 120;
/**
 * Default label keywords, most telling first. An entry names a column; `a+b` joins several columns
 * (first_name+last_name → "Ada Lovelace"). Users can reorder and extend the list in Settings > Databases.
 */
export const DEFAULT_LABEL_KEYWORDS = [
  'name', 'display_name', 'full_name', 'first_name+last_name', 'firstname+lastname', 'title', 'label',
  'username', 'login', 'nickname', 'email', 'first_name', 'subject', 'slug', 'code', 'reference',
];
const LABEL_KEYWORDS_PREFERENCE = 'databaseLabelKeywords';
const MAX_LABEL_KEYWORDS = 60;
const MAX_LABEL_PARTS = 8;
const NOT_A_LABEL = /(^id$|_id$|uuid|password|passwd|hash|token|secret|salt|^key$|_key$|api_?key)/i;

/** Normalizes a keyword list: lowercase column names, `+` between joined columns, no blanks or duplicates. */
export function normalizeLabelKeywords(input: unknown): string[] {
  if (!Array.isArray(input)) throw new ConnectionError('keywords must be a list.');
  const keywords = input
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.split('+').map((part) => part.trim().toLowerCase()).filter(Boolean).join('+'))
    .filter((item) => item && item.length <= 128 && /^[\w$+]+$/.test(item));
  return [...new Set(keywords)].slice(0, MAX_LABEL_KEYWORDS);
}

export async function getLabelKeywords(): Promise<string[]> {
  const stored = (await readStorage()).preferences[LABEL_KEYWORDS_PREFERENCE];
  if (!Array.isArray(stored)) return DEFAULT_LABEL_KEYWORDS;
  try {
    return normalizeLabelKeywords(stored);
  } catch {
    return DEFAULT_LABEL_KEYWORDS;
  }
}

/** Saves the keyword list; an empty or missing list goes back to the defaults. */
export async function setLabelKeywords(input: unknown): Promise<string[]> {
  const keywords = input === null ? [] : normalizeLabelKeywords(input);
  await updateStorage((current) => {
    const preferences = { ...current.preferences };
    if (keywords.length) preferences[LABEL_KEYWORDS_PREFERENCE] = keywords;
    else delete preferences[LABEL_KEYWORDS_PREFERENCE];
    return { ...current, preferences };
  });
  return keywords.length ? keywords : DEFAULT_LABEL_KEYWORDS;
}

/**
 * The label of a row, as a fallback chain: each part is one column or columns joined, and a row shows the
 * first part that is not empty (username, else first_name, ...). Keywords first, in order; then any column
 * ending in name / title / label; then the first text column.
 */
export function pickLabelParts(columns: Array<{ name: string; text: boolean }>, keyColumn: string, keywords: string[] = DEFAULT_LABEL_KEYWORDS): string[][] {
  const text = columns.filter((column) => column.text && column.name !== keyColumn && !NOT_A_LABEL.test(column.name));
  const byName = new Map(text.map((column) => [column.name.toLowerCase(), column.name]));
  const parts: string[][] = [];
  const add = (part: string[]) => {
    if (part.length && !parts.some((existing) => existing.join('+') === part.join('+'))) parts.push(part);
  };
  for (const keyword of keywords) {
    const names = keyword.split('+').map((name) => byName.get(name));
    if (names.every(Boolean)) add(names as string[]);
  }
  for (const column of text) if (/(name|title|label)$/i.test(column.name)) add([column.name]);
  if (!parts.length && text.length) add([text[0].name]);
  return parts.slice(0, MAX_LABEL_PARTS);
}

const MYSQL_TEXT_TYPES = new Set(['char', 'varchar', 'tinytext', 'text', 'mediumtext', 'longtext', 'enum', 'set']);

/** Labels of referenced rows, e.g. artist 42 → "Beyoncé", for showing links between tables. Read-only. */
export async function fetchRowLabels(params: { dbId: string; environmentId: string; database?: string; lookups: LabelLookup[] }): Promise<LabelResult[]> {
  if (!Array.isArray(params.lookups) || params.lookups.length > MAX_LABEL_LOOKUPS) throw new ConnectionError('Invalid lookups.');
  const lookups = params.lookups.map((lookup) => ({
    table: identifier(lookup?.table, 'table'),
    column: identifier(lookup?.column, 'column'),
    schema: lookup?.schema ? identifier(lookup.schema, 'schema') : undefined,
    values: [...new Set((Array.isArray(lookup?.values) ? lookup.values : [])
      .filter((value) => (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') && `${value}`.length <= 255)
      .map((value) => `${value}`))].slice(0, MAX_LABEL_VALUES),
  }));

  const keywords = await getLabelKeywords();
  return withDbConnection(params.dbId, params.environmentId, async ({ engine, mysqlConn, pgPool }) => {
    const run = async (lookup: (typeof lookups)[number], read: (sql: string, values: unknown[]) => Promise<Record<string, unknown>[]>): Promise<LabelResult> => {
      const ref = tableRef(engine, lookup);
      const columnInfo = engine === 'mysql'
        ? (await read('SELECT COLUMN_NAME AS name, DATA_TYPE AS type FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION', [lookup.table]))
          .map((row) => ({ name: String(row.name), text: MYSQL_TEXT_TYPES.has(String(row.type).toLowerCase()) }))
        : (await read(`
            SELECT a.attname AS name, t.typcategory IN ('S', 'E') AS text
            FROM pg_attribute a
            JOIN pg_class c ON c.oid = a.attrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_type t ON t.oid = a.atttypid
            WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
            ORDER BY a.attnum
          `, [lookup.schema || 'public', lookup.table])).map((row) => ({ name: String(row.name), text: row.text === true }));
      if (!columnInfo.some((column) => column.name === lookup.column)) return { labelColumns: [], labels: {}, error: 'Referenced column not found.' };

      const parts = pickLabelParts(columnInfo, lookup.column, keywords);
      const labelColumns = [...new Set(parts.flat())];
      if (!parts.length || !lookup.values.length) return { labelColumns, labels: {} };

      // First non-empty part, row by row.
      const key = quoteIdent(engine, lookup.column);
      const label = `COALESCE(${parts.map((part) => `NULLIF(TRIM(CONCAT_WS(' ', ${part.map((column) => quoteIdent(engine, column)).join(', ')})), '')`).join(', ')})`;
      const rows = engine === 'mysql'
        ? await read(`SELECT CAST(${key} AS CHAR) AS k, LEFT(${label}, ${MAX_LABEL_LENGTH}) AS l FROM ${ref} WHERE ${key} IN (?) LIMIT ${MAX_LABEL_VALUES}`, [lookup.values])
        : await read(`SELECT ${key}::text AS k, left(${label}, ${MAX_LABEL_LENGTH}) AS l FROM ${ref} WHERE ${key} = ANY($1) LIMIT ${MAX_LABEL_VALUES}`, [lookup.values]);
      const labels: Record<string, string> = {};
      for (const row of rows) {
        const text = row.l === null || row.l === undefined ? '' : String(row.l).trim();
        if (text) labels[String(row.k)] = text;
      }
      return { labelColumns, labels };
    };

    const settle = async (lookup: (typeof lookups)[number], read: (sql: string, values: unknown[]) => Promise<Record<string, unknown>[]>): Promise<LabelResult> => {
      try {
        return await run(lookup, read);
      } catch (error) {
        return { labelColumns: [], labels: {}, error: error instanceof Error ? error.message : 'Unable to load labels.' };
      }
    };

    if (engine === 'mysql') {
      const read = async (sql: string, values: unknown[]) => (await mysqlConn!.query<mysql.RowDataPacket[]>(sql, values))[0] as Record<string, unknown>[];
      const results: LabelResult[] = [];
      for (const lookup of lookups) results.push(await settle(lookup, read));
      return results;
    }

    // One read-only session; a savepoint per lookup keeps one failure from aborting the others.
    return pgReadOnly(pgPool!, async (query) => {
      const results: LabelResult[] = [];
      for (const lookup of lookups) {
        await query('SAVEPOINT label_lookup');
        const result = await settle(lookup, async (sql, values) => (await query(sql, values)).rows);
        await query(result.error ? 'ROLLBACK TO SAVEPOINT label_lookup' : 'RELEASE SAVEPOINT label_lookup');
        results.push(result);
      }
      return results;
    });
  }, params.database);
}

/**
 * Runs one read-only statement, for pipelines (Graph) that re-run queries unattended.
 * PostgreSQL: extended protocol (a single statement) inside a READ ONLY transaction.
 * MySQL: the driver refuses multiple statements; the statement runs inside START TRANSACTION READ ONLY.
 */
export async function runReadOnlySql(params: {
  dbId: string;
  environmentId: string;
  database?: string;
  sql: string;
  /** Rows kept (default 10,000); the statement should carry its own LIMIT so the server does not send more. */
  maxRows?: number;
}): Promise<{ columns: string[]; rows: Record<string, unknown>[]; truncated: boolean }> {
  const statement = normalizeSql(params.sql).replace(/;\s*$/, '');
  if (!statement) throw new ConnectionError('SQL is empty');
  const max = params.maxRows && params.maxRows > 0 ? Math.floor(params.maxRows) : MAX_RESULT_ROWS;
  const cap = (rows: Record<string, unknown>[]) => ({ rows: rows.length > max ? rows.slice(0, max) : rows, truncated: rows.length > max });
  return withDbConnection(params.dbId, params.environmentId, async ({ engine, mysqlConn, pgPool }) => {
    if (engine === 'mysql') {
      await mysqlConn!.query('START TRANSACTION READ ONLY');
      try {
        const [rows, fields] = await mysqlConn!.query(statement);
        if (!Array.isArray(rows)) throw new ConnectionError('The statement returned no rows.');
        return { columns: (fields as mysql.FieldPacket[] ?? []).map((field) => field.name), ...cap(rows as Record<string, unknown>[]) };
      } finally {
        await mysqlConn!.query('ROLLBACK').catch(() => undefined);
      }
    }
    return pgReadOnly(pgPool!, async (query) => {
      const result = await query({ text: statement, queryMode: 'extended' } as unknown as string) as unknown as QueryResult;
      return { columns: result.fields?.map((field) => field.name) ?? [], ...cap(result.rows ?? []) };
    });
  }, params.database);
}
