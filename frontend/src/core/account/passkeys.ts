import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser";
import { addPasskey, passkeyOptions, passkeySignIn, passkeySignInOptions, type Passkey, type Session } from "../../api/account";
import { desktopApp } from "../desktopApp";

/** The desktop app has no passkeys on macOS, which wants an app signed by an Apple developer, nor on Linux: the browser does it. */
const missingInApp = Boolean(desktopApp) && !/Windows/.test(navigator.userAgent);

/** Browsers only offer passkeys on HTTPS and localhost, and never for an IP address. */
export const passkeysAvailable = (): boolean =>
  !missingInApp && browserSupportsWebAuthn() && window.isSecureContext && !/^[\d.]+$|^\[/.test(window.location.hostname);

/** The person closed the browser's dialog, or it timed out: nothing to report. */
export const isPasskeyCancelled = (cause: unknown): boolean =>
  cause instanceof Error && (cause.name === "NotAllowedError" || cause.name === "AbortError");

export const passkeyErrorMessage = (cause: unknown): string =>
  cause instanceof WebAuthnError && cause.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" ? "This device already has a passkey for your account."
    : cause instanceof Error ? cause.message : "The passkey could not be used.";

/** "Chrome on macOS": enough to recognise the device in the list later. */
export function deviceName(agent: string = navigator.userAgent): string {
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "";
  const system = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Mac OS X/.test(agent) ? "macOS" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : "";
  return [browser, system].filter(Boolean).join(" on ") || "Passkey";
}

export async function createPasskey(): Promise<Passkey[]> {
  const { challengeId, options } = await passkeyOptions();
  return addPasskey(challengeId, await startRegistration({ optionsJSON: options }), deviceName());
}

export async function signInWithPasskey(): Promise<Session> {
  const { challengeId, options } = await passkeySignInOptions();
  return passkeySignIn(challengeId, await startAuthentication({ optionsJSON: options }));
}
