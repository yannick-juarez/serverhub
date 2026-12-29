import { useEffect, useState } from "react";
import { HiOutlineSparkles } from "react-icons/hi2";
import Button from "../../ui/Button";
import SegmentedControl from "../../ui/SegmentedControl";
import type { HistoryRange, MetricHistory, SystemOverview } from "../../api/monitoring";
import { dropCaches, getMetricHistory } from "../../api/monitoring";
import { useAccount } from "../../core/account/context";
import TasksWidget from "./tasks/TasksWidget";
import Pm2Widget from "./Pm2Widget";
import DockerWidget from "./DockerWidget";
import OllamaWidget from "./OllamaWidget";
import type { ProcessSort } from "./ProcessesView";
import { KeyValue, Panel, Sparkline, StatTile, UsageMeter } from "./components";
import { errorMessage, formatBytes, formatPercent, formatRate, STATUS_COLOR, usageStatus } from "./format";

export type MonitoringHistory = { cpu: number[]; memory: number[]; disk: number[]; network: number[] };

type Period = "live" | HistoryRange;
const PERIODS: Array<{ value: Period; label: string }> = [
  { value: "live", label: "Live" },
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];
const PERIOD_STORAGE_KEY = "monitoring_period";
const HISTORY_REFRESH = 60_000;

function initialPeriod(): Period {
  const saved = localStorage.getItem(PERIOD_STORAGE_KEY);
  return PERIODS.some((period) => period.value === saved) ? saved as Period : "1h";
}

