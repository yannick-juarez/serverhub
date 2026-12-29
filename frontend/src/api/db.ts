import { apiRequest } from "./http";

export type ExplorerTable = {
  name: string;
  /** PostgreSQL schema (namespace); absent for MySQL. */
  schema?: string;
  type?: "table" | "view" | "materialized view" | "foreign table" | "partitioned table";
};

/** One database of the source (named "schema" in UI state for historical reasons). */
export type ExplorerSchema = {
  name: string;
  tables: ExplorerTable[];
  error?: string;
};

/** Display family of a result column, as reported by the server. */
export type ColumnKind =
  | "integer" | "number" | "boolean" | "date" | "datetime" | "time" | "interval"
  | "json" | "uuid" | "binary" | "array" | "text";

export type TablePreview = {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  offset?: number;
  limit?: number;
  hasMore?: boolean;
  totalEstimate?: number | null;
  columnTypes?: Record<string, ColumnKind>;
};

export type SourceExplorerResponse = {
  schemas: ExplorerSchema[];
  /** True when the connection names a database: only that one is listed. */
  scoped: boolean;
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
  /** Guessed from the column name rather than declared as a foreign key. */
  inferred?: boolean;
};

export type LabelLookup = { schema?: string; table: string; column: string; values: unknown[] };
export type LabelResult = { labelColumns: string[]; labels: Record<string, string>; error?: string };

export type LabelKeywords = { keywords: string[]; defaults: string[] };

/** Column names that label linked rows, most telling first; `a+b` joins columns. */
export async function fetchLabelKeywords(): Promise<LabelKeywords> {
  return apiRequest<LabelKeywords>("/db/label-keywords");
}

/** Saves the label keywords; an empty list restores the defaults. */
export async function saveLabelKeywords(keywords: string[]): Promise<LabelKeywords> {
  return apiRequest<LabelKeywords>("/db/label-keywords", { method: "PUT", body: { keywords } });
}

/** Labels of referenced rows (artist 42 → "Beyoncé"), one result per lookup, in order. */
export async function fetchRowLabels(dbId: string, database: string | undefined, lookups: LabelLookup[]): Promise<LabelResult[]> {
  const response = await apiRequest<{ results: LabelResult[] }>(`/db/sources/${dbId}/labels`, {
    method: "POST",
    body: { database, lookups },
  });
  return response.results;
}

export type SqlResult = {
  command?: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  durationMs?: number;
  truncated?: boolean;
  columnTypes?: Record<string, ColumnKind>;
};

export async function fetchSourceExplorer(dbId: string): Promise<SourceExplorerResponse> {
  const response = await apiRequest<{ databases: ExplorerSchema[]; scoped?: boolean }>(
    `/db/sources/${dbId}/explorer`,
  );

  return {
    // Backward-compatible name used by UI state
    schemas: response.databases,
    scoped: Boolean(response.scoped),
  };
}

export async function fetchTablePreview(
  dbId: string,
  database: string,
  table: string,
  limit = 200,
  options: { schema?: string; offset?: number } = {},
): Promise<TablePreview> {
  const query = new URLSearchParams({ database, table, limit: String(limit), offset: String(options.offset ?? 0) });
  if (options.schema) query.set("schema", options.schema);
  return apiRequest<TablePreview>(
    `/db/sources/${dbId}/preview?${query.toString()}`,
  );
}

export async function fetchTableStructure(
  dbId: string,
  database: string,
  table: string,
  schema?: string,
): Promise<{ columns: ColumnInfo[] }> {
  const query = new URLSearchParams({ database, table });
  if (schema) query.set("schema", schema);
  return apiRequest<{ columns: ColumnInfo[] }>(`/db/sources/${dbId}/structure?${query.toString()}`);
}

export async function runSourceSql(
  dbId: string,
  sql: string,
  database?: string,
): Promise<SqlResult> {
  return apiRequest<SqlResult>(`/db/sources/${dbId}/query`, {
    method: "POST",
    body: { sql, database },
  });
}

export async function insertTableRow(
  dbId: string,
  database: string,
  table: string,
  data: Record<string, unknown>,
  schema?: string,
): Promise<void> {
  await apiRequest(`/db/sources/${dbId}/insert`, {
    method: "POST",
    body: { database, table, schema, data },
  });
}

export type SearchMode = "quick" | "full";

export type SearchRowHit = {
  schema?: string;
  table: string;
  matched: string[];
  key: Record<string, unknown>;
  preview: Record<string, unknown>;
};

export type SourceSearchResponse = {
  query: string;
  database: string;
  schemas: string[];
  tables: Array<{ schema?: string; name: string; type: "table" | "view" }>;
  columns: Array<{ schema?: string; table: string; column: string; dataType: string }>;
  rows: SearchRowHit[];
  stats: { tablesSearched: number; tablesTotal: number; tablesSkipped: number; partial: boolean; durationMs: number };
};

/** Searches catalog names and row values of a source. "quick" is index-friendly for typing; "full" also scans substrings. */
export async function searchSource(
  dbId: string,
  q: string,
  mode: SearchMode,
  options: { database?: string; signal?: AbortSignal } = {},
): Promise<SourceSearchResponse> {
  const query = new URLSearchParams({ q, mode });
  if (options.database) query.set("database", options.database);
  return apiRequest<SourceSearchResponse>(`/db/sources/${encodeURIComponent(dbId)}/search?${query.toString()}`, { signal: options.signal });
}
