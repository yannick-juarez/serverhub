import { apiRequest } from "./http";
import { apiUrl } from "../config/api";

export type ShopifyAuthMode = "token" | "client_credentials" | "oauth";
export const SHOPIFY_API_VERSION = "2026-10";
export const DEFAULT_SHOPIFY_SCOPES = "read_orders,read_customers,read_products,read_inventory";

export type ShopInfo = { name: string; email: string; currency: string; domain: string; timezone: string; scopes: string[] };
export type ShopifyStore = {
  id: string;
  name: string;
  shop: string;
  authMode: ShopifyAuthMode;
  apiVersion: string;
  scopes: string;
  clientId: string;
  hasAccessToken: boolean;
  hasClientSecret: boolean;
  authorized: boolean;
  /** OAuth store saved without a domain: Shopify names it when the app is installed. */
  awaitingInstall: boolean;
  /** Logged in through the Shopify app of this ServerHub (no credentials of its own). */
  platformApp: boolean;
  grantedScopes: string[];
  shopInfo: ShopInfo | null;
  lastCheck: { at: string; success: boolean; error: string | null } | null;
  created_at: string;
  updated_at: string;
};
export type ShopifyStoreInput = {
  name: string; shop: string; authMode: ShopifyAuthMode; apiVersion?: string; scopes?: string;
  clientId?: string; clientSecret?: string; accessToken?: string;
  /** Reuse the client ID and secret of another store (same Shopify app). */
  copyCredentialsFrom?: string;
  /** Login with Shopify through the server's app. */
  platformApp?: boolean;
};

const base = "/connections/shopify";
const path = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const fetchShopifyStores = (): Promise<{ stores: ShopifyStore[]; unreadable: { id: string; created_at: string }[] }> => apiRequest(base);
export const createShopifyStore = (body: ShopifyStoreInput): Promise<ShopifyStore> => apiRequest(base, { method: "POST", body });
export const updateShopifyStore = (id: string, body: Partial<ShopifyStoreInput>): Promise<ShopifyStore> => apiRequest(path(id), { method: "PATCH", body });
export const deleteShopifyStore = (id: string): Promise<void> => apiRequest(path(id), { method: "DELETE" });
export const testShopifyStore = (id: string): Promise<{ shop: ShopInfo; durationMs: number }> => apiRequest(`${path(id)}/test`, { method: "POST" });
/** Whether this ServerHub has its own Shopify app: then "Login with Shopify" needs no credentials. */
export const fetchShopifyApp = (): Promise<{ platformApp: boolean; oneClick: boolean }> => apiRequest(`${base}/app`);
/**
 * "Connect with Shopify" without any field: creates a store waiting for its install and returns the app's install page,
 * opened in a popup. Shopify comes back to Sources in that popup (?popup=1), which tells this window and closes.
 */
export const connectShopify = (): Promise<{ store: ShopifyStore; installUrl: string }> => apiRequest(`${base}/connect`, {
  method: "POST", body: { redirectUri: shopifyCallbackUrl(), returnTo: `${window.location.origin}/sources?popup=1` },
});
export const testShopifyDraft = (body: ShopifyStoreInput): Promise<{ shop: ShopInfo; durationMs: number }> => apiRequest(`${base}/test`, { method: "POST", body });

/** The address Shopify sends the browser back to after consent: to paste in the app's allowed redirection URLs. */
export const shopifyCallbackUrl = (): string => new URL(apiUrl("/shopify-oauth/callback"), window.location.origin).toString();

/** The "App URL" of the Shopify app: Shopify opens it when the app is installed, telling ServerHub which store it is. */
export const shopifyInstallUrl = (): string => new URL(apiUrl("/shopify-oauth/install"), window.location.origin).toString();

/**
 * Opens Shopify's consent screen ("redirect"); Shopify then comes back to Sources with ?shopify=connected|error.
 * A store without a domain cannot be opened: it waits ("waiting", 24 hours) for the app to be installed from Shopify.
 */
export async function authorizeShopifyStore(id: string): Promise<"redirect" | "waiting"> {
  const { authorizeUrl } = await apiRequest<{ authorizeUrl: string | null }>(`${path(id)}/oauth/start`, {
    method: "POST", body: { redirectUri: shopifyCallbackUrl(), returnTo: `${window.location.origin}/sources` },
  });
  if (!authorizeUrl) return "waiting";
  window.location.assign(authorizeUrl);
  return "redirect";
}
