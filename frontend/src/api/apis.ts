import { apiRequest } from "./http";

/** Generic REST APIs of Sources: address, authentication and rate limit, used by Graph. The secret never comes back. */
export type ApiAuth = "none" | "bearer" | "header" | "query" | "basic";
export type ApiSource = {
  id: string; name: string; baseUrl: string; auth: ApiAuth; authName: string; username: string; hasSecret: boolean;
  headers: Record<string, string>; testPath: string; minIntervalMs: number;
  lastCheck: { at: string; success: boolean; error: string | null } | null; created_at: string; updated_at: string;
};
export type ApiSourceInput = Pick<ApiSource, "name" | "baseUrl" | "auth" | "authName" | "username" | "headers" | "testPath" | "minIntervalMs"> & { secret?: string };
export type ApiTestResult = { status: number; format: "json" | "text"; size: number; durationMs: number };

const base = "/connections/api";
const path = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const fetchApiSources = (): Promise<{ apis: ApiSource[]; unreadable: { id: string; created_at: string }[] }> => apiRequest(base);
export const createApiSource = (body: ApiSourceInput): Promise<ApiSource> => apiRequest(base, { method: "POST", body });
export const updateApiSource = (id: string, body: ApiSourceInput): Promise<ApiSource> => apiRequest(path(id), { method: "PATCH", body });
export const deleteApiSource = (id: string): Promise<void> => apiRequest(path(id), { method: "DELETE" });
/** Tests the saved settings and remembers the result. */
export const testApiSource = (id: string): Promise<ApiTestResult> => apiRequest(`${path(id)}/test`, { method: "POST" });
/** Tests settings without saving them; with an id, an empty secret is the saved one. */
export const testApiDraft = (body: ApiSourceInput, id?: string): Promise<ApiTestResult> => apiRequest(id ? `${path(id)}/test` : `${base}/test`, { method: "POST", body });
