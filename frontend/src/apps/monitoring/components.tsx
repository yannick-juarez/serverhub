import { useId, type ReactNode } from "react";
import { HiOutlineChevronRight } from "react-icons/hi2";
import UiSparkline from "../../ui/Sparkline";
import { formatPercent, STATUS_COLOR, STATUS_TEXT, usageStatus, type Metric, type UsageStatus } from "./format";


const STATUS_NAME: Record<UsageStatus, string> = { good: "good", neutral: "normal", warning: "high", critical: "critical" };

export function Panel({ title, description, actions, children, className = "", bodyClassName = "p-4" }: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={`min-w-0 rounded-lg border border-white/10 bg-black ${className}`}>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-white/10 px-4 py-2.5">
        <div className="min-w-0">
          <h2 id={titleId} className="text-sm font-semibold text-white">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-gray-400">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** Colour carries the status on screen; screen readers still get it as text. */
export function StatusLabel({ status }: { status: UsageStatus }) {
  return <span className="sr-only">, status {STATUS_NAME[status]}</span>;
}

/** Horizontal usage bar coloured by the metric's own thresholds. */
export function UsageMeter({ label, percent, metric, detail, hideLabel = false }: {
  label: string;
  percent: number;
  metric: Metric;
  detail?: ReactNode;
  hideLabel?: boolean;
}) {
  const clamped = Math.min(Math.max(percent, 0), 100);
  const status = usageStatus(clamped, metric);
  return (
    <div className="space-y-1.5">
      {!hideLabel && (
        <div className="flex items-baseline justify-between gap-3 text-xs">
          <span className="flex min-w-0 items-center gap-2 text-gray-200">
            <span className="truncate">{label}</span>
            <StatusLabel status={status} />
          </span>
          <span className="shrink-0 tabular-nums text-gray-400">{detail ?? formatPercent(clamped)}</span>
        </div>
      )}
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped)}
        className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full transition-[width,background-color] duration-500 ease-out"
          style={{ width: `${clamped}%`, backgroundColor: status === "neutral" ? "rgba(255,255,255,0.8)" : STATUS_COLOR[status] }} />
      </div>
    </div>
  );
}

/** Single-series trend line with a hover crosshair and readout. */
/** Hover label of a recorded point: clock time today, date and time before. */
function pointTime(t: number): string {
  const date = new Date(t);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function Sparkline({ values, times, max, format, label, color = "#ffffff" }: {
  values: number[];
  /** Timestamps of recorded points; without them the points are live 5 s samples. */
  times?: number[];
  max?: number;
  format: (value: number) => string;
  label: string;
  color?: string;
}) {
  const labels = values.map((_, index) => times?.[index] !== undefined ? pointTime(times[index]) : `${Math.round((values.length - 1 - index) * 5)}s ago`);
  return <UiSparkline values={values} labels={labels} max={max} format={format} label={label} color={color} />;
}

/** Headline number with a trend underneath: the top row of the overview. Clickable when it leads somewhere. */
export function StatTile({ label, value, detail, status = "neutral", trend, onClick, actionLabel }: {
  label: string;
  value: string;
  detail?: ReactNode;
  status?: UsageStatus;
  trend?: ReactNode;
  onClick?: () => void;
  actionLabel?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-xs font-medium text-gray-400">
          {label}
          {onClick && <HiOutlineChevronRight aria-hidden="true" className="h-3 w-3 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" />}
        </span>
        <StatusLabel status={status} />
      </div>
      <div className="min-w-0">
        <p className={`text-3xl font-semibold tabular-nums tracking-tight ${STATUS_TEXT[status]}`}>{value}</p>
        {detail ? <p className="mt-0.5 truncate text-xs text-gray-400">{detail}</p> : null}
      </div>
      {trend}
    </>
  );
  const frame = "group flex min-w-0 flex-col gap-3 rounded-lg border bg-black p-4 text-left";
  const border = status === "warning" ? "border-[#fbb315]/40" : status === "critical" ? "border-[#dc3c3d]/50" : "border-white/10";
  if (!onClick) return <div className={`${frame} ${border}`}>{body}</div>;
  return (
    <button type="button" onClick={onClick} aria-label={actionLabel ? `${label}: ${value}. ${actionLabel}` : undefined} title={actionLabel}
      className={`${frame} ${border} transition hover:border-white/30 hover:bg-white/[0.03] focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300`}>
      {body}
    </button>
  );
}

export function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-xs">
      <dt className="shrink-0 text-gray-400">{label}</dt>
      <dd className="min-w-0 truncate text-right text-gray-200">{value}</dd>
    </div>
  );
}

/** Number with a thin bar on a fixed 0–100 % scale, like the size bars of the storage explorer. */
export function PercentCell({ value, className }: { value: number; className: string }) {
  const width = Math.min(100, Math.max(0, value));
  return (
    <span className="flex items-center justify-end gap-2">
      <span aria-hidden="true" className="h-1 w-16 overflow-hidden rounded-full bg-white/10">
        <span className="block h-full rounded-full bg-white/50" style={{ width: `${width}%` }} />
      </span>
      <span className={`w-9 text-right tabular-nums ${className}`}>{value.toFixed(1)}</span>
    </span>
  );
}
