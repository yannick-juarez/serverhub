import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchGraphTracks, fetchGraphTrackSources, type GraphTrackSource, type TrackPage, type TrailPoint } from "../../api/graphs";
import { environmentStorage } from "../../core/environments/storage";
import { extendTrails, trackSourceKey, type TrackItem } from "./tracks";

const STORAGE_KEY = "globeVisibleTrackSources";

/** The Moving objects outputs of the graphs, and which ones Globe shows (remembered per environment). */
export function useTrackSources(enabled: boolean) {
  const [sources, setSources] = useState<GraphTrackSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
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
    fetchGraphTrackSources().then((found) => {
      if (current !== request.current) return;
      setSources((previous) => JSON.stringify(previous) === JSON.stringify(found) ? previous : found);
      setError("");
    }).catch((reason: unknown) => {
      if (current === request.current) setError(reason instanceof Error ? reason.message : "Unable to load moving objects.");
    }).finally(() => { if (current === request.current) setLoading(false); });
  }, [enabled]);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { request.current++; };
  }, [load]);
  return { sources, loading, error, visible, setVisible, load };
}

type TrackState = { page: TrackPage; trails: Record<string, TrailPoint[]>; /** The search these rows answer. */ query: string; clockOffset: number };

/**
 * Asks each visible source for its objects again at the pace its output sets, while the page is on screen. A failed
 * refresh keeps the last positions and tells why. `query`, typed in the search bar, goes to the searchable graphs.
 */
export function useTracks(sources: GraphTrackSource[], visible: string[], query: string) {
  const [states, setStates] = useState<Record<string, TrackState>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<Record<string, boolean>>({});
  // One loop per source and search: another source shown or hidden does not restart the others.
  const loops = useRef(new Map<string, { signature: string; stop: () => void }>());

  useEffect(() => {
    const wanted = new Map(sources.filter((source) => visible.includes(trackSourceKey(source))).map((source) => [trackSourceKey(source), source]));
    const keep = <T,>(previous: Record<string, T>) => Object.keys(previous).every((key) => wanted.has(key)) ? previous
      : Object.fromEntries(Object.entries(previous).filter(([key]) => wanted.has(key)));
    for (const [key, loop] of loops.current) if (!wanted.has(key)) { loop.stop(); loops.current.delete(key); }
    setStates(keep); setMessages(keep); setLoading(keep);
    for (const [key, source] of wanted) {
      const asked = source.search ? query : "";
      const running = loops.current.get(key);
      if (running?.signature === asked) continue;
      running?.stop();
      loops.current.set(key, { signature: asked, stop: poll(source, asked, {
        onStart: () => setLoading((previous) => ({ ...previous, [key]: true })),
        onPage: (page) => {
          setStates((previous) => ({ ...previous, [key]: { page, query: asked, trails: extendTrails(previous[key]?.trails ?? {}, page), clockOffset: Date.now() - page.now } }));
          setMessages((previous) => previous[key] ? { ...previous, [key]: "" } : previous);
        },
        onError: (message) => setMessages((previous) => ({ ...previous, [key]: message })),
        onEnd: () => setLoading((previous) => ({ ...previous, [key]: false })),
      }) });
    }
  }, [sources, visible, query]);
  useEffect(() => {
    const running = loops.current;
    return () => { for (const loop of running.values()) loop.stop(); running.clear(); };
  }, []);

  const items = useMemo<TrackItem[]>(() => Object.entries(states).flatMap(([key, { page, clockOffset }]) =>
    page.rows.map((row) => ({ id: `${key}|${row.key}`, row, symbol: page.symbol, clockOffset }))), [states]);
  const trails = useMemo(() => new Map<string, TrailPoint[]>(Object.entries(states).flatMap(([key, state]) =>
    Object.entries(state.trails).map(([track, points]) => [`${key}|${track}`, points] as const))), [states]);
  return { states, items, trails, messages, loading };
}

function poll(source: GraphTrackSource, query: string, on: { onStart: () => void; onPage: (page: TrackPage) => void; onError: (message: string) => void; onEnd: () => void }): () => void {
  const controller = new AbortController();
  let timer = 0;
  let interval = 20_000;
  let lastAt = 0;
  let busy = false;
  const refresh = async () => {
    window.clearTimeout(timer);
    if (busy || controller.signal.aborted) return;
    busy = true;
    on.onStart();
    try {
      // The trails the server remembers fill what this page missed: at the start, or while it was hidden.
      const page = await fetchGraphTracks(source.graphId, source.nodeId, { query, trails: Date.now() - lastAt > interval * 3, signal: controller.signal });
      if (controller.signal.aborted) return;
      interval = page.refreshSeconds * 1000;
      lastAt = Date.now();
      on.onPage(page);
    } catch (error) {
      if (!controller.signal.aborted) on.onError(error instanceof Error ? error.message : "Unable to load moving objects.");
    } finally {
      busy = false;
      if (!controller.signal.aborted) {
        on.onEnd();
        if (!document.hidden) timer = window.setTimeout(() => { void refresh(); }, interval);
      }
    }
  };
  const onVisibility = () => {
    window.clearTimeout(timer);
    if (!document.hidden) timer = window.setTimeout(() => { void refresh(); }, Math.max(0, lastAt + interval - Date.now()));
  };
  document.addEventListener("visibilitychange", onVisibility);
  void refresh();
  return () => { controller.abort(); window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibility); };
}
