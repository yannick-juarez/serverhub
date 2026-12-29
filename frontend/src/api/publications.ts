import { apiRequest } from "./http";
import type { NoteKind } from "./notes";
import type { ShareKind } from "./shares";

/** Files users offer to everyone on the platform, whatever their environment. */
export type PublicationCategory = "commerce" | "contacts" | "mail" | "planning" | "tasks" | "files" | "data";
export type Publication = {
  id: string; kind: ShareKind; title: string; description: string;
  /** Graphs only. */
  category: PublicationCategory | null;
  /** Graphs: the kinds of its nodes, from left to right. Notepad: the type of document. */
  outline: { nodes?: string[]; noteKind?: NoteKind };
  publisher: { displayName: string; avatarUrl: string | null };
  mine: boolean;
  /** Their own, or any for an administrator of the platform. */
  removable: boolean;
  publishedAt: string; updatedAt: string;
  /** How many times other people made a file from it. */
  uses: number;
};
/** What its owner sees of the publication of a file. */
export type PublicationState = {
  publication: Publication | null;
  /** The file changed since it was published: the gallery still shows the version from then. */
  outdated: boolean;
  /** Settings of the environment left out of the public copy. */
  removed: { node: string; setting: string }[];
  empty: boolean;
  suggested: { description: string; category: PublicationCategory | null };
};
export type PublicationInput = { title: string; description: string; category: PublicationCategory | null };

const file = (kind: ShareKind, id: string) => `/shares/${kind}/${encodeURIComponent(id)}/publication`;

export const fetchPublication = (kind: ShareKind, id: string): Promise<PublicationState> => apiRequest(file(kind, id));
/** Publishes the saved version of the file, or replaces the one published before. */
export const publishFile = (kind: ShareKind, id: string, input: PublicationInput): Promise<PublicationState> => apiRequest(file(kind, id), { method: "PUT", body: input });
export const unpublishFile = (kind: ShareKind, id: string): Promise<PublicationState> => apiRequest(file(kind, id), { method: "DELETE" });

export const listPublications = (kind: ShareKind): Promise<Publication[]> => apiRequest(`/publications?kind=${kind}`);
/** The content to make a file from; counted as one use. */
export const takePublication = (id: string): Promise<{ body: string; outline: Publication["outline"] }> => apiRequest(`/publications/${encodeURIComponent(id)}/use`, { method: "POST" });
export const removePublication = (id: string): Promise<void> => apiRequest(`/publications/${encodeURIComponent(id)}`, { method: "DELETE" });
