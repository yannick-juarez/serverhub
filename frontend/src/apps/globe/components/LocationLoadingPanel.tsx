import { useEffect, useState } from "react";
import ProgressBar from "../../../ui/ProgressBar";
import { LOCATION_PROGRESS_DELAY_MS, type LocationProgress } from "../useLocationPoints";

/** Progress of a large location load, floating under the toolbar while its pages stream in. */
export default function LocationLoadingPanel({ progress }: { progress: LocationProgress }) {
  // Shown after a short delay, so a quick camera move over a dense area does not flash it.
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), LOCATION_PROGRESS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return <div role="status" aria-live="polite"
    className="pointer-events-auto absolute left-1/2 top-[calc(var(--globe-top,2.75rem)+0.5rem)] z-50 w-72 max-w-[calc(100%-1rem)] -translate-x-1/2 rounded-lg border border-white/10 bg-black/70 px-3 py-2.5 shadow-lg backdrop-blur-md">
    <ProgressBar label="Loading locations" size="sm" tone="neutral" value={progress.loaded} max={progress.total}
      detail={`${progress.loaded.toLocaleString("en")} / ${progress.total.toLocaleString("en")} points`} />
  </div>;
}
