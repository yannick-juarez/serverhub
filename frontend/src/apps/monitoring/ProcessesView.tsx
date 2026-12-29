import { useMemo, useState } from "react";
import { HiChevronDown, HiChevronUp, HiChevronUpDown } from "react-icons/hi2";
import SearchBar from "../../ui/SearchBar";
import SegmentedControl from "../../ui/SegmentedControl";
import Badge from "../../ui/Badge";
import EmptyState from "../../ui/EmptyState";
import type { CpuInfo, CpuLoad, Process } from "../../api/monitoring";
import { Panel, PercentCell, StatusLabel, UsageMeter } from "./components";
import { formatPercent, STATUS_TEXT, usageStatus } from "./format";

type SortCol = "pid" | "name" | "user" | "state" | "cpu" | "mem";
type Limit = "10" | "20" | "50";

const COLUMNS: Array<{ col: SortCol; label: string; numeric?: boolean }> = [
  { col: "pid", label: "PID", numeric: true },
  { col: "name", label: "Name" },
  { col: "user", label: "User" },
  { col: "state", label: "State" },
  { col: "cpu", label: "CPU %", numeric: true },
  { col: "mem", label: "Memory %", numeric: true },
];

function CoresPanel({ cpu, cpuLoad }: { cpu: CpuInfo; cpuLoad: CpuLoad | null }) {
  const cores = cpuLoad?.cores ?? [];
  const busiest = cores.reduce((max, c) => Math.max(max, c.load), 0);
  return (
    <Panel title="CPU cores"
      actions={<span className="flex items-center gap-3 text-xs text-gray-400">
        <span>Overall <span className={`font-semibold tabular-nums ${STATUS_TEXT[usageStatus(cpu.loadPercent, "cpu")]}`}>{formatPercent(cpu.loadPercent)}</span><StatusLabel status={usageStatus(cpu.loadPercent, "cpu")} /></span>
        <span>Busiest <span className={`font-semibold tabular-nums ${STATUS_TEXT[usageStatus(busiest, "cpu")]}`}>{formatPercent(busiest)}</span></span>
      </span>}>
      {cores.length === 0 ? <p className="text-xs text-gray-400">Per-core data is not available.</p> : (
        <div className="grid gap-x-6 gap-y-3 [grid-template-columns:repeat(auto-fit,minmax(8rem,1fr))]">
          {cores.map(({ core, load }) => <UsageMeter key={core} label={`Core ${core}`} metric="cpu" percent={load} />)}
        </div>
      )}
    </Panel>
  );
}

export type ProcessSort = "cpu" | "mem";

/** initialSort: the column sorted descending on open (the overview tile that led here). */
export default function ProcessesView({ processes, cpu, cpuLoad, initialSort = "cpu" }: {
  processes: Process[];
  cpu: CpuInfo;
  cpuLoad: CpuLoad | null;
  initialSort?: ProcessSort;
}) {
  const [sortCol, setSortCol] = useState<SortCol>(initialSort);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [limit, setLimit] = useState<Limit>("20");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? processes.filter((p) => [p.name, p.user, p.command, String(p.pid)].some((v) => v.toLowerCase().includes(needle)))
      : processes;
    const sorted = [...filtered].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      const diff = typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number);
      return sortDir === "asc" ? diff : -diff;
    });
    return sorted.slice(0, Number(limit));
  }, [processes, query, sortCol, sortDir, limit]);

  const sortBy = (col: SortCol) => {
    if (col === sortCol) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortCol(col);
      setSortDir(col === "cpu" || col === "mem" ? "desc" : "asc");
    }
  };

  return (
    <div className="flex flex-col gap-4">
    <CoresPanel cpu={cpu} cpuLoad={cpuLoad} />
    <Panel title="Processes" bodyClassName=""
      actions={<>
        <SearchBar label="Filter processes" className="w-56" placeholder="Name, user, command, PID..." value={query}
          onChange={(event) => setQuery(event.target.value)} />
        <SegmentedControl<Limit> label="Rows shown" hideLabel value={limit} onChange={setLimit}
          options={[{ value: "10", label: "10" }, { value: "20", label: "20" }, { value: "50", label: "50" }]} />
      </>}>
      {rows.length === 0 ? (
        <div className="p-4"><EmptyState title="No matching process" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/10 text-gray-400">
                {COLUMNS.map(({ col, label, numeric }) => {
                  const active = col === sortCol;
                  const Icon = !active ? HiChevronUpDown : sortDir === "asc" ? HiChevronUp : HiChevronDown;
                  return (
                    <th key={col} scope="col" aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                      className={`px-4 py-2 font-medium ${numeric ? "text-right" : "text-left"}`}>
                      <button type="button" onClick={() => sortBy(col)}
                        className={`inline-flex items-center gap-1 rounded transition hover:text-white focus-visible:outline focus-visible:outline-emerald-300 ${active ? "text-white" : ""}`}>
                        {label}
                        <Icon aria-hidden="true" className={`h-3 w-3 ${active ? "" : "opacity-40"}`} />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.pid} className="border-b border-white/5 transition-colors last:border-0 hover:bg-white/5">
                  <td className="px-4 py-1.5 text-right tabular-nums text-gray-400">{p.pid}</td>
                  <td className="max-w-[16rem] px-4 py-1.5" title={p.command}>
                    <span className="block truncate font-medium text-gray-100">{p.name}</span>
                  </td>
                  <td className="px-4 py-1.5 text-gray-300">{p.user}</td>
                  <td className="px-4 py-1.5">
                    <Badge tone={p.state === "running" ? "success" : "neutral"} className="!px-1.5 !py-0.5 text-[11px]">{p.state}</Badge>
                  </td>
                  <td className="px-4 py-1.5"><PercentCell value={p.cpu} className="text-white" /></td>
                  <td className="px-4 py-1.5"><PercentCell value={p.mem} className="text-gray-300" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
    </div>
  );
}
