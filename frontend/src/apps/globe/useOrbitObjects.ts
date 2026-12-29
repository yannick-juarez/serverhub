import { useEffect, useRef, useState } from "react";
import { fetchGraphOrbits, type GraphOrbitSource, type OrbitRow } from "../../api/graphs";
import { orbitSourceKey } from "./orbits";

/** Largest page the server serves. */
const PAGE_SIZE = 5000;
/** Objects loaded per source at most: the whole public catalogue (on orbit) is about 30,000. */
export const ORBIT_OBJECT_LIMIT = 60_000;

export type OrbitLoad = { loading: boolean; loaded: number; total: number };

/**
 * Loads every object of the visible Orbits sources, page by page, once per source (until the source list is
 * refreshed). Hidden sources keep what they loaded; a cancelled load never publishes a stale page.
 */
export function useOrbitObjects(sources: GraphOrbitSource[], visible: string[]) {
  const [objects, setObjects] = useState<Record<string, OrbitRow[]>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [warnings, setWarnings] = useState<Record<string, string[]>>({});
  const [load, setLoad] = useState<OrbitLoad>({ loading: false, loaded: 0, total: 0 });
  const complete = useRef(new Map<string, OrbitRow[]>());

  // A refreshed source list may carry new data (the graph changed, or its HTTP cache refreshed).
  useEffect(() => { complete.current.clear(); }, [sources]);

  useEffect(() => {
    const controller = new AbortController();
    const wanted = sources.filter((source) => visible.includes(orbitSourceKey(source)));
    setObjects((previous) => {
      const next: Record<string, OrbitRow[]> = {};
      for (const source of wanted) {
        const key = orbitSourceKey(source);
        const rows = complete.current.get(key) ?? previous[key];
        if (rows) next[key] = rows;
      }
      return next;
    });
    const pending = wanted.filter((source) => !complete.current.has(orbitSourceKey(source)));
    if (!pending.length) { setLoad((previous) => previous.loading ? { ...previous, loading: false } : previous); return; }

    const counts = new Map<string, { loaded: number; total: number }>();
    const report = () => {
      const all = [...counts.values()];
      setLoad({ loading: true, loaded: all.reduce((sum, item) => sum + item.loaded, 0), total: all.reduce((sum, item) => sum + item.total, 0) });
    };
    setLoad({ loading: true, loaded: 0, total: 0 });
    void Promise.all(pending.map(async (source) => {
      const key = orbitSourceKey(source);
      const rows: OrbitRow[] = [];
      try {
        let offset: number | null = 0;
        while (offset !== null && rows.length < ORBIT_OBJECT_LIMIT) {
          const page = await fetchGraphOrbits(source.graphId, source.nodeId, { offset, limit: PAGE_SIZE, signal: controller.signal });
          if (controller.signal.aborted) return;
          for (const row of page.rows) if (row.model) row.modelUrl = page.models[row.model];
          rows.push(...page.rows.slice(0, ORBIT_OBJECT_LIMIT - rows.length));
          if (offset === 0) {
            setMessages((previous) => previous[key] ? { ...previous, [key]: "" } : previous);
            setWarnings((previous) => ({
              ...previous,
              [key]: page.total > ORBIT_OBJECT_LIMIT ? [...page.warnings, `Only the first ${ORBIT_OBJECT_LIMIT.toLocaleString("en")} of ${page.total.toLocaleString("en")} objects are shown.`] : page.warnings,
            }));
          }
          counts.set(key, { loaded: rows.length, total: Math.min(page.total, ORBIT_OBJECT_LIMIT) });
          report();
          offset = page.nextOffset;
        }
        complete.current.set(key, rows);
        setObjects((previous) => ({ ...previous, [key]: rows }));
      } catch (error) {
        if (controller.signal.aborted) return;
        setMessages((previous) => ({ ...previous, [key]: error instanceof Error ? error.message : "Unable to load objects in orbit." }));
      }
    })).then(() => {
      if (!controller.signal.aborted) setLoad((previous) => ({ ...previous, loading: false }));
    });
    return () => {
      controller.abort();
      setLoad((previous) => previous.loading ? { ...previous, loading: false } : previous);
    };
  }, [sources, visible]);

  return { objects, messages, warnings, load };
}
