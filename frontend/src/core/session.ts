import Cookies from "js-cookie";

/** Opens the session in this browser. The server also reads the cookie, to serve the platform's pages and files. */
export function saveSession(token: string, username: string): void {
  const cookie = { sameSite: "lax", secure: window.location.protocol === "https:" } as const;
  Cookies.set("token", token, cookie);
  if (username.trim()) Cookies.set("user", username.trim(), cookie);
}

/** Where the login leads when asked to: an invitation or the desktop app only, never an address someone could forge. */
export function loginReturnPath(search: string): string | null {
  const next = new URLSearchParams(search).get("next");
  return next && /^\/(invite|open-app)\/[\w-]+$/.test(next) ? next : null;
}
