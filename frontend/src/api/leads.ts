import { apiRequest } from "./http";

export type LeadKind = "demo" | "access" | "career";
export type Lead = {
  id: string; kind: LeadKind; name: string; email: string; company: string; role: string; link: string; message: string;
  handled: boolean; createdAt: string;
  /** A sign-up whose chosen password is waiting, hashed on the server. */
  hasPassword: boolean;
};

/** Public: sent from the landing page. `website` is a trap for robots, left empty by people. */
export const sendLead = (body: Record<string, string> & { kind: LeadKind }) => apiRequest<void>("/leads", { method: "POST", body });
export const fetchLeads = () => apiRequest<Lead[]>("/leads");
export const setLeadHandled = (id: string, handled: boolean) => apiRequest<void>(`/leads/${encodeURIComponent(id)}`, { method: "PATCH", body: { handled } });
/** Accepts a sign-up: the account gets the password chosen on the landing page. */
export const createLeadAccount = (id: string, username: string) => apiRequest<{ username: string }>(`/leads/${encodeURIComponent(id)}/account`, { method: "POST", body: { username } });
export const deleteLead = (id: string) => apiRequest<void>(`/leads/${encodeURIComponent(id)}`, { method: "DELETE" });
