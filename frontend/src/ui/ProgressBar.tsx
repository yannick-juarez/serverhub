import type { ReactNode } from 'react';

type ProgressBarProps = {
  /** Current progress, clamped between 0 and `max`; null when it can't be measured: the bar then moves without an end. */
  value: number | null;
  max?: number;
  /** Accessible name; also shown above the bar unless `hideLabel` is set. */
  label: string;
  hideLabel?: boolean;
  /** Secondary text shown on the right of the label row (e.g. "42 contacts"). Defaults to the percentage. */
  detail?: ReactNode;
  size?: 'sm' | 'md';
  tone?: 'success' | 'neutral';
  className?: string;
};

export default function ProgressBar({ value, max = 100, label, hideLabel = false, detail, size = 'md', tone = 'success', className = '' }: ProgressBarProps) {
  const safeMax = max > 0 ? max : 1;
  const percent = value === null ? null : Math.round(Math.min(Math.max(value / safeMax, 0), 1) * 100);
  return (
    <div className={`space-y-1.5 ${className}`}>
      {!hideLabel && <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-gray-200">{label}</span>
        <span className="tabular-nums text-gray-400">{detail ?? (percent === null ? null : `${percent}%`)}</span>
      </div>}
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}
        className={`w-full overflow-hidden rounded-full bg-white/10 ${size === 'sm' ? 'h-1.5' : 'h-2.5'}`}>
        <div className={`h-full rounded-full ${percent === null ? 'progress-indeterminate' : 'transition-[width] duration-200 ease-out'} ${tone === 'neutral' ? 'bg-white' : 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]'}`}
          style={percent === null ? undefined : { width: `${percent}%` }} />
      </div>
    </div>
  );
}
