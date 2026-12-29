import { useEffect, useState } from "react";
import type { AppManifest } from "../apps/types";
import LoadingView from "../ui/LoadingView";
import { SplashHold } from "../splash/Splash";

/** A heavy app: past this, the opening screen gives way to this one, which tells what is going on. */
const SPLASH_MAX_MS = 4000;

type ResourceCounts = { scripts: number; styles: number; assets: number };

export default function AppLoading({ app }: { app: AppManifest }) {
  const [resources, setResources] = useState<ResourceCounts>({ scripts: 0, styles: 0, assets: 0 });

  useEffect(() => {
    if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("resource")) return;

    const startedAt = performance.now();
    const observer = new PerformanceObserver((list) => {
      const counts: ResourceCounts = { scripts: 0, styles: 0, assets: 0 };

      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (entry.responseEnd < startedAt) continue;
        const path = entry.name.split(/[?#]/, 1)[0].toLowerCase();
        if (entry.initiatorType === "script" || (entry.initiatorType === "link" && /\.(?:m?js)$/.test(path))) {
          counts.scripts++;
        } else if (entry.initiatorType === "link" && /\.css$/.test(path)) {
          counts.styles++;
        } else if (entry.initiatorType === "img" || (["css", "link"].includes(entry.initiatorType) && /\.(?:woff2?|ttf|otf|png|jpe?g|gif|webp|svg|avif)$/.test(path))) {
          counts.assets++;
        }
      }

      if (counts.scripts || counts.styles || counts.assets) {
        setResources((previous) => ({
          scripts: previous.scripts + counts.scripts,
          styles: previous.styles + counts.styles,
          assets: previous.assets + counts.assets,
        }));
      }
    });

    observer.observe({ type: "resource", buffered: true });
    return () => observer.disconnect();
  }, []);

  return (
    <LoadingView app={app} title={app.label} step="Loading app code..." immediate>
      <SplashHold maxMs={SPLASH_MAX_MS} />
      {(resources.scripts > 0 || resources.styles > 0 || resources.assets > 0) && (
        <div className="text-center text-[0.625rem] leading-relaxed text-white/35">
          <div>Requests completed while waiting</div>
          <div>
            {[
              resources.scripts > 0 && `${resources.scripts} ${resources.scripts === 1 ? "script" : "scripts"}`,
              resources.styles > 0 && `${resources.styles} ${resources.styles === 1 ? "style" : "styles"}`,
              resources.assets > 0 && `${resources.assets} ${resources.assets === 1 ? "asset" : "assets"}`,
            ].filter(Boolean).join(" · ")}
          </div>
        </div>
      )}
    </LoadingView>
  );
}
