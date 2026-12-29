import { useEffect, useLayoutEffect } from "react";
import { holdSplash, splashReady } from "./curtain";

/** Keeps the opening screen closed while mounted, at most `maxMs`. Goes in the loading states the visitor should not see. */
export function SplashHold({ maxMs }: { maxMs?: number }) {
  useLayoutEffect(() => {
    const release = holdSplash();
    const timer = maxMs === undefined ? undefined : window.setTimeout(release, maxMs);
    return () => { window.clearTimeout(timer); release(); };
  }, [maxMs]);
  return null;
}

/** At the root of the app: the opening screen may open, once nothing holds it. */
export function SplashReady() {
  useEffect(splashReady, []);
  return null;
}
