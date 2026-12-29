import { signInWithAppCode, type Session } from "../../api/account";
import { desktopApp } from "../desktopApp";

/**
 * Signing in to the desktop app from the browser, where passkeys and saved passwords work. The app keeps a secret and
 * sends its hash along; the browser comes back with a code (pages/OpenApp.tsx) that only works with that secret.
 */
const PENDING_KEY = "app-sign-in";

export const canUseBrowser = Boolean(desktopApp?.openInBrowser);

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** `next`: where the app goes once signed in. `invitation`: the token of an invitation link, for a new account. */
export async function continueInBrowser({ signUp = false, invitation = null, next = null }: { signUp?: boolean; invitation?: string | null; next?: string | null } = {}): Promise<void> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, next }));
  desktopApp?.openInBrowser?.(signUp ? `/signup?app=${challenge}${invitation ? `&invitation=${encodeURIComponent(invitation)}` : ""}` : `/open-app/${challenge}`);
}

/** Back in the app with the code of the browser. */
export async function finishBrowserSignIn(code: string): Promise<{ session: Session; next: string | null }> {
  const pending = sessionStorage.getItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  if (!pending) throw new Error("This sign-in was not started here: try again.");
  const { verifier, next } = JSON.parse(pending) as { verifier: string; next: string | null };
  return { session: await signInWithAppCode(code, verifier), next };
}
