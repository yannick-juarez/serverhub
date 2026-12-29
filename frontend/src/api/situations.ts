import { apiRequest } from "./http";

export type CategoryKind = "priority" | "status" | "tag";
export type CategoryColor = "rose" | "orange" | "amber" | "blue" | "violet" | "emerald" | "neutral";
export type Category = { id: string; label: string; color: CategoryColor; closed: boolean };
export type CategoryInput = Omit<Category, "id">;
export type Situation = {
  id: string; title: string; description: string; priority: string; status: string; tags: string[];
  affectedSystems: string[]; assignee: string; team: string; createdAt: string; updatedAt: string;
  timeline: { time: string; actor: string; message: string }[];
};
export type SituationData = { priorities: Category[]; statuses: Category[]; tags: Category[]; situations: Situation[] };

export const getSituations = () => apiRequest<SituationData>("/situations");
export const createSituationCategory = (kind: CategoryKind, input: CategoryInput) =>
  apiRequest<SituationData>(`/situations/categories/${kind}`, { method: "POST", body: input });
export const updateSituationCategory = (kind: CategoryKind, id: string, input: CategoryInput) =>
  apiRequest<SituationData>(`/situations/categories/${kind}/${encodeURIComponent(id)}`, { method: "PUT", body: input });
export const deleteSituationCategory = (kind: CategoryKind, id: string, replacement: { targetId?: string; newTarget?: CategoryInput }) =>
  apiRequest<SituationData>(`/situations/categories/${kind}/${encodeURIComponent(id)}`, { method: "DELETE", body: replacement });
