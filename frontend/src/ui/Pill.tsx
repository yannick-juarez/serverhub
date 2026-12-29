import type { ReactNode } from "react";

/** Soft filled pills, no border: each tone keeps its own pastel colour. */
const pastel = {
  amber: "bg-amber-300/[0.18] text-amber-200",
  sky: "bg-sky-300/[0.18] text-sky-200",
  indigo: "bg-indigo-300/[0.18] text-indigo-200",
  violet: "bg-violet-300/[0.18] text-violet-200",
  emerald: "bg-emerald-300/[0.18] text-emerald-200",
  orange: "bg-orange-300/[0.18] text-orange-200",
  rose: "bg-rose-300/[0.18] text-rose-200",
  gray: "bg-white/[0.07] text-gray-400",
};
export type PillTone = keyof typeof pastel;

/** Empty (dotted), partly or fully filled circle. */
export function ProgressRing({ progress }: { progress: number }) {
  const fraction = Math.max(0, Math.min(1, progress));
  const angle = fraction * 2 * Math.PI;
  const x = 6 + 3 * Math.sin(angle);
  const y = 6 - 3 * Math.cos(angle);
  return <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0 opacity-80">
    <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray={fraction === 0 ? "1.6 1.4" : undefined} />
    {fraction >= 1 ? <circle cx="6" cy="6" r="3" fill="currentColor" />
      : fraction > 0 && <path d={`M6 6 L6 3 A3 3 0 ${fraction > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`} fill="currentColor" />}
  </svg>;
}

type PillProps = {
  tone?: PillTone;
  /** A color of the user's own (a label), instead of a tone. */
  color?: string;
  /** Ring showing how far something has come, from 0 to 1. */
  progress?: number | null;
  icon?: ReactNode;
  strike?: boolean;
  title?: string;
  className?: string;
  children: ReactNode;
};

/** Status, date or label of a record, on its card or in its row. */
export default function Pill({ tone = "gray", color, progress = null, icon, strike = false, title, className = "", children }: PillProps) {
  const leading = progress !== null || !!icon;
  return <span title={title} style={color ? { backgroundColor: `${color}2e`, color: `color-mix(in srgb, ${color} 45%, white)` } : undefined}
    className={`inline-flex min-w-0 max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full py-0.5 pr-2 text-[11px] font-medium tabular-nums [&>svg]:h-3 [&>svg]:w-3 [&>svg]:shrink-0 ${leading ? "pl-1.5" : "pl-2"} ${color ? "" : pastel[tone]} ${className}`}>
    {progress !== null && <ProgressRing progress={progress} />}
    {icon}
    <span className={`truncate ${strike ? "line-through decoration-gray-500" : ""}`}>{children}</span>
  </span>;
}
