import type { FileSharing, ShareEnvironment, ShareGroup, ShareKind, SharePerson } from "../../api/shares";
import { LINKED_ENVIRONMENT_PARAM } from "../environments/active";

/** Left column of the panel: who to list. */
export type ShareView = "all" | "editor" | "viewer" | "invited" | "groups" | "environments" | "add";
export type ShareRow =
  | { type: "person"; id: string; person: SharePerson }
  | { type: "group"; id: string; group: ShareGroup }
  | { type: "environment"; id: string; environment: ShareEnvironment }
  | { type: "invitation"; id: string; email: string; role: "viewer" | "editor" };

const fold = (text: string): string => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const matches = (query: string, ...texts: (string | null)[]): boolean => {
  const text = fold(texts.filter(Boolean).join(" "));
  return fold(query).split(/\s+/).filter(Boolean).every((term) => text.includes(term));
};
export const isEmail = (text: string): boolean => /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(text.trim());

/** Everything that gives access: people, groups, other environments, then invitations not accepted yet. */
export function shareRows(sharing: FileSharing): ShareRow[] {
  return [
    ...sharing.people.map((person): ShareRow => ({ type: "person", id: `person:${person.username}`, person })),
    ...sharing.groups.map((group): ShareRow => ({ type: "group", id: `group:${group.id}`, group })),
    ...sharing.environments.map((environment): ShareRow => ({ type: "environment", id: `environment:${environment.id}`, environment })),
    ...sharing.invitations.map((item): ShareRow => ({ type: "invitation", id: `email:${item.email}`, ...item })),
  ];
}

export function inView(row: ShareRow, view: ShareView): boolean {
  if (view === "all") return true;
  if (view === "invited") return row.type === "invitation";
  if (view === "groups") return row.type === "group";
  if (view === "environments") return row.type === "environment";
  if (view === "add") return false;
  const role = row.type === "person" ? row.person.role : row.type === "group" ? row.group.role : row.type === "environment" ? row.environment.role : row.role;
  return view === "viewer" ? role === "viewer" : role === "editor" || role === "owner";
}

export const rowMatches = (row: ShareRow, query: string): boolean =>
  row.type === "person" ? matches(query, row.person.displayName, row.person.username, row.person.title, row.person.groupName)
    : row.type === "group" ? matches(query, row.group.name) : row.type === "environment" ? matches(query, row.environment.name) : matches(query, row.email);

export const ROLE_LABELS = { owner: "Owner", editor: "Can edit", viewer: "Can view" } as const;

/** The trigger of the status bar: one word, and in `detail` who is reached besides the owner. */
export function describeReach({ general, people, groups, invitations, environments, from }: FileSharing): { kind: "private" | "people" | "everyone"; text: string; detail: string } {
  if (from) return { kind: "people", text: "Shared", detail: `Shared from ${from.name}` };
  const plural = (count: number, one: string, many: string) => count ? `${count} ${count === 1 ? one : many}` : null;
  const outside = plural(environments.length, "environment", "environments");
  if (general !== "restricted") return { kind: "everyone", text: "Everyone", detail: `${general === "editor" ? "Everyone can edit" : "Everyone can view"}${outside ? ` · also in ${plural(environments.length, "other environment", "other environments")}` : ""}` };
  const others = people.filter((person) => person.role && person.via !== "owner" && person.via !== "admin").length + invitations.length;
  if (!others && !groups.length && !outside) return { kind: "private", text: "Private", detail: "Private" };
  const parts = [plural(others, "person", "people"), plural(groups.length, "group", "groups"), outside].filter(Boolean);
  return { kind: "people", text: "Shared", detail: `Shared with ${parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join(" and ")}` };
}

/** Opens the file in its environment, whichever one the reader was in. */
export function shareLink(kind: ShareKind, id: string, environmentId: string | undefined, origin = window.location.origin): string {
  const url = new URL(kind === "graph" ? `/graph/${encodeURIComponent(id)}` : "/notes", origin);
  if (kind === "note") url.searchParams.set("note", id);
  if (environmentId) url.searchParams.set(LINKED_ENVIRONMENT_PARAM, environmentId);
  return url.toString();
}
