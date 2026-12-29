import type { ReactNode } from "react";
import { HiOutlineChevronRight } from "react-icons/hi2";

/**
 * A headline figure: label, big value, a detail line and an optional trend (a Sparkline) underneath.
 * Clickable when it leads somewhere or filters; `active` marks the filter as applied.
 * `compact`: tighter tile, the trend runs edge to edge along the bottom and rises slightly under the text.
 * `expanded` (compact, clickable): the tile opens more tiles; a chevron on its right says so, turned back once open.
 * Such a tile is highlighted only while open (`active`), not on hover: only its chevron reacts.
 */
export default function StatTile({ label, value, detail, trend, onClick, active = false, actionLabel, compact = false, expanded, className = "" }: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  trend?: ReactNode;
  onClick?: () => void;
  active?: boolean;
  actionLabel?: string;
  compact?: boolean;
  expanded?: boolean;
  className?: string;
}) {
  const body = compact ? <>
    <span className={`pointer-events-none relative z-[1] block min-w-0 flex-1 ${onClick && expanded !== undefined ? "pr-7" : ""}`}>
      <span className="flex items-center gap-1 text-xs font-medium text-gray-400">
        <span className="truncate">{label}</span>
        {onClick && expanded === undefined && <HiOutlineChevronRight aria-hidden="true" className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" />}
      </span>
      <span className="mt-1 block truncate text-[1.75rem] font-semibold leading-none tabular-nums tracking-tight text-white">{value}</span>
      {detail ? <span className="mt-1.5 block truncate text-xs text-gray-400">{detail}</span> : null}
    </span>
    {onClick && expanded !== undefined && <span aria-hidden="true"
      className="pointer-events-none absolute right-2.5 top-2.5 z-[2] flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-black text-gray-300 transition group-hover:border-white/30 group-hover:text-white">
      <HiOutlineChevronRight className={`h-3.5 w-3.5 transition-transform duration-300 ${expanded ? "rotate-180" : ""}`} />
    </span>}
    {trend && <span className="-mx-3.5 -mb-px -mt-3 block">{trend}</span>}
  </> : <>
    <span className="flex items-center gap-1 text-xs font-medium text-gray-400">
      <span className="truncate">{label}</span>
      {onClick && <HiOutlineChevronRight aria-hidden="true" className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" />}
    </span>
    <span className="block min-w-0">
      <span className="block truncate text-3xl font-semibold tabular-nums tracking-tight text-white">{value}</span>
      {detail ? <span className="mt-0.5 block truncate text-xs text-gray-400">{detail}</span> : null}
    </span>
    {trend}
  </>;
  const layout = compact ? `relative overflow-hidden px-3.5 pt-3 ${trend ? "" : "pb-3"}` : "gap-3 p-4";
  const frame = `group flex min-w-0 flex-col ${layout} rounded-lg border text-left ${active ? "border-white/40 bg-white/[0.06]" : "border-white/10 bg-black"} ${className}`;
  if (!onClick) return <div className={frame}>{body}</div>;
  return <button type="button" onClick={onClick} aria-pressed={expanded === undefined ? active : undefined} aria-expanded={expanded} title={actionLabel}
    className={`${frame} transition ${expanded === undefined ? "hover:border-white/30 hover:bg-white/[0.03]" : ""} focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300`}>{body}</button>;
}
