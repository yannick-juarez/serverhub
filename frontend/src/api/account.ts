import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON } from "@simplewebauthn/browser";
import { apiUrl } from "../config/api";
import { apiRequest } from "./http";

export type Profile = {
  userId: string; username: string; fullName: string; title: string;
  /** The name others see: the one chosen, or else the full name, or else the username. */
  displayName: string;
  /** The display name as chosen, empty when it follows the full name. */
  chosenDisplayName: string;
  email: string; emailVerified: boolean; avatarUrl: string | null;
};
export type ProfileInput = Pick<Profile, "fullName" | "displayName" | "title" | "email">;
export type Account = Profile & { isAdmin: boolean };
export type Person = Pick<Profile, "username" | "displayName" | "title" | "avatarUrl">;
export type Session = { token: string; username: string };
/** `open`: anyone; `request`: an administrator accepts each one; `invitation`: only from an invitation link. */
export type SignUpMode = "open" | "request" | "invitation";
export type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
type Challenge<T> = { challengeId: string; options: T };

/** Address of a photo for an <img>. */
export const avatarSrc = (url: string | null | undefined): string | undefined => url ? apiUrl(url.replace(/^\/api(?=\/)/, "")) : undefined;

const post = <T>(path: string, body: unknown = {}): Promise<T> => apiRequest<T>(path, { method: "POST", body });

// ── Without a session ────────────────────────────────────────────────────────
export const getSignUpOptions = (): Promise<{ signUp: SignUpMode; passwordReset: boolean }> => apiRequest("/auth/options");
export const signIn = (username: string, password: string): Promise<Session> => post("/auth/login", { username, password });
/** `pending`: an administrator has to accept it first. `avatar` is a data URL, `invitation` the token of an invitation link. */
export const signUp = (input: ProfileInput & { password: string; avatar: string | null; invitation: string | null }): Promise<Session | { pending: true }> =>
  post("/auth/signup", input);
export const passkeySignInOptions = (): Promise<Challenge<PublicKeyCredentialRequestOptionsJSON>> => post("/auth/passkey/options");
export const passkeySignIn = (challengeId: string, response: AuthenticationResponseJSON): Promise<Session> => post("/auth/passkey", { challengeId, response });
/** In the desktop app, with the code its browser came back with. */
export const signInWithAppCode = (code: string, verifier: string): Promise<Session> => post("/auth/app", { code, verifier });
export const requestPasswordReset = (email: string): Promise<void> => post("/auth/password/forgot", { email });
export const resetPassword = (token: string, password: string): Promise<Session> => post("/auth/password/reset", { token, password });
export const verifyEmail = (token: string): Promise<{ email: string }> => post("/auth/email/verify", { token });

// ── One's own account ────────────────────────────────────────────────────────
export const getAccount = (): Promise<Account> => apiRequest("/account");
/** A new email needs the current password. */
export const updateAccount = (patch: Partial<ProfileInput> & { password?: string }): Promise<Profile> => apiRequest("/account", { method: "PATCH", body: patch });
export const saveAvatar = (image: string): Promise<Profile> => apiRequest("/account/avatar", { method: "PUT", body: { image } });
export const removeAvatar = (): Promise<Profile> => apiRequest("/account/avatar", { method: "DELETE" });
/** Ends the other sessions; this one goes on with the session returned. */
export const changePassword = (current: string, password: string): Promise<Session> => post("/account/password", { current, password });
export const endSessions = (): Promise<Session> => post("/account/sessions/end");
export const sendEmailVerification = (): Promise<{ sent: boolean }> => post("/account/email/verify");
/** In the browser: a code that signs in the desktop app that made this challenge. */
export const createAppCode = (challenge: string): Promise<{ code: string }> => post("/account/app-code", { challenge });
export const listPasskeys = (): Promise<Passkey[]> => apiRequest("/account/passkeys");
export const passkeyOptions = (): Promise<Challenge<PublicKeyCredentialCreationOptionsJSON>> => post("/account/passkeys/options");
export const addPasskey = (challengeId: string, response: RegistrationResponseJSON, name: string): Promise<Passkey[]> =>
  post("/account/passkeys", { challengeId, response, name });
export const removePasskey = (id: string): Promise<Passkey[]> => apiRequest(`/account/passkeys/${encodeURIComponent(id)}`, { method: "DELETE" });
