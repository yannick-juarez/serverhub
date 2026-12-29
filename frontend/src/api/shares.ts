import type { AppLevel } from "./environments";
import { apiRequest } from "./http";
import type { InvitationSender, SentInvitation } from "./invitations";

/** Files that can be shared one by one. */
export type ShareKind = "graph" | "note";
export type ShareRole = "viewer" | "editor";
/** `owner` also shares, transfers and deletes. */
export type FileRole = ShareRole | "owner";
/** `restricted`: only the people and groups added. Otherwise what everyone in the environment may do. */
export type GeneralAccess = "restricted" | ShareRole;
export type GrantType = "user" | "group" | "email" | "environment";

export type ShareCandidate = {
  userId: string | null; username: string; displayName: string; title: string; avatarUrl: string | null;
  /** What their group lets them do in the app: it limits the role. */
  appLevel: AppLevel;
};
export type SharePerson = ShareCandidate & {
  /** What they can do in the end; null when their group is refused the app. */
  role: FileRole | null;
  via: "owner" | "admin" | "direct" | "group" | "environment";
  /** The role given to them by name. */
  grant: ShareRole | null;
  groupName: string | null;
};
export type ShareGroupCandidate = { id: string; name: string; color: string; memberCount: number; appLevel: AppLevel };
export type ShareGroup = ShareGroupCandidate & { role: ShareRole };
export type ShareEnvironmentCandidate = { id: string; name: string; color: string; memberCount: number };
export type ShareEnvironment = ShareEnvironmentCandidate & { role: ShareRole };
/** The environment a file comes from, when it is shown in another one; `openable`: the signed-in user can open it there too. */
export type FileOrigin = { id: string; name: string; color: string; openable: boolean };
export type FileSharing = {
  kind: ShareKind; id: string; general: GeneralAccess;
  /** The signed-in user's own role. */
  role: FileRole;
  /** Their user id. */
  me: string | null;
  canManage: boolean; canInvite: boolean;
  people: SharePerson[]; groups: ShareGroup[]; invitations: { email: string; role: ShareRole }[];
  /** Other environments it is shown in; only told to whoever can share. */
  environments: ShareEnvironment[];
  /** The most another environment can be given: a graph is only viewed from there. */
  outsideRole: ShareRole;
  /** Set when it is seen from another environment than its own. */
  from: FileOrigin | null;
  /** Who can still be added; empty for whoever cannot share. */
  candidates: { people: ShareCandidate[]; groups: ShareGroupCandidate[]; environments: ShareEnvironmentCandidate[] };
};

const file = (kind: ShareKind, id: string) => `/shares/${kind}/${encodeURIComponent(id)}`;

export const fetchSharing = (kind: ShareKind, id: string): Promise<FileSharing> => apiRequest(file(kind, id));
export const setGeneralAccess = (kind: ShareKind, id: string, access: GeneralAccess): Promise<FileSharing> =>
  apiRequest(`${file(kind, id)}/general`, { method: "PUT", body: { access } });
export const setShareGrant = (kind: ShareKind, id: string, type: GrantType, principalId: string, role: ShareRole): Promise<FileSharing> =>
  apiRequest(`${file(kind, id)}/grants`, { method: "PUT", body: { type, principalId, role } });
/** Null once the file is out of reach for whoever gave up their own access. */
export const removeShareGrant = (kind: ShareKind, id: string, type: GrantType, principalId: string): Promise<FileSharing | null> =>
  apiRequest(`${file(kind, id)}/grants/${type}/${encodeURIComponent(principalId)}`, { method: "DELETE" }).then((value) => (value as FileSharing | null)?.kind ? value as FileSharing : null);
export const transferFile = (kind: ShareKind, id: string, userId: string): Promise<FileSharing | null> =>
  apiRequest(`${file(kind, id)}/owner`, { method: "PUT", body: { userId } }).then((value) => (value as FileSharing | null)?.kind ? value as FileSharing : null);
/** `sent`: the invitation to the environment with its link, given once; empty when they already had one, or an account here. */
export const inviteToFile = (kind: ShareKind, id: string, email: string, role: ShareRole, sender: InvitationSender | null): Promise<FileSharing & { sent: SentInvitation[] }> =>
  apiRequest(`${file(kind, id)}/invitations`, { method: "POST", body: { email, role, sender } });
