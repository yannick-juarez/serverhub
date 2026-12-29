export type SelectedTable = {
  /** Database name. */
  schema: string;
  table: string;
  /** PostgreSQL schema the table lives in; absent for MySQL. */
  namespace?: string;
};

export const sameTable = (a: SelectedTable | null | undefined, b: SelectedTable | null | undefined) =>
  Boolean(a && b && a.schema === b.schema && a.table === b.table && (a.namespace ?? "") === (b.namespace ?? ""));

export type SortDirection = "asc" | "desc";

export type ViewPanelContent = "structure" | "insert" | "search" | null;
