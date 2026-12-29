import { useEffect, useState } from "react";
import type { Pm2Process, Pm2Status } from "../../api/monitoring";
import { getPm2Status } from "../../api/monitoring";
import Badge from "../../ui/Badge";
import { Panel, PercentCell } from "./components";
import { formatBytes, formatUptime } from "./format";

const REFRESH_INTERVAL = 10_000;

const STATUS_DOT: Record<string, string> = {
  online: "bg-emerald-400",
  launching: "bg-amber-400",
  stopping: "bg-amber-400",
  "waiting restart": "bg-amber-400",
  errored: "bg-red-500",
  stopped: "bg-gray-500",
};

function StatusDot({ app }: { app: Pm2Process }) {
  return <span role="img" aria-label={app.status} title={app.status} className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[app.status] ?? "bg-gray-500"}`} />;
}

/** Overview widget for PM2 apps; renders nothing when no PM2 daemon runs on the server. */
export default function Pm2Widget() {
  const [status, setStatus] = useState<Pm2Status | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = () => getPm2Status()
      .then((result) => { if (!cancelled) { setStatus(result); setNow(Date.now()); } })
      .catch(() => { if (!cancelled) setStatus(null); });
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_INTERVAL);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  // PM2 installed but not answering is worth a line; no PM2 at all hides the widget.
  if (!status || (!status.available && status.reason !== "error")) return null;

  const apps = status.available ? status.processes : [];
  const online = apps.filter((app) => app.status === "online").length;
  const troubled = apps.filter((app) => app.status === "errored" || app.status === "stopped").length;

  return (
    <Panel title="PM2" bodyClassName="" className="lg:col-span-2" actions={status.available && apps.length > 0 && (
      <Badge tone={troubled ? "warning" : "success"} className="!px-1.5 !py-0.5 text-[11px]">{online}/{apps.length} online</Badge>
    )}>
      {!status.available ? (
        <p className="p-4 text-xs text-gray-400">PM2 did not answer{status.message ? `: ${status.message}` : "."}</p>
      ) : apps.length === 0 ? (
        <p className="p-4 text-xs text-gray-400">No app managed by PM2.</p>
      ) : (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/10 text-gray-400">
                <th scope="col" className="px-4 py-2 text-left font-medium">App</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">CPU %</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Memory</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Uptime</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <tr key={app.id} className="border-b border-white/5 last:border-0">
                  <td className="max-w-[10rem] px-4 py-2" title={app.cwd || undefined}>
                    <span className="flex min-w-0 items-center gap-2">
                      <StatusDot app={app} />
                      <span className="truncate font-medium text-gray-100">{app.name}</span>
                      {app.mode === "cluster" && <span className="shrink-0 text-[11px] text-gray-500">×{app.instances}</span>}
                      {app.restarts > 0 && (
                        <span className={`shrink-0 text-[11px] tabular-nums ${app.unstableRestarts > 0 ? "text-amber-400" : "text-gray-500"}`}
                          title={`${app.restarts} restart${app.restarts > 1 ? "s" : ""}${app.unstableRestarts ? `, ${app.unstableRestarts} unstable` : ""}`}>
                          ↺{app.restarts}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-2">{app.status === "online" ? <PercentCell value={app.cpu} className="text-white" /> : <span className="block text-right text-gray-500">—</span>}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-gray-300">{app.status === "online" ? formatBytes(app.memory) : "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-gray-300">{app.startedAt ? formatUptime(now - app.startedAt) : <span className="text-gray-500">{app.status}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
