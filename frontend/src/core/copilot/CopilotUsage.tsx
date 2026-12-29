import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { fetchUsage, type CopilotUsage as Usage } from "../../api/copilot";
import SegmentedControl from "../../ui/SegmentedControl";

type Range = "24h" | "7d" | "30d" | "90d";
const RANGES: Record<Range, { hours: number; bucket: "hour" | "day"; label: string }> = {
  "24h": { hours: 24, bucket: "hour", label: "24 h" },
  "7d": { hours: 24 * 7, bucket: "day", label: "7 days" },
  "30d": { hours: 24 * 30, bucket: "day", label: "30 days" },
  "90d": { hours: 24 * 90, bucket: "day", label: "90 days" },
};
/** Reference categorical palette, dark steps (validated on the panel surface): fixed order, never cycled. */
const SERIES_COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
const OTHER_COLOR = "#6b7280";
const SURFACE = "#0c0c10";
const MAX_SERIES = SERIES_COLORS.length;

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const formatNumber = (value: number) => value.toLocaleString();
const pad = (value: number) => String(value).padStart(2, "0");

/** Bucket keys in the viewer's local time, matching the server's `strftime` with the time zone offset. */
function bucketKey(date: Date, bucket: "hour" | "day"): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return bucket === "hour" ? `${day}T${pad(date.getHours())}:00` : day;
}
function bucketLabel(key: string, bucket: "hour" | "day"): string {
  const date = bucket === "hour" ? new Date(`${key}:00`) : new Date(`${key}T00:00:00`);
  return bucket === "hour"
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5">
    <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
    <p className="mt-0.5 truncate text-lg font-semibold tabular-nums text-white">{value}</p>
    {hint && <p className="truncate text-[11px] text-slate-500">{hint}</p>}
  </div>;
}

function UsageTable({ title, rows }: { title: string; rows: Array<{ key: string; label: string; detail?: string; calls: number; errors: number; inputTokens: number; outputTokens: number; color?: string }> }) {
  if (!rows.length) return null;
  return <section>
    <h3 className="mb-1.5 text-xs font-semibold text-slate-300">{title}</h3>
    <div className="overflow-x-auto rounded-xl border border-white/10">
      <table className="w-full text-xs">
        <thead className="bg-white/[0.04] text-[10px] uppercase tracking-wider text-slate-500">
          <tr><th className="px-3 py-1.5 text-left font-semibold">Name</th><th className="px-2 py-1.5 text-right font-semibold">Calls</th><th className="px-2 py-1.5 text-right font-semibold">Input</th><th className="px-2 py-1.5 text-right font-semibold">Output</th><th className="px-3 py-1.5 text-right font-semibold">Total</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => <tr key={row.key} className="border-t border-white/5">
            <td className="max-w-[160px] px-3 py-1.5">
              <span className="flex items-center gap-2">
                {row.color && <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: row.color }} />}
                <span className="min-w-0">
                  <span className="block truncate text-slate-200">{row.label}</span>
                  {row.detail && <span className="block truncate text-[10px] text-slate-500">{row.detail}</span>}
                </span>
              </span>
            </td>
            <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">{formatNumber(row.calls)}{row.errors ? <span className="text-rose-300"> ({row.errors} err.)</span> : null}</td>
            <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">{compact.format(row.inputTokens)}</td>
            <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">{compact.format(row.outputTokens)}</td>
            <td className="px-3 py-1.5 text-right font-medium tabular-nums text-white">{compact.format(row.inputTokens + row.outputTokens)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </section>;
}

function ChartTooltip({ active, payload, label, bucket }: TooltipContentProps<number, string> & { bucket: "hour" | "day" }) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((entry) => Number(entry.value) > 0);
  const total = rows.reduce((sum, entry) => sum + Number(entry.value), 0);
  return <div className="min-w-[160px] rounded-lg border border-white/15 bg-zinc-900/95 px-3 py-2 text-xs shadow-xl">
    <p className="mb-1 font-semibold text-white">{bucketLabel(String(label), bucket)}{bucket === "hour" ? ` · ${String(label).slice(0, 10)}` : ""}</p>
    {rows.length === 0 && <p className="text-slate-400">No usage</p>}
    {rows.map((entry) => <p key={String(entry.dataKey)} className="flex items-center gap-2 text-slate-300">
      <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ background: entry.color }} />
      <span className="min-w-0 flex-1 truncate">{String(entry.name)}</span>
      <span className="tabular-nums text-white">{formatNumber(Number(entry.value))}</span>
    </p>)}
    {rows.length > 1 && <p className="mt-1 flex justify-between border-t border-white/10 pt-1 text-slate-400"><span>Total</span><span className="tabular-nums text-white">{formatNumber(total)}</span></p>}
  </div>;
}

