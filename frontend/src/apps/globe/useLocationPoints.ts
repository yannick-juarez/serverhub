import { useEffect, useRef, useState } from "react";
import { fetchGraphLocations, type GraphLocationSource, type LocationPage, type Row } from "../../api/graphs";
import { useToaster } from "../../ui/toaster-context";

/** Largest page the server serves: fewer round trips, fewer re-renders. */
const PAGE_SIZE = 1000;
/** Points loaded per source, by default and with "show more": past it the source stops loading. */
export const LOCATION_POINT_LIMIT = 20_000;
export const LOCATION_POINT_LIMIT_MORE = 200_000;
/** Loads faster than this show no progress, so they do not flash it. */
export const LOCATION_PROGRESS_DELAY_MS = 300;
/** Above this many points a load shows a progress panel instead of a toast. */
export const LOCATION_PROGRESS_PANEL_MIN = 5000;
/** Past PANEL_MIN points, the globe and the timeline take the new ones in at most this often: each time costs as much as all those loaded. */
const LARGE_FLUSH_MS = 750;
const TOAST_ID = "globe-location-points";

/** Stable identity of a location row: its unique key, or else its position and label; with its start when dated (one place, several dates). */
export const locationRowKey = (row: Row): string => typeof row.start === "string" && row.start ? `${placeKey(row)}@${row.start}` : placeKey(row);
const placeKey = (row: Row): string =>
  row.key !== undefined && row.key !== null && row.key !== "" ? `k:${String(row.key)}` : `p:${String(row.latitude)},${String(row.longitude)},${String(row.label ?? "")}`;

/**
 * Loads every page of a source, in order, from `from`. `publish` returning `false` stops before the next page;
 * a cancelled signal stops too and never publishes a stale page.
 */
export async function loadLocationPoints(source: GraphLocationSource, signal: AbortSignal,
  publish: (page: LocationPage, first: boolean) => unknown, from = 0, query = ""): Promise<void> {
  let offset: number | null = from;
  while (offset !== null && !signal.aborted) {
    const page = await fetchGraphLocations(source.graphId, source.nodeId, { offset, limit: PAGE_SIZE, signal, ...(query ? { query } : {}) });
    if (signal.aborted) return;
    if (publish(page, offset === from) === false) return;
    offset = page.nextOffset;
  }
}

type SourceState = {
  rows: Row[];
  keys: Set<string>;
  /** Every point up to the limit is loaded: nothing left to fetch. */
  complete: boolean;
  /** Where a load interrupted (hidden source, refresh) resumes. */
  resume: number;
  /** Points the source holds, as the server last said. */
  total: number;
};

export type LocationProgress = { loading: boolean; loaded: number; total: number };

const describeProgress = ({ loaded, total }: LocationProgress) => total ? `${loaded.toLocaleString()} / ${total.toLocaleString()} points` : undefined;

const cappedWarning = (total: number, limit: number) => limit < LOCATION_POINT_LIMIT_MORE
  ? `Only the first ${limit.toLocaleString("en")} of ${total.toLocaleString("en")} points are shown: turn on "Show more" in Locations to load up to ${LOCATION_POINT_LIMIT_MORE.toLocaleString("en")}.`
  : `Only the first ${limit.toLocaleString("en")} of ${total.toLocaleString("en")} points are shown (the maximum).`;

/**
 * Loads the points of the visible sources whole, page by page, once: the globe then shows the
 * same points wherever the camera goes. Each source stops at the point limit.
 */
