import os from 'os';
import si from 'systeminformation';
import { getDb } from '../storage/db';

/**
 * Server-side metric history: one row every SAMPLE_SECONDS, kept RETENTION_DAYS, so the overview graphs
 * show the past hours and days instead of only what happened while the page was open.
 * CPU and network are averages over the whole interval (from cumulative counters), so short spikes still count.
 */

const SAMPLE_SECONDS = clampInt(process.env.METRICS_SAMPLE_SECONDS, 60, 10, 3600);
const RETENTION_DAYS = clampInt(process.env.METRICS_RETENTION_DAYS, 30, 1, 365);
const MAX_POINTS = 500;

export const HISTORY_RANGES = { '1h': 3_600_000, '6h': 6 * 3_600_000, '24h': 24 * 3_600_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 } as const;
export type HistoryRange = keyof typeof HISTORY_RANGES;

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export interface CpuTimes { idle: number; total: number }

export function readCpuTimes(): CpuTimes {
  return os.cpus().reduce((acc, cpu) => {
    const { user, nice, sys, idle, irq } = cpu.times;
    return { idle: acc.idle + idle, total: acc.total + user + nice + sys + idle + irq };
  }, { idle: 0, total: 0 });
}

/** Busy share of CPU time between two readings, in percent. */
export function cpuPercent(prev: CpuTimes, next: CpuTimes): number {
  const total = next.total - prev.total;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, (1 - (next.idle - prev.idle) / total) * 100));
}

interface NetTotals { rx: number; tx: number; at: number }

async function readNetTotals(): Promise<NetTotals> {
  const stats = await si.networkStats('*').catch(() => []);
  return stats.filter((n) => n.iface !== 'lo').reduce(
    (acc, n) => ({ rx: acc.rx + (n.rx_bytes || 0), tx: acc.tx + (n.tx_bytes || 0), at: acc.at }),
    { rx: 0, tx: 0, at: Date.now() },
  );
}

/** Per-second rate between two cumulative counters; a counter reset (reboot, interface change) gives 0. */
export function ratePerSecond(prev: number, next: number, elapsedMs: number): number {
  return elapsedMs > 0 && next >= prev ? ((next - prev) / elapsedMs) * 1000 : 0;
}

async function takeSample(prevCpu: CpuTimes, prevNet: NetTotals) {
  const [mem, disks, net] = await Promise.all([si.mem(), si.fsSize().catch(() => []), readNetTotals()]);
  const cpu = readCpuTimes();
  const root = disks.find((d) => d.mount === '/') ?? disks[0];
  const elapsed = net.at - prevNet.at;
  return {
    cpuTimes: cpu,
    net,
    row: {
      ts: Date.now(),
      cpu: cpuPercent(prevCpu, cpu),
      memory: mem.total > 0 ? (mem.used / mem.total) * 100 : 0,
      swap: mem.swaptotal > 0 ? (mem.swapused / mem.swaptotal) * 100 : 0,
      disk: root?.use ?? 0,
      net_rx: ratePerSecond(prevNet.rx, net.rx, elapsed),
      net_tx: ratePerSecond(prevNet.tx, net.tx, elapsed),
      load1: os.loadavg()[0],
    },
  };
}

/** Starts the sampler; returns a stop function. */
export function startMetricsSampler(): () => void {
  let prevCpu = readCpuTimes();
  let prevNet: NetTotals | null = null;
  let running = false;
  void readNetTotals().then((net) => { prevNet = net; });

  const insert = getDb().prepare(`INSERT OR REPLACE INTO metric_samples (ts, cpu, memory, swap, disk, net_rx, net_tx, load1)
    VALUES (@ts, @cpu, @memory, @swap, @disk, @net_rx, @net_tx, @load1)`);
  const prune = getDb().prepare('DELETE FROM metric_samples WHERE ts < ?');

  const timer = setInterval(() => {
    if (running || !prevNet) return;
    running = true;
    takeSample(prevCpu, prevNet)
      .then(({ cpuTimes, net, row }) => {
        prevCpu = cpuTimes;
        prevNet = net;
        insert.run(row);
        prune.run(Date.now() - RETENTION_DAYS * 86_400_000);
      })
      .catch((error) => console.warn('[metrics] Sample failed:', error))
      .finally(() => { running = false; });
  }, SAMPLE_SECONDS * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

export interface HistoryPoint {
  t: number;
  cpu: number;
  memory: number;
  swap: number;
  disk: number;
  rx: number;
  tx: number;
  load: number;
}

/** Averages the samples of a range into at most MAX_POINTS buckets (never finer than the sampling interval). */
export function getMetricHistory(rangeInput: unknown) {
  const range: HistoryRange = typeof rangeInput === 'string' && rangeInput in HISTORY_RANGES ? rangeInput as HistoryRange : '1h';
  const span = HISTORY_RANGES[range];
  const bucket = Math.max(SAMPLE_SECONDS * 1000, Math.ceil(span / MAX_POINTS));
  const since = Date.now() - span;
  const points = getDb().prepare(`
    SELECT CAST(ts / @bucket AS INTEGER) * @bucket AS t,
           AVG(cpu) AS cpu, AVG(memory) AS memory, AVG(swap) AS swap, AVG(disk) AS disk,
           AVG(net_rx) AS rx, AVG(net_tx) AS tx, AVG(load1) AS load
    FROM metric_samples WHERE ts >= @since
    GROUP BY CAST(ts / @bucket AS INTEGER) ORDER BY t
  `).all({ bucket, since }) as HistoryPoint[];
  return { range, from: since, to: Date.now(), bucketMs: bucket, sampleSeconds: SAMPLE_SECONDS, retentionDays: RETENTION_DAYS, points };
}
