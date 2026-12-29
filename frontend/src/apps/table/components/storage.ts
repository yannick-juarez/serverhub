import type { DatabaseConnection } from "../../../api/connections";
import type { SelectedTable } from "./types";
import { environmentStorage } from "../../../core/environments/storage";

const STORAGE_KEY_SOURCE = "database:selected-source";
const STORAGE_KEY_TABLE = "database:selected-table";
const STORAGE_KEY_SQL = "database:sql-query";
const STORAGE_KEY_SQL_PANEL = "database:sql-panel";
const STORAGE_KEY_VIEW = "database:view";

type PersistedSource = {
  type: "db";
  id: string | null;
  name: string;
  /** False once the user disconnected: the app then opens on the source picker. */
  connected: boolean;
};

type PersistedTable = {
  sourceId: string;
  schema: string;
  table: string;
  namespace?: string;
};

const safeReadJson = <T>(key: string): T | null => {
  try {
    const raw = environmentStorage.getItem(key);
    if (!raw) {
      return null;
    }

    return JSON.parse(raw) as T;
  } catch {
    // Storage can contain stale or malformed values after deployments.
    environmentStorage.removeItem(key);
    return null;
  }
};

const safeWrite = (key: string, value: string) => {
  try {
    environmentStorage.setItem(key, value);
  } catch {
    // Ignore quota and privacy-mode storage errors.
  }
};

export const readPersistedSource = (): PersistedSource | null => {
  const parsed = safeReadJson<Partial<PersistedSource>>(STORAGE_KEY_SOURCE);
  if (!parsed || parsed.type !== "db") {
    return null;
  }

  return {
    type: "db",
    id: typeof parsed.id === "string" || parsed.id === null ? parsed.id : null,
    name: typeof parsed.name === "string" ? parsed.name : "",
    connected: parsed.connected !== false,
  };
};

/** Keeps the source as "last used" but stops reopening it automatically. */
export const markSourceDisconnected = () => {
  const persisted = readPersistedSource();
  if (persisted) safeWrite(STORAGE_KEY_SOURCE, JSON.stringify({ ...persisted, connected: false }));
};

export const persistSource = (connection: DatabaseConnection | null) => {
  if (!connection) {
    environmentStorage.removeItem(STORAGE_KEY_SOURCE);
    return;
  }

  const payload: PersistedSource = {
    type: "db",
    id: connection.db_id,
    name: connection.name,
    connected: true,
  };

  safeWrite(STORAGE_KEY_SOURCE, JSON.stringify(payload));
};

export const readPersistedTable = (sourceId: string | null): SelectedTable | null => {
  if (!sourceId) {
    return null;
  }

  const parsed = safeReadJson<Partial<PersistedTable>>(STORAGE_KEY_TABLE);
  if (!parsed || parsed.sourceId !== sourceId) {
    return null;
  }

  if (typeof parsed.schema === "string" && typeof parsed.table === "string") {
    return {
      schema: parsed.schema,
      table: parsed.table,
      ...(typeof parsed.namespace === "string" ? { namespace: parsed.namespace } : {}),
    };
  }

  return null;
};

export const persistTable = (sourceId: string | null, table: SelectedTable | null) => {
  if (!sourceId || !table) {
    environmentStorage.removeItem(STORAGE_KEY_TABLE);
    return;
  }

  const payload: PersistedTable = {
    sourceId,
    schema: table.schema,
    table: table.table,
    ...(table.namespace ? { namespace: table.namespace } : {}),
  };

  safeWrite(STORAGE_KEY_TABLE, JSON.stringify(payload));
};

export const readPersistedSql = (): string => {
  try {
    const raw = environmentStorage.getItem(STORAGE_KEY_SQL);
    return raw || "SELECT 1;";
  } catch {
    return "SELECT 1;";
  }
};

export const persistSql = (sql: string) => {
  safeWrite(STORAGE_KEY_SQL, sql);
};

export type SqlPanelState = { visible: boolean; expanded: boolean };

export const readPersistedSqlPanel = (): SqlPanelState => {
  const parsed = safeReadJson<Partial<SqlPanelState>>(STORAGE_KEY_SQL_PANEL);
  return { visible: parsed?.visible !== false, expanded: parsed?.expanded !== false };
};

export const persistSqlPanel = (state: SqlPanelState) => {
  safeWrite(STORAGE_KEY_SQL_PANEL, JSON.stringify(state));
};

/** What the results area showed: the table's rows at a page, or the last query run. */
export type PersistedView = {
  sourceId: string;
  table: SelectedTable | null;
  mode: "preview" | "sql";
  /** Last query run, for mode "sql". */
  sql?: string;
  /** Row offset of the table preview, for mode "preview". */
  offset: number;
};

export const readPersistedView = (sourceId: string | null): PersistedView | null => {
  if (!sourceId) return null;
  const parsed = safeReadJson<Partial<PersistedView>>(STORAGE_KEY_VIEW);
  if (!parsed || parsed.sourceId !== sourceId || (parsed.mode !== "preview" && parsed.mode !== "sql")) return null;
  const table = parsed.table && typeof parsed.table.schema === "string" && typeof parsed.table.table === "string" ? parsed.table : null;
  return {
    sourceId,
    table,
    mode: parsed.mode,
    sql: typeof parsed.sql === "string" ? parsed.sql : undefined,
    offset: typeof parsed.offset === "number" && parsed.offset > 0 ? Math.floor(parsed.offset) : 0,
  };
};

export const persistView = (view: PersistedView) => {
  safeWrite(STORAGE_KEY_VIEW, JSON.stringify(view));
};

/**
 * Whether a query only reads data, so it can be run again when the app reopens. Conservative: a single
 * SELECT / WITH / SHOW / DESCRIBE / EXPLAIN statement with no data-changing keyword outside string literals.
 */
export const isReadOnlySql = (sql: string): boolean => {
  const text = sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .trim()
    .replace(/;\s*$/, "");
  if (!text || text.includes(";")) return false;
  if (!/^(select|with|show|describe|desc|explain|values|table)\b/i.test(text)) return false;
  return !/\b(insert|update|delete|merge|drop|alter|truncate|create|grant|revoke|call|do|copy|lock|vacuum|analyze|into|set|execute|nextval|setval|pg_terminate_backend|pg_cancel_backend)\b/i.test(text);
};
