import { apiRequest } from "./http";

export type DesktopLayout = "grid" | "free";
export type DesktopIconSize = "sm" | "md" | "lg";
/** `group` is a folder of the desktop itself; `folder` is a shortcut to a server folder. */
export type DesktopItemKind = "link" | "app" | "file" | "folder" | "graph" | "group";
export type DesktopItem = {
  id: string;
  kind: DesktopItemKind;
  label: string;
  /** URL (link), application id (app), server path (file, folder), graph and what opens it (see apps/desktop/graphs.ts); empty for a group. */
  target: string;
  /** Group holding the shortcut, or null when it lies on the desktop. */
  parentId: string | null;
  color: string | null;
  grid: { col: number; row: number };
  free: { x: number; y: number };
};
export type DesktopSettings = { name: string; layout: DesktopLayout; iconSize: DesktopIconSize; items: DesktopItem[] };
export type Desktop = DesktopSettings & { id: string; createdAt: string; updatedAt: string };

export const fetchDesktops = () => apiRequest<Desktop[]>("/desktop");
export const createDesktop = (name: string) => apiRequest<Desktop>("/desktop", { method: "POST", body: { name } });
export const saveDesktop = (id: string, settings: DesktopSettings) =>
  apiRequest<Desktop>(`/desktop/${encodeURIComponent(id)}`, { method: "PUT", body: settings });
export const deleteDesktop = (id: string) => apiRequest<null>(`/desktop/${encodeURIComponent(id)}`, { method: "DELETE" });
