import { apiRequest } from "./http";
import type { DatabaseConnection } from "./connections";

export type PrestashopMode = "api" | "database";
export type PrestashopShop = { id: number; name: string; groupId: number; active: boolean };
export type PrestashopLanguage = { id: number; name: string; iso: string; active: boolean };
export type PrestashopInfo = { name: string; version: string; currency: string; languageId: number; orders: number | null; shops?: PrestashopShop[]; languages?: PrestashopLanguage[] };
export type PrestashopStore = {
  id: string; name: string; mode: PrestashopMode; url: string; hasApiKey: boolean; dbConnectionId: string; database: string; prefix: string;
  languageId: number; shopId: number; siteRoot: string; shopInfo: PrestashopInfo | null;
  lastCheck: { at: string; success: boolean; error: string | null } | null; created_at: string; updated_at: string;
};
export type PrestashopStoreInput = {
  name?: string; mode: PrestashopMode; url?: string; apiKey?: string; dbConnectionId?: string; database?: string; prefix?: string; languageId?: number; shopId?: number; siteRoot?: string;
};
export type PrestashopDetection = {
  siteRoot: string; version: string; host: string; port: number; database: string; user: string; prefix: string; imagesFolder: string | null; connection?: DatabaseConnection;
};

const base = "/connections/prestashop";
const path = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const fetchPrestashopStores = (): Promise<{ stores: PrestashopStore[]; unreadable: { id: string; created_at: string }[] }> => apiRequest(base);
export const createPrestashopStore = (body: PrestashopStoreInput): Promise<PrestashopStore> => apiRequest(base, { method: "POST", body });
export const updatePrestashopStore = (id: string, body: Partial<PrestashopStoreInput>): Promise<PrestashopStore> => apiRequest(path(id), { method: "PATCH", body });
export const deletePrestashopStore = (id: string): Promise<void> => apiRequest(path(id), { method: "DELETE" });
export const testPrestashopStore = (id: string): Promise<{ shop: PrestashopInfo; durationMs: number }> => apiRequest(`${path(id)}/test`, { method: "POST" });
export const testPrestashopDraft = (body: PrestashopStoreInput): Promise<{ shop: PrestashopInfo; durationMs: number }> => apiRequest(`${base}/test`, { method: "POST", body });
/** Reads the shop's database settings in its folder on the server; `createConnection` saves them as a MySQL connection (password kept server-side). */
export const detectPrestashop = (body: { siteRoot: string; createConnection?: boolean; name?: string }): Promise<PrestashopDetection> =>
  apiRequest(`${base}/detect`, { method: "POST", body });
