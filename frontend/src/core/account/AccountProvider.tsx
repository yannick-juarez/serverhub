import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Cookies from "js-cookie";
import { useLocation } from "react-router-dom";
import { getAccount, type Account, type Profile } from "../../api/account";
import { AccountContext, publishDisplayNames, storedDisplayNames } from "./context";

/** Who is signed in, for the whole platform. */
export default function AccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  // Read again on navigation: signing out does not reload the page.
  useLocation();
  const hasToken = Boolean(Cookies.get("token"));

  useEffect(() => {
    if (!hasToken) { setAccount(null); return; }
    let cancelled = false;
    getAccount().then((loaded) => {
      if (cancelled) return;
      setAccount(loaded);
      // The cookie names the messages one writes: always the username as the server knows it.
      if (Cookies.get("user") !== loaded.username) Cookies.set("user", loaded.username, { sameSite: "lax", secure: window.location.protocol === "https:" });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [hasToken]);

  const setProfile = useCallback((profile: Profile) => {
    setAccount((current) => current && { ...current, ...profile });
    publishDisplayNames({ ...storedDisplayNames(), [profile.username]: profile.displayName });
  }, []);

  const value = useMemo(() => ({ account, setProfile }), [account, setProfile]);
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}
