import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import Cookies from "js-cookie";
import { useEnvironments } from "../environments/context";
import { CopilotContext } from "./context";

const CopilotPanel = lazy(() => import("./CopilotPanel"));

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

/**
 * The AI Copilot, opened from the dock (or Ctrl+. / ⌘.) on top of any app. It stays mounted once opened, so a
 * conversation and an answer being streamed survive navigation and closing the panel. It starts afresh in another environment, which has its own.
 */
export default function CopilotProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const { status, active, isAppEnabled, canSet } = useEnvironments();
  const { pathname } = useLocation();
  const available = Boolean(Cookies.get("token")) && status === "ready" && Boolean(active) && isAppEnabled("copilot") && !pathname.startsWith("/login");

  const setOpenState = useCallback((next: boolean) => {
    if (next) setMounted(true);
    setOpen(next);
  }, []);
  const toggle = useCallback(() => setOpenState(!open), [open, setOpenState]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!available || event.key !== "." || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      // Inside the Copilot composer the shortcut still closes it; elsewhere, typing is left alone.
      if (isTyping(event.target) && !(event.target as HTMLElement).closest("[data-copilot]")) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available, toggle]);

  const value = useMemo(() => ({ open: open && available, setOpen: setOpenState, toggle }), [open, available, setOpenState, toggle]);

  return <CopilotContext.Provider value={value}>
    {children}
    {available && mounted && <Suspense fallback={null}>
      <CopilotPanel key={active?.id} open={open} onClose={() => setOpen(false)} canManage={canSet("sources")} />
    </Suspense>}
  </CopilotContext.Provider>;
}
