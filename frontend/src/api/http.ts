import Cookies from "js-cookie";
import { apiUrl } from "../config/api";
import {
  ENVIRONMENT_ACCESS_LOST_EVENT,
  environmentHeaders,
  setActiveEnvironmentId,
} from "../core/environments/active";

/** Error thrown for failed API calls; `code` carries the backend machine-readable error code when present. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

/** A change was refused because the person only reads this app: the header points at its "Read only" badge. */
export const READ_ONLY_REFUSED_EVENT = "serverhub:read-only-refused";

const ENVIRONMENT_ACCESS_CODES = new Set(["ENVIRONMENT_NOT_FOUND", "ENVIRONMENT_FORBIDDEN"]);

/** Pages used without a session: a 401 there is an answer to show, not a session that ended. */
const PUBLIC_PATHS = ["/login", "/landing", "/signup", "/forgot-password", "/reset/", "/verify/", "/open-app/"];

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

async function apiFetch(path: string, options: RequestOptions): Promise<Response> {
  const token = Cookies.get("token");
  const formData = options.body instanceof FormData;
  const binary = options.body instanceof Blob;

  const response = await fetch(apiUrl(path), {
    method: options.method ?? "GET",
    headers: {
      ...(formData ? {} : { "Content-Type": binary ? "application/octet-stream" : "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...environmentHeaders(),
      ...(options.headers ?? {}),
    },
    body: formData || binary ? options.body as FormData | Blob : options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  return response;
}

async function readEnvelope<T>(response: Response, path: string): Promise<{ success?: boolean; data?: T; error?: string; message?: string; code?: string }> {
  let payload: unknown;
  const text = await response.text();

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { success: false, error: text };
    }
  } else {
    payload = { success: true };
  }

  const dataEnvelope = payload as { success?: boolean; data?: T; error?: string; message?: string; code?: string };

  // Only the session middleware answers 401. Matching words of the message used to log users out on errors of
  // connected services (a Shopify "authorization" refused while testing a store).
  if (response.status === 401) {
    Cookies.remove("token");
    Cookies.remove("user");

    if (typeof window !== "undefined" && !PUBLIC_PATHS.some((path) => window.location.pathname.startsWith(path))) {
      // An invitation is opened again once signed in.
      const { pathname } = window.location;
      window.location.assign(pathname.startsWith("/invite/") ? `/login?next=${encodeURIComponent(pathname)}` : "/login");
    }
  }

  if (!response.ok || dataEnvelope.success === false) {
    // The stored environment was deleted or access was revoked: forget it so the provider falls back to another one.
    if (dataEnvelope.code && ENVIRONMENT_ACCESS_CODES.has(dataEnvelope.code) && !path.startsWith("/environments")) {
      setActiveEnvironmentId(null);
      window.dispatchEvent(new CustomEvent(ENVIRONMENT_ACCESS_LOST_EVENT));
    }
    if (dataEnvelope.code === "APP_READ_ONLY") window.dispatchEvent(new CustomEvent(READ_ONLY_REFUSED_EVENT));
    throw new ApiError(dataEnvelope.error || dataEnvelope.message || `HTTP ${response.status}`, response.status, dataEnvelope.code);
  }

  return dataEnvelope;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await apiFetch(path, options);
  const dataEnvelope = await readEnvelope<T>(response, path);

  // Support both response shapes:
  // 1) { success: true, data: ... }
  // 2) direct JSON payload without envelope
  if (Object.prototype.hasOwnProperty.call(dataEnvelope, "data")) {
    return (dataEnvelope.data as T) ?? ({} as T);
  }

  if (Object.prototype.hasOwnProperty.call(dataEnvelope, "success")) {
    return {} as T;
  }

  return dataEnvelope as T;
}

/** `onProgress` receives the bytes read so far, as they arrive. */
export async function apiRequestBlob(path: string, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (receivedBytes: number) => void } = {}): Promise<Blob> {
  const response = await apiFetch(path, { signal });
  if (!response.ok) await readEnvelope(response, path);
  if (!onProgress || !response.body) return response.blob();
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks, { type: response.headers.get("Content-Type") ?? "" });
    chunks.push(value);
    received += value.byteLength;
    onProgress(received);
  }
}

/**
 * A streaming request (e.g. Server-Sent Events): resolves with the open response once its status is OK,
 * so the caller reads `response.body`; failed responses throw like `apiRequest`.
 */
export async function apiStream(path: string, options: RequestOptions = {}): Promise<Response> {
  const response = await apiFetch(path, { ...options, headers: { Accept: "text/event-stream", ...(options.headers ?? {}) } });
  if (!response.ok) await readEnvelope(response, path);
  return response;
}

/** Reads a Server-Sent Events response to its end, one `event` + JSON `data` at a time. */
export async function readEventStream(response: Response, onEvent: (event: string, data: unknown) => void): Promise<void> {
  if (!response.body) throw new Error("Streaming is not supported by this browser.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    for (let index = buffer.indexOf("\n\n"); index >= 0; index = buffer.indexOf("\n\n")) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data !== undefined) onEvent(event, JSON.parse(data));
    }
  }
}
