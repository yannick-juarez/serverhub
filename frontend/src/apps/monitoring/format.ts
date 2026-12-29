const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${BYTE_UNITS[unit]}`;
}

export function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(Math.max(0, bytesPerSecond || 0))}/s`;
}

export function formatPercent(value: number, digits = 0): string {
  return `${(Number.isFinite(value) ? value : 0).toFixed(digits)}%`;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days < 1) return "Today";
  if (days < 2) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

/** Compact age: 45s, 12m, 3h 20m, 4d 6h. */
export function formatUptime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function formatTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "The operation could not be completed.";

/** KPI status: green good, white neutral, orange attention, red critical. Colours always ship with a text label. */
export type UsageStatus = "good" | "neutral" | "warning" | "critical";
export type Metric = "cpu" | "memory" | "swap" | "disk";

/** Upper bounds (exclusive) for good / neutral / warning; anything above is critical. */
export const THRESHOLDS: Record<Metric, [good: number, neutral: number, warning: number]> = {
  // Sustained CPU above 90% means requests queue up.
  cpu: [50, 75, 90],
  // Linux uses spare RAM for caches, so "used" climbs naturally; real pressure starts past 80%.
  memory: [60, 80, 90],
  // Any swap use is a hint that RAM is short.
  swap: [10, 40, 75],
  // Filesystems slow down and logs fail when nearly full; ext4 also reserves 5% for root.
  disk: [70, 85, 95],
};

export function usageStatus(percent: number, metric: Metric): UsageStatus {
  const [good, neutral, warning] = THRESHOLDS[metric];
  if (!Number.isFinite(percent)) return "neutral";
  if (percent < good) return "good";
  if (percent < neutral) return "neutral";
  if (percent < warning) return "warning";
  return "critical";
}

/** Status palette (dark surface): never reused for series colours. */
export const STATUS_COLOR: Record<UsageStatus, string> = {
  good: "#0aac23",
  neutral: "#ffffff",
  warning: "#fbb315",
  critical: "#dc3c3d",
};

/** Text tint per status (lighter red/green than the fills for legibility on black). */
export const STATUS_TEXT: Record<UsageStatus, string> = {
  good: "text-[#22c55e]",
  neutral: "text-white",
  warning: "text-[#fbb315]",
  critical: "text-[#f05252]",
};
