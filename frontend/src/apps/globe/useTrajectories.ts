import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchGraphTrajectories, fetchGraphTrajectorySources, type GraphTrajectorySource, type TrajectoryRow } from "../../api/graphs";
import { environmentStorage } from "../../core/environments/storage";
import { trajectorySourceKey, type TrajectoryItem } from "./trajectories";

const STORAGE_KEY = "globeVisibleTrajectorySources";

/** The Trajectories outputs of the graphs, which ones Globe shows (remembered per environment), and their trajectories. */
export function useTrajectories(enabled: boolean) {
  const [sources, setSources] = useState<GraphTrajectorySource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<Record<string, TrajectoryRow[]>>({});
  /** What went wrong, or was left out, by source. */
  const [notices, setNotices] = useState<Record<string, string[]>>({});
  const [visible, setVisible] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(environmentStorage.getItem(STORAGE_KEY) ?? "[]");
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
    } catch { return []; }
  });
  useEffect(() => { environmentStorage.setItem(STORAGE_KEY, JSON.stringify(visible)); }, [visible]);

  const request = useRef(0);
  const load = useCallback(() => {
    if (!enabled) return;
    const current = ++request.current;
    setLoading(true);
    fetchGraphTrajectorySources().then((found) => {
      if (current !== request.current) return;
      setSources((previous) => JSON.stringify(previous) === JSON.stringify(found) ? previous : found);
      setError("");
    }).catch((reason: unknown) => {
      if (current === request.current) setError(reason instanceof Error ? reason.message : "Unable to load trajectories.");
    }).finally(() => { if (current === request.current) setLoading(false); });
  }, [enabled]);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { request.current++; };
  }, [load]);

  // Read again each time what is shown changes: the graph may have changed too (the server shares recent runs).
  useEffect(() => {
    const controller = new AbortController();
    for (const source of sources) {
      const key = trajectorySourceKey(source);
      if (!visible.includes(key)) continue;
      fetchGraphTrajectories(source.graphId, source.nodeId, controller.signal).then((page) => {
        if (controller.signal.aborted) return;
        const loaded = page.rows.map((row) => row.model ? { ...row, modelUrl: page.models[row.model] } : row);
        setRows((previous) => JSON.stringify(previous[key]) === JSON.stringify(loaded) ? previous : { ...previous, [key]: loaded });
        setNotices((previous) => ({ ...previous, [key]: page.warnings }));
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) setNotices((previous) => ({ ...previous, [key]: [reason instanceof Error ? reason.message : "Unable to load these trajectories."] }));
      });
    }
    return () => controller.abort();
  }, [sources, visible]);

  const shown = useMemo(() => sources.filter((source) => visible.includes(trajectorySourceKey(source))), [sources, visible]);
  const items = useMemo<TrajectoryItem[]>(() => shown.flatMap((source) => {
    const key = trajectorySourceKey(source);
    return (rows[key] ?? []).map((row) => ({ id: `${key}|${row.key}`, row }));
  }), [shown, rows]);
  const messages = useMemo(() => shown.flatMap((source) => (notices[trajectorySourceKey(source)] ?? []).map((message) => `${source.name}: ${message}`)), [shown, notices]);
  return { sources, loading, error, visible, setVisible, load, items, messages };
}
