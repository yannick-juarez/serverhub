import { createContext, useContext } from "react";
import type { Account, Profile } from "../../api/account";

export type AccountContextValue = {
  /** Null until it is loaded. */
  account: Account | null;
  /** After a change of one's own profile: shown everywhere at once. */
  setProfile: (profile: Profile) => void;
};

export const AccountContext = createContext<AccountContextValue>({ account: null, setProfile: () => undefined });
export const useAccount = (): AccountContextValue => useContext(AccountContext);

/** Names shown instead of usernames (Messages…), as other parts of the platform read them. */
export function publishDisplayNames(names: Record<string, string>): void {
  localStorage.setItem("userDisplayNames", JSON.stringify(names));
  window.dispatchEvent(new CustomEvent("user-display-names-updated", { detail: names }));
}

export function storedDisplayNames(): Record<string, string> {
  try {
    const names: unknown = JSON.parse(localStorage.getItem("userDisplayNames") ?? "{}");
    return names && typeof names === "object" && !Array.isArray(names) ? names as Record<string, string> : {};
  } catch { return {}; }
}
