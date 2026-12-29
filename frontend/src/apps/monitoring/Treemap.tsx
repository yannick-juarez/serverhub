import { useMemo, useState } from "react";
import { formatBytes } from "./format";
import { squarify, TREEMAP_LEAVE_CHAIN_MS as LEAVE_MAX_CHAIN_MS, type TreemapItem } from "./treemap-layout";

/**
 * Smallest share of the map a block may take, whatever its real size. Without it a folder holding 0.2% of
 * the space becomes a sliver nobody can see or click. Real sizes still show in labels and the tooltip.
 */
const MIN_SHARE = 0.012;

/**
 * Domino reveal: tiles are ranked left to right (then top to bottom) and each one starts a fixed step after
 * the previous, so they pop in one by one like a chain reaction. Long chains shorten the step to stay brisk.
 */
const ENTER_STEP_MS = 36;
const ENTER_MAX_CHAIN_MS = 800;
const LEAVE_STEP_MS = 18;

type Rect = { x: number; y: number; w: number; h: number };

/** Rank of each rect in reading order for a left-to-right chain: by left edge, then by top edge. */
function chainOrder(rects: Rect[]): number[] {
  const order = rects.map((rect, index) => ({ index, x: Math.round(rect.x * 2), y: rect.y }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const rank = new Array<number>(rects.length);
  order.forEach((entry, position) => { rank[entry.index] = position; });
  return rank;
}

const chainStep = (count: number, step: number, max: number) => (count > 1 ? Math.min(step, max / (count - 1)) : 0);

const SKELETON_STEP_MS = 90;

/** Placeholder mosaic shown before a folder's first measurement; it pulses in the same diagonal wave. */
const SKELETON_VALUES = [30, 18, 12, 9, 7, 6, 5, 4, 3, 3, 2, 1];
const SKELETON_RECTS = squarify(SKELETON_VALUES);
const SKELETON_RANK = chainOrder(SKELETON_RECTS);

export function TreemapSkeleton({ className = "relative h-72" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`overflow-hidden rounded-md bg-black ${className}`}>
      {SKELETON_RECTS.map((rect, index) => (
        <span key={index} className="absolute p-px" style={{ left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%` }}>
          <span className="treemap-shimmer block h-full w-full rounded-[4px] border-t-2 border-white/10 bg-white/[0.04]"
            style={{ ["--tile-delay" as string]: `${SKELETON_RANK[index] * SKELETON_STEP_MS}ms` }} />
        </span>
      ))}
    </div>
  );
}

export default function Treemap({ items, total, onSelect, label, className = "relative h-72", activeId, onActiveChange, phase = "in", selectedIds, selectionMode = false, onToggle }: {
  items: TreemapItem[];
  total: number;
  onSelect: (id: string) => void;
  label: string;
  /** Positioning and size of the map; pass "absolute inset-0" to fill a positioned parent. */
  className?: string;
  /** Controlled hover, to keep the map and a side list in sync. */
  activeId?: string | null;
  onActiveChange?: (id: string | null) => void;
  /** "in" plays the entrance wave on mount; "out" sends the tiles away (used while the next folder loads). */
  phase?: "in" | "out";
  /** Selection: ticked tiles get a white ring. In selection mode, or with Ctrl/Cmd, a click toggles instead of opening. */
  selectedIds?: Set<string>;
  selectionMode?: boolean;
  onToggle?: (id: string) => void;
}) {
  const [localHover, setLocalHover] = useState<string | null>(null);
  const hover = activeId !== undefined ? activeId : localHover;
  const setHover = (id: string | null) => {
    setLocalHover(id);
    onActiveChange?.(id);
  };
  const visible = useMemo(() => items.filter((item) => item.value > 0), [items]);
  const rects = useMemo(() => {
    const sum = visible.reduce((acc, item) => acc + item.value, 0);
    return squarify(visible.map((item) => Math.max(item.value, sum * MIN_SHARE)));
  }, [visible]);
  const hovered = visible.find((item) => item.id === hover);
  const rank = useMemo(() => chainOrder(rects), [rects]);
  const step = phase === "out"
    ? chainStep(rects.length, LEAVE_STEP_MS, LEAVE_MAX_CHAIN_MS)
    : chainStep(rects.length, ENTER_STEP_MS, ENTER_MAX_CHAIN_MS);

  return (
    <div role="group" aria-label={label} className={`overflow-hidden rounded-md bg-black [perspective:1600px] ${className}`}>
      {/* The sheet turns as a whole, like a book page, while its tiles appear one by one on it. */}
      <div className={`absolute inset-0 [transform-style:preserve-3d] ${phase === "out" ? "treemap-sheet-out" : "treemap-sheet-in"}`}>
      {visible.map((item, index) => {
        const rect = rects[index];
        const showLabel = rect.w > 7 && rect.h > 6;
        const showSize = rect.h > 11;
        const share = total > 0 ? (item.value / total) * 100 : 0;
        const selectable = Boolean(onToggle) && item.id !== "__other";
        const clickable = item.interactive || selectable;
        const Tag = clickable ? "button" : "div";
        const active = hover === item.id;
        const selected = selectedIds?.has(item.id) ?? false;
        return (
          <Tag key={item.id} type={clickable ? "button" : undefined}
            aria-label={`${item.label}, ${formatBytes(item.value)}, ${share.toFixed(1)}%`}
            aria-pressed={selectable && (selectionMode || selected) ? selected : undefined}
            onClick={clickable ? (event: React.MouseEvent) => {
              if (selectable && (selectionMode || event.metaKey || event.ctrlKey)) onToggle?.(item.id);
              else if (item.interactive) onSelect(item.id);
            } : undefined}
            onMouseEnter={() => setHover(item.id)} onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(item.id)} onBlur={() => setHover(null)}
            className={`absolute overflow-hidden rounded-[4px] p-px text-left focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${phase === "out" ? "treemap-tile-out" : "treemap-tile-in"} ${clickable && (item.interactive || selectionMode) ? "cursor-pointer" : "cursor-default"}`}
            style={{
              left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%`,
              ["--tile-delay" as string]: `${Math.round(rank[index] * step)}ms`,
            }}>
            <span className={`flex h-full w-full flex-col justify-between rounded-[4px] border-t-2 px-2 py-1.5 transition-colors ${selected ? "ring-2 ring-inset ring-white" : ""}`}
              style={{ backgroundColor: `${item.color}${active ? "80" : "4d"}`, borderColor: item.color }}>
              {showLabel && <>
                <span className="truncate text-xs font-medium text-white">{item.label}</span>
                {showSize && <span className="truncate text-[11px] tabular-nums text-white/70">{formatBytes(item.value)}</span>}
              </>}
            </span>
          </Tag>
        );
      })}
      </div>
      {hovered && phase === "in" && (
        <p aria-live="polite" className="pointer-events-none absolute left-2 top-2 z-20 max-w-[calc(100%-1rem)] truncate rounded border border-white/10 bg-zinc-950/95 px-2 py-1 text-xs text-gray-300 shadow-lg">
          <span className="font-medium text-white">{hovered.label}</span> · {formatBytes(hovered.value)} · {total > 0 ? ((hovered.value / total) * 100).toFixed(1) : 0}%
        </p>
      )}
    </div>
  );
}
