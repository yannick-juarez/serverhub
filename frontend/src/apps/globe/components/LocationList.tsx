import { useEffect, useMemo, useRef, useState } from "react";
import { LuMapPin } from "react-icons/lu";
import { fetchGraphLocations, type GraphLocationSource, type LocationPage, type Row } from "../../../api/graphs";
import { FIRST_ROWS, MORE_ROWS } from "./list-page";

/** The locations of an output, asked page by page. */
export default function LocationList({ source, sourceKey, search, query, onTotal, onFocus }: {
  source: GraphLocationSource; sourceKey: string;
  search: string;
  /** What a searchable graph was searched for. */
  query: string;
  /** How many match the search; null when the list goes away. Stable. */
  onTotal: (key: string, total: number | null) => void;
  onFocus: (row: Row) => void;
}) {
  const [page, setPage] = useState<LocationPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const more = useRef<AbortController | null>(null);
  const { graphId, nodeId } = source;
  const graphQuery = source.search && query ? query : undefined;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    // Typing: one request once it pauses.
    const timer = window.setTimeout(() => {
      fetchGraphLocations(graphId, nodeId, { limit: FIRST_ROWS, search, query: graphQuery, signal: controller.signal }).then((found) => {
        if (controller.signal.aborted) return;
        setPage(found);
        onTotal(sourceKey, found.total);
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) { setPage(null); setError(reason instanceof Error ? reason.message : "Unable to list the locations."); }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, search ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); more.current?.abort(); };
  }, [graphId, nodeId, sourceKey, search, graphQuery, onTotal]);
  useEffect(() => () => onTotal(sourceKey, null), [onTotal, sourceKey]);
  const loadMore = () => {
    if (!page || page.nextOffset === null) return;
    const controller = new AbortController();
    more.current = controller;
    setLoading(true);
    setError("");
    fetchGraphLocations(graphId, nodeId, { offset: page.nextOffset, limit: MORE_ROWS, search, query: graphQuery, signal: controller.signal }).then((next) => {
      if (!controller.signal.aborted) setPage({ ...next, rows: [...page.rows, ...next.rows] });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Unable to list the locations.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
  };

  const focus = useRef(onFocus);
  useEffect(() => { focus.current = onFocus; });
  // The page renders at every frame while the timeline plays: the list only when its rows change.
  const rows = useMemo(() => page?.rows.map((row, index) => <button type="button" key={index} onClick={() => focus.current(row)}
    disabled={typeof row.latitude !== "number" || typeof row.longitude !== "number"}
    className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-blue-400/10 disabled:opacity-40">
    <LuMapPin className="shrink-0 text-xs text-blue-400" />
    <span className="min-w-0 flex-1 truncate text-xs" title={String(row.label ?? "")}>{String(row.label ?? "")}</span>
    <span className="shrink-0 text-[11px] tabular-nums text-gray-400">{typeof row.start === "string" && row.start
      ? new Date(row.start).toLocaleString([], { day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" })
      : typeof row.latitude === "number" && typeof row.longitude === "number" ? `${row.latitude.toFixed(3)}, ${row.longitude.toFixed(3)}` : "no position"}</span>
  </button>), [page]);
  return <div>
    {error && <p role="alert" className="text-[11px] text-amber-300">{error}</p>}
    {!page && loading && <p role="status" className="text-[11px] text-gray-400">Loading…</p>}
    {page?.rows.length === 0 && <p className="text-[11px] text-gray-400">{search ? "No location matches." : "No location."}</p>}
    {rows}
    {page && page.nextOffset !== null && <button type="button" disabled={loading} onClick={loadMore} className="w-full py-1 text-xs text-blue-300 hover:text-blue-100 disabled:opacity-40">
      Show {Math.min(MORE_ROWS, page.total - page.rows.length).toLocaleString("en")} more</button>}
  </div>;
}
