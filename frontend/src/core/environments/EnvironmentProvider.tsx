import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Cookies from "js-cookie";
import { useLocation, useNavigate } from "react-router-dom";
import { listEnvironments, type Environment } from "../../api/environments";
import {
  ACTIVE_ENVIRONMENT_STORAGE_KEY,
  adoptLinkedEnvironment,
  ENVIRONMENT_ACCESS_LOST_EVENT,
  getActiveEnvironmentId,
  setActiveEnvironmentId,
  type EnvironmentSwitchNotice,
} from "./active";
import { environmentNeutralPath } from "./storage";
import { appAccess, canSet } from "./permissions";
import { EnvironmentContext, type EnvironmentContextValue, type EnvironmentStatus } from "./context";

const NOTICE_DURATION_MS = 4500;

function pickActive(environments: Environment[]): Environment | null {
  const storedId = getActiveEnvironmentId();
  return environments.find((environment) => environment.id === storedId) ?? environments[0] ?? null;
}

export function EnvironmentProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [status, setStatus] = useState<EnvironmentStatus>("idle");
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => { adoptLinkedEnvironment(); return getActiveEnvironmentId(); });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<EnvironmentSwitchNotice | null>(null);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  // Kept in a ref: navigate changes with each URL, and the context value must not.
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  /** The open URL may point to something of the environment being left: stay in the app, at its root. */
  const leaveEnvironmentUrl = useCallback(() => {
    const { pathname, search, hash } = window.location;
    const next = environmentNeutralPath(pathname);
    if (pathname + search + hash !== next) navigateRef.current(next, { replace: true });
  }, []);

  const refresh = useCallback(async (): Promise<Environment[]> => {
    setStatus((current) => (current === "ready" ? current : "loading"));
    try {
      const list = await listEnvironments();
      const next = pickActive(list);
      setActiveEnvironmentId(next?.id ?? null);
      if (activeIdRef.current && activeIdRef.current !== next?.id) leaveEnvironmentUrl();
      activeIdRef.current = next?.id ?? null;
      setEnvironments(list);
      setActiveId(next?.id ?? null);
      setError(null);
      setStatus("ready");
      return list;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load environments.");
      setStatus("error");
      return [];
    }
  }, [leaveEnvironmentUrl]);

  const activateEnvironment = useCallback((environment: Environment) => {
    setActiveEnvironmentId(environment.id);
    if (activeIdRef.current && activeIdRef.current !== environment.id) leaveEnvironmentUrl();
    activeIdRef.current = environment.id;
    setEnvironments((current) => (
      current.some((item) => item.id === environment.id)
        ? current.map((item) => item.id === environment.id ? environment : item)
        : [...current, environment]
    ));
    setActiveId(environment.id);
    setNotice({ name: environment.name, color: environment.color });
  }, [leaveEnvironmentUrl]);

  // Load once a session token exists (also right after login, which navigates without reloading).
  const hasToken = Boolean(Cookies.get("token"));
  useEffect(() => {
    if (hasToken && status === "idle") void refresh();
    if (!hasToken && status !== "idle") {
      setStatus("idle");
      setEnvironments([]);
    }
  }, [hasToken, location.pathname, refresh, status]);

  const switchEnvironment = useCallback((id: string) => {
    const target = environments.find((environment) => environment.id === id);
    if (!target || id === activeIdRef.current) return;
    activateEnvironment(target);
  }, [activateEnvironment, environments]);

  // Another tab switched environment: remount this tab's active route in the new context.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== ACTIVE_ENVIRONMENT_STORAGE_KEY || !event.newValue || event.newValue === activeIdRef.current) return;
      const target = environments.find((environment) => environment.id === event.newValue);
      if (target) {
        activateEnvironment(target);
        return;
      }
      leaveEnvironmentUrl();
      activeIdRef.current = event.newValue;
      setActiveId(event.newValue);
      setStatus("loading");
      void refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [activateEnvironment, environments, leaveEnvironmentUrl, refresh]);

  // The active environment was deleted or access was revoked while browsing.
  useEffect(() => {
    const onAccessLost = async () => {
      setStatus("loading");
      const list = await refresh();
      const fallback = pickActive(list);
      if (fallback) setNotice({ name: fallback.name, color: fallback.color });
    };
    window.addEventListener(ENVIRONMENT_ACCESS_LOST_EVENT, onAccessLost);
    return () => window.removeEventListener(ENVIRONMENT_ACCESS_LOST_EVENT, onAccessLost);
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const active = useMemo(
    () => environments.find((environment) => environment.id === activeId) ?? null,
    [activeId, environments],
  );

  const value = useMemo<EnvironmentContextValue>(() => ({
    status,
    error,
    environments,
    active,
    refresh,
    switchEnvironment,
    activateEnvironment,
    isAppEnabled: (appId) => appAccess(active, appId) !== "none",
    appAccess: (appId) => appAccess(active, appId),
    canSet: (area) => canSet(active, area),
  }), [active, activateEnvironment, environments, error, refresh, status, switchEnvironment]);

  return (
    <EnvironmentContext.Provider value={value}>
      {children}
      {notice ? (
        <div className="fixed bottom-6 left-1/2 z-[1500] -translate-x-1/2" role="status">
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="flex items-center gap-3 rounded-xl border border-white/15 bg-black/80 px-4 py-3 text-sm text-white shadow-2xl backdrop-blur-md"
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: notice.color }} />
            <span>
              You are now in <strong>{notice.name}</strong>. The displayed data belongs to this environment.
            </span>
          </button>
        </div>
      ) : null}
    </EnvironmentContext.Provider>
  );
}