export function useLocationPoints(sources: GraphLocationSource[], visible: string[], showMore = false, query = "") {
  const toaster = useToaster();
  const [points, setPoints] = useState<Record<string, Row[]>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [warnings, setWarnings] = useState<Record<string, string[]>>({});
  const [progress, setProgress] = useState<LocationProgress>({ loading: false, loaded: 0, total: 0 });
  const store = useRef(new Map<string, SourceState>());

  // A refreshed source list may carry new data, and another limit changes what is loaded: start over.
  useEffect(() => { store.current.clear(); }, [sources, showMore]);
  // A search typed in Globe runs the searchable graphs again; the other sources keep their points.
  useEffect(() => { for (const source of sources) if (source.search) store.current.delete(`${source.graphId}:${source.nodeId}`); }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const limit = showMore ? LOCATION_POINT_LIMIT_MORE : LOCATION_POINT_LIMIT;
    setPoints((previous) => Object.keys(previous).every((key) => visible.includes(key)) ? previous
      : Object.fromEntries(Object.entries(previous).filter(([key]) => visible.includes(key))));
    setMessages((previous) => Object.keys(previous).every((key) => visible.includes(key)) ? previous
      : Object.fromEntries(Object.entries(previous).filter(([key]) => visible.includes(key))));

    const controller = new AbortController();
    const counts = new Map<string, { loaded: number; total: number }>();
    const changed = new Set<string>();
    let frame = 0;
    let timer = 0;
    let flushedAt = 0;
    // One React update per frame, however many pages arrived meanwhile.
    const flush = () => {
      frame = 0;
      window.clearTimeout(timer);
      timer = 0;
      if (controller.signal.aborted) return;
      flushedAt = performance.now();
      if (changed.size) {
        const keys = [...changed];
        changed.clear();
        setPoints((previous) => ({ ...previous, ...Object.fromEntries(keys.map((key) => [key, store.current.get(key)?.rows ?? []])) }));
      }
      const totals = [...counts.values()];
      setProgress({ loading: true, loaded: totals.reduce((sum, item) => sum + item.loaded, 0), total: totals.reduce((sum, item) => sum + item.total, 0) });
    };
    const schedule = () => {
      if (frame || timer) return;
      const loaded = [...counts.values()].reduce((sum, item) => sum + item.loaded, 0);
      const wait = loaded > LOCATION_PROGRESS_PANEL_MIN ? flushedAt + LARGE_FLUSH_MS - performance.now() : 0;
      if (wait > 0) timer = window.setTimeout(flush, wait); else frame = requestAnimationFrame(flush);
    };

    const load = async (source: GraphLocationSource, key: string): Promise<void> => {
      let state = store.current.get(key);
      if (!state) {
        state = { rows: [], keys: new Set(), complete: false, resume: 0, total: 0 };
        store.current.set(key, state);
        // A fresh load replaces what an earlier one showed (another limit, refreshed sources).
        changed.add(key);
      }
      const current = state;
      if (current.total) counts.set(key, { loaded: current.rows.length, total: Math.min(current.total, limit) });
      await loadLocationPoints(source, controller.signal, (page, first) => {
        current.total = page.total;
        for (const row of page.rows) {
          if (current.rows.length >= limit) break;
          const id = locationRowKey(row);
          if (current.keys.has(id)) continue;
          current.keys.add(id);
          current.rows.push(row);
        }
        current.rows = current.rows.slice();
        changed.add(key);
        counts.set(key, { loaded: current.rows.length, total: Math.min(page.total, limit) });
        if (first) {
          setMessages((previous) => previous[key] ? { ...previous, [key]: "" } : previous);
          setWarnings((previous) => ({ ...previous, [key]: page.total > limit ? [...page.warnings, cappedWarning(page.total, limit)] : page.warnings }));
        }
        current.resume = page.nextOffset ?? current.resume;
        if (page.nextOffset === null || current.rows.length >= limit) current.complete = true;
        schedule();
        return !current.complete;
      }, current.resume, source.search ? query : "");
    };

    const jobs = sources
      .map((source) => [source, `${source.graphId}:${source.nodeId}`] as const)
      .filter(([, key]) => visible.includes(key) && !store.current.get(key)?.complete)
      .map(([source, key]) => load(source, key).catch((error: unknown) => {
        if (!controller.signal.aborted) setMessages((previous) => ({ ...previous, [key]: error instanceof Error ? error.message : "Unable to load locations." }));
      }));
    if (jobs.length) {
      setProgress({ loading: true, loaded: 0, total: 0 });
      void Promise.all(jobs).then(() => {
        if (controller.signal.aborted) return;
        cancelAnimationFrame(frame);
        flush();
        setProgress((previous) => ({ ...previous, loading: false }));
      });
    } else if (changed.size) schedule();
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      setProgress((previous) => previous.loading ? { ...previous, loading: false } : previous);
    };
  }, [sources, visible, showMore, query]);

  // A loading toast while points stream in, after a short delay so quick loads stay silent.
  // Large loads get a progress panel instead (rendered by the page): the toast steps aside.
  const large = progress.loading && progress.total > LOCATION_PROGRESS_PANEL_MIN;
  const shown = useRef(false);
  const latest = useRef(progress);
  useEffect(() => {
    latest.current = progress;
    if (shown.current) toaster.update(TOAST_ID, { description: describeProgress(progress) });
  }, [progress, toaster]);
  useEffect(() => {
    if (!progress.loading || large) return;
    const timer = window.setTimeout(() => {
      shown.current = true;
      toaster.loading("Loading locations", { id: TOAST_ID, description: describeProgress(latest.current) });
    }, LOCATION_PROGRESS_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      if (shown.current) { toaster.dismiss(TOAST_ID); shown.current = false; }
    };
  }, [progress.loading, large, toaster]);

  return { points, messages, warnings, progress, large };
}
