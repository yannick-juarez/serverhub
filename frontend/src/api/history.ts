import { apiRequest } from "./http";

/** Files whose changes are kept: graphs, documents of Notepad, table files. */
export type HistoryKind = "graph" | "note" | "table";
export type HistoryAction = "created" | "edited" | "renamed" | "ran" | "shared" | "unshared" | "access" | "owner" | "published" | "unpublished";
export type HistoryEvent = {
  id: number; action: HistoryAction;
  detail: { from?: string; to?: string; targetType?: "user" | "group" | "email" | "environment"; targetId?: string; target?: string; role?: string; access?: string };
  /** First and last time, for work done in a row; the same otherwise. */
  since: string; at: string;
  /** null: someone of another environment, who is not named here. */
  actor: { id: string; displayName: string; username: string; avatarUrl: string | null } | null;
};

/** What happened to a file, latest first. */
export const fetchHistory = (kind: HistoryKind, id: string): Promise<HistoryEvent[]> => apiRequest(`/history/${kind}/${encodeURIComponent(id)}`);