/** "Live" shows what this page sampled since it opened; other periods read the history the server records. */
function useRecordedHistory(period: Period) {
  const [recorded, setRecorded] = useState<MetricHistory | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setRecorded(null);
    setFailed(false);
    if (period === "live") return;
    let cancelled = false;
    const load = () => getMetricHistory(period)
      .then((data) => { if (!cancelled) { setRecorded(data); setFailed(false); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    void load();
    const timer = window.setInterval(() => void load(), HISTORY_REFRESH);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [period]);
  return { recorded, failed };
}

export default function SystemView({ overview, history, onRefresh, onNotice, onOpen, onOpenTasks }: {
  overview: SystemOverview;
  history: MonitoringHistory;
  onRefresh: () => Promise<void>;
  onNotice: (tone: "success" | "danger", text: string) => void;
  /** sort: column Processes opens sorted by, descending. */
  onOpen: (tab: "processes" | "storage", sort?: ProcessSort) => void;
  onOpenTasks: () => void;
}) {
  const { account } = useAccount();
  const [freeing, setFreeing] = useState(false);
  const [period, setPeriod] = useState<Period>(initialPeriod);
  const changePeriod = (next: Period) => { setPeriod(next); localStorage.setItem(PERIOD_STORAGE_KEY, next); };
  const { recorded, failed } = useRecordedHistory(period);
  const points = recorded?.points ?? [];
  const shown: MonitoringHistory = period === "live" ? history : {
    cpu: points.map((p) => p.cpu),
    memory: points.map((p) => p.memory),
    disk: points.map((p) => p.disk),
    network: points.map((p) => p.rx + p.tx),
  };
  const times = period === "live" ? undefined : points.map((p) => p.t);
  const { cpu, memory, os } = overview;
  const memPct = memory.total > 0 ? (memory.used / memory.total) * 100 : 0;
  const swapPct = memory.swapTotal > 0 ? (memory.swapUsed / memory.swapTotal) * 100 : 0;
  const rootDisk = overview.disks.find((disk) => disk.mount === "/") ?? overview.disks[0];
  const interfaces = overview.network.filter((n) => n.iface !== "lo");
  const rx = interfaces.reduce((sum, n) => sum + Math.max(0, n.rxSec || 0), 0);
  const tx = interfaces.reduce((sum, n) => sum + Math.max(0, n.txSec || 0), 0);

  const cpuStatus = usageStatus(cpu.loadPercent, "cpu");
  const memStatus = usageStatus(memPct, "memory");
  const diskStatus = rootDisk ? usageStatus(rootDisk.use, "disk") : "neutral";

  const freeCache = async () => {
    setFreeing(true);
    try {
      const result = await dropCaches();
      onNotice("success", `Page cache released: ${formatBytes(result.freed)} freed.`);
      await onRefresh();
    } catch (error) {
      onNotice("danger", errorMessage(error));
    } finally {
      setFreeing(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl<Period> label="Graph period" hideLabel value={period} onChange={changePeriod} options={PERIODS} />
        <p className="text-xs text-gray-400">
          {period === "live" ? "Sampled every 5 s since this page opened."
            : failed ? "The recorded history could not be loaded."
            : !recorded ? "Loading history…"
            : points.length < 2 ? `Recording started: a point is added every ${recorded.sampleSeconds} s.`
            : `Recorded by the server every ${recorded.sampleSeconds} s · kept ${recorded.retentionDays} days.`}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="CPU" value={formatPercent(cpu.loadPercent)} status={cpuStatus}
          detail={`${cpu.cores} threads · ${cpu.speed} GHz`} onClick={() => onOpen("processes", "cpu")} actionLabel="Open processes by CPU"
          trend={<Sparkline label="CPU load" values={shown.cpu} times={times} max={100} format={(v) => formatPercent(v)} color={STATUS_COLOR[cpuStatus]} />} />
        <StatTile label="Memory" value={formatPercent(memPct)} status={memStatus}
          detail={`${formatBytes(memory.used)} of ${formatBytes(memory.total)}`}
          onClick={() => onOpen("processes", "mem")} actionLabel="Open processes by memory"
          trend={<Sparkline label="Memory usage" values={shown.memory} times={times} max={100} format={(v) => formatPercent(v)} color={STATUS_COLOR[memStatus]} />} />
        <StatTile label={rootDisk ? `Disk ${rootDisk.mount}` : "Disk"} value={rootDisk ? formatPercent(rootDisk.use) : "—"} status={diskStatus}
          detail={rootDisk ? `${formatBytes(rootDisk.size - rootDisk.used)} free of ${formatBytes(rootDisk.size)}` : "No volume"}
          onClick={() => onOpen("storage")} actionLabel="Open storage"
          trend={<Sparkline label="Disk usage" values={shown.disk} times={times} max={100} format={(v) => formatPercent(v, 1)} color={STATUS_COLOR[diskStatus]} />} />
        <StatTile label="Network" value={formatRate(rx + tx)} detail={`↓ ${formatRate(rx)} · ↑ ${formatRate(tx)}`}
          trend={<Sparkline label="Network throughput" values={shown.network} times={times} format={formatRate} />} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-4">
        <Panel title="Memory" actions={account?.isAdmin ?
          <Button size="sm" variant="secondary" loading={freeing} onClick={() => void freeCache()} title="Flush the kernel page cache">
            {!freeing && <HiOutlineSparkles aria-hidden="true" className="h-3.5 w-3.5" />} Free cache
          </Button> : undefined
        }>
          <div className="space-y-4">
            <UsageMeter label="RAM" metric="memory" percent={memPct} detail={`${formatBytes(memory.used)} / ${formatBytes(memory.total)}`} />
            {memory.swapTotal > 0
              ? <UsageMeter label="Swap" metric="swap" percent={swapPct} detail={`${formatBytes(memory.swapUsed)} / ${formatBytes(memory.swapTotal)}`} />
              : <p className="text-xs text-gray-400">No swap configured.</p>}
            <dl className="divide-y divide-white/5 border-t border-white/10 pt-1">
              <KeyValue label="Available" value={formatBytes(memory.free)} />
            </dl>
          </div>
        </Panel>

        <Panel title="Network interfaces" bodyClassName="overflow-x-auto">
          {interfaces.length === 0 ? <p className="p-4 text-xs text-gray-400">No active interfaces.</p> : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/10 text-left text-gray-400">
                  <th scope="col" className="px-4 py-2 font-medium">Interface</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Download</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Upload</th>
                </tr>
              </thead>
              <tbody>
                {interfaces.map((n) => (
                  <tr key={n.iface} className="border-b border-white/5 last:border-0">
                    <td className="px-4 py-2 font-mono text-gray-200">{n.iface}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-gray-200">{formatRate(n.rxSec)}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-gray-200">{formatRate(n.txSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel title="System">
          <dl className="divide-y divide-white/5">
            <KeyValue label="Hostname" value={os.hostname} />
            <KeyValue label="Distribution" value={`${os.distro} ${os.release}`} />
            <KeyValue label="Kernel" value={os.kernel} />
            <KeyValue label="Architecture" value={os.arch} />
            <KeyValue label="CPU" value={`${cpu.manufacturer} ${cpu.brand}`} />
            <KeyValue label="Cores" value={`${cpu.physicalCores} physical · ${cpu.cores} logical`} />
          </dl>
        </Panel>

        <TasksWidget onOpen={onOpenTasks} />
        <Pm2Widget />
        <DockerWidget />
        <OllamaWidget />
      </div>
    </div>
  );
}