/** Token consumption over time, by agent or model, for the current user or (administrators) the whole environment. */
export default function CopilotUsage({ canManage, wide = false }: { canManage: boolean; wide?: boolean }) {
  const [range, setRange] = useState<Range>("7d");
  const [groupBy, setGroupBy] = useState<"agent" | "model">("agent");
  const [scope, setScope] = useState<"me" | "environment">("me");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const { hours, bucket } = RANGES[range];
    const to = new Date();
    const start = new Date(to.getTime() - hours * 3_600_000);
    // Whole buckets: from the start of the first hour (or local day).
    if (bucket === "day") start.setHours(0, 0, 0, 0); else start.setMinutes(0, 0, 0);
    setLoading(true);
    fetchUsage({ from: start.toISOString(), to: to.toISOString(), bucket, groupBy, scope })
      .then((data) => { if (!cancelled) { setUsage(data); setError(""); } })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : "Unable to load usage."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [range, groupBy, scope, reload]);

  // Series keep the color of their entity (ranked by total once per report); past 8, they fold into "Other".
  const chart = useMemo(() => {
    if (!usage) return null;
    const bucket = usage.range.bucket;
    const totals = new Map<string, number>();
    for (const row of usage.series) totals.set(row.key, (totals.get(row.key) ?? 0) + row.inputTokens + row.outputTokens);
    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([key]) => key);
    const shown = ranked.length > MAX_SERIES ? ranked.slice(0, MAX_SERIES - 1) : ranked;
    const series = [...shown.map((key, index) => ({ key, color: SERIES_COLORS[index] })), ...(ranked.length > shown.length ? [{ key: "Other", color: OTHER_COLOR }] : [])];
    const keyOf = (key: string) => shown.includes(key) ? key : "Other";
    const rows = new Map<string, Record<string, number | string>>();
    const cursor = new Date(usage.range.from);
    const end = new Date(usage.range.to);
    while (cursor < end) {
      const key = bucketKey(cursor, bucket);
      rows.set(key, { bucket: key, ...Object.fromEntries(series.map((entry) => [entry.key, 0])) });
      if (bucket === "hour") cursor.setHours(cursor.getHours() + 1); else cursor.setDate(cursor.getDate() + 1);
    }
    for (const row of usage.series) {
      const target = rows.get(row.bucket) ?? { bucket: row.bucket, ...Object.fromEntries(series.map((entry) => [entry.key, 0])) };
      const name = keyOf(row.key);
      target[name] = Number(target[name] ?? 0) + row.inputTokens + row.outputTokens;
      rows.set(row.bucket, target);
    }
    return { bucket, series, data: [...rows.values()].sort((a, b) => String(a.bucket).localeCompare(String(b.bucket))) };
  }, [usage]);

  const colorOf = (key: string) => chart?.series.find((entry) => entry.key === key)?.color ?? (chart?.series.some((entry) => entry.key === "Other") ? OTHER_COLOR : undefined);
  const totals = usage?.totals;

  return <div className="space-y-4 p-3">
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl label="Period" hideLabel value={range} onChange={setRange} options={(Object.keys(RANGES) as Range[]).map((value) => ({ value, label: RANGES[value].label }))} />
      {canManage && <SegmentedControl label="Group by" hideLabel value={groupBy} onChange={setGroupBy} options={[{ value: "agent", label: "Agents" }, { value: "model", label: "Models" }]} />}
      {canManage && <SegmentedControl label="Scope" hideLabel value={scope} onChange={setScope} options={[{ value: "me", label: "Me" }, { value: "environment", label: "Everyone" }]} />}
    </div>
    {error && <p role="alert" className="text-xs text-rose-300">{error} <button type="button" className="underline" onClick={() => setReload((value) => value + 1)}>Retry</button></p>}
    {!usage && !error && <p className="text-xs text-slate-400">Loading usage…</p>}
    {usage && totals && <div aria-busy={loading} className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      <div className={`grid gap-2 ${wide ? "grid-cols-4" : "grid-cols-2"}`}>
        <Stat label="Total tokens" value={compact.format(totals.inputTokens + totals.outputTokens)} hint={RANGES[range].label} />
        <Stat label="Input" value={compact.format(totals.inputTokens)} hint="Prompt and history" />
        <Stat label="Output" value={compact.format(totals.outputTokens)} hint="Generated" />
        <Stat label="Calls" value={formatNumber(totals.calls)} hint={totals.errors ? `${totals.errors} failed` : totals.calls ? `avg ${(totals.durationMs / totals.calls / 1000).toFixed(1)} s` : undefined} />
      </div>
      {totals.estimatedCalls > 0 && <p className="text-[11px] text-amber-200/80">≈ {totals.estimatedCalls} call{totals.estimatedCalls === 1 ? "" : "s"} without provider counts (stopped or unsupported): tokens estimated at ~4 characters each.</p>}

      <section aria-label={`Tokens per ${chart?.bucket ?? "day"}, by ${groupBy}`}>
        <h3 className="mb-1.5 text-xs font-semibold text-slate-300">Tokens per {chart?.bucket === "hour" ? "hour" : "day"}</h3>
        {chart && chart.series.length > 0 ? <>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart.data} margin={{ top: 4, right: 4, bottom: 0, left: -12 }} barCategoryGap="20%">
                <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="bucket" tickFormatter={(value) => bucketLabel(String(value), chart.bucket)} tick={{ fill: "#9ca3af", fontSize: 10 }} tickLine={false} axisLine={{ stroke: "rgba(255,255,255,0.12)" }} minTickGap={16} />
                <YAxis tickFormatter={(value) => compact.format(Number(value))} tick={{ fill: "#9ca3af", fontSize: 10 }} tickLine={false} axisLine={false} width={44} />
                <Tooltip cursor={{ fill: "rgba(255,255,255,0.05)" }} content={(props) => <ChartTooltip {...(props as TooltipContentProps<number, string>)} bucket={chart.bucket} />} />
                {chart.series.map((entry, index) => <Bar key={entry.key} dataKey={entry.key} name={entry.key} stackId="tokens" fill={entry.color}
                  stroke={SURFACE} strokeWidth={chart.series.length > 1 ? 1 : 0} isAnimationActive={false}
                  radius={index === chart.series.length - 1 ? [4, 4, 0, 0] : 0} />)}
              </BarChart>
            </ResponsiveContainer>
          </div>
          {chart.series.length > 1 && <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-300" aria-label="Legend">
            {chart.series.map((entry) => <li key={entry.key} className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: entry.color }} />{entry.key}</li>)}
          </ul>}
        </> : <p className="rounded-xl border border-dashed border-white/15 px-3 py-6 text-center text-xs text-slate-500">No tokens used in this period.</p>}
      </section>

      <UsageTable title="By agent" rows={usage.byAgent.map((row) => ({ key: `${row.agentId}:${row.agentName}`, label: row.agentName, detail: row.provider || undefined, ...row, color: groupBy === "agent" ? colorOf(row.agentName) : undefined }))} />
      {canManage && <UsageTable title="By model" rows={usage.byModel.map((row) => ({ key: `${row.provider}:${row.model}`, label: row.model, detail: row.provider, ...row, color: groupBy === "model" ? colorOf(row.model) : undefined }))} />}
      {scope === "environment" && <UsageTable title="By user" rows={usage.byUser.map((row) => ({ key: row.owner, label: row.owner, ...row }))} />}

      {usage.recent.length > 0 && <section>
        <h3 className="mb-1.5 text-xs font-semibold text-slate-300">Recent calls</h3>
        <ul className="divide-y divide-white/5 rounded-xl border border-white/10 text-xs">
          {usage.recent.slice(0, wide ? 50 : 15).map((call, index) => <li key={`${call.createdAt}-${index}`} className="flex items-center gap-2 px-3 py-1.5">
            <span className="w-[86px] shrink-0 tabular-nums text-slate-500">{new Date(call.createdAt).toLocaleString(undefined, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
            <span className="min-w-0 flex-1 truncate text-slate-300">{call.agentName} <span className="font-mono text-slate-500">{call.model}</span>{scope === "environment" ? <span className="text-slate-500"> · {call.owner}</span> : null}</span>
            {call.status !== "ok" && <span className={call.status === "error" ? "text-rose-300" : "text-amber-300"}>{call.status === "error" ? "failed" : "stopped"}</span>}
            <span className="shrink-0 tabular-nums text-slate-200">{call.estimated ? "≈" : ""}{compact.format(call.inputTokens)} / {compact.format(call.outputTokens)}</span>
          </li>)}
        </ul>
      </section>}

      <p className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] text-slate-500">
        <span className="font-semibold text-slate-400">Next iteration:</span> cost estimates per model (price per million tokens), budgets and alerts, CSV export.
      </p>
    </div>}
  </div>;
}
