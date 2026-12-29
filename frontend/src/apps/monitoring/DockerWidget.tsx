import { useEffect, useState } from "react";
import type { DockerContainer, DockerStatus } from "../../api/monitoring";
import { getDockerStatus } from "../../api/monitoring";
import Badge from "../../ui/Badge";
import { Panel, PercentCell } from "./components";
import { formatBytes } from "./format";

const REFRESH_INTERVAL = 10_000;

const STATE_DOT: Record<string, string> = {
  running: "bg-emerald-400",
  restarting: "bg-amber-400",
  paused: "bg-amber-400",
  created: "bg-gray-500",
  exited: "bg-gray-500",
  dead: "bg-red-500",
};

/** "Up 3 hours (unhealthy)" deserves the same red as a dead container. */
function dotClass(container: DockerContainer): string {
  if (container.state === "running" && /unhealthy/i.test(container.status)) return "bg-red-500";
  if (container.state === "exited" && !/Exited \(0\)/.test(container.status)) return "bg-red-500";
  return STATE_DOT[container.state] ?? "bg-gray-500";
}

/** Overview widget for Docker containers; renders nothing when no Docker socket exists on the server. */
export default function DockerWidget() {
  const [status, setStatus] = useState<DockerStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => getDockerStatus()
      .then((result) => { if (!cancelled) setStatus(result); })
      .catch(() => { if (!cancelled) setStatus(null); });
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_INTERVAL);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  if (!status || (!status.available && status.reason === "not-installed")) return null;

  const containers = status.available ? status.containers : [];
  const running = containers.filter((c) => c.state === "running").length;
  const troubled = containers.some((c) => dotClass(c) === "bg-red-500");

  return (
    <Panel title="Docker" bodyClassName="" className="lg:col-span-2" actions={status.available && containers.length > 0 && (
      <Badge tone={troubled ? "warning" : "success"} className="!px-1.5 !py-0.5 text-[11px]">{running}/{containers.length} running</Badge>
    )}>
      {!status.available ? (
        <p className="p-4 text-xs text-gray-400">
          {status.reason === "not-running" ? "The Docker daemon is not running." : `Docker did not answer${status.message ? `: ${status.message}` : "."}`}
        </p>
      ) : containers.length === 0 ? (
        <p className="p-4 text-xs text-gray-400">No container.</p>
      ) : (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/10 text-gray-400">
                <th scope="col" className="px-4 py-2 text-left font-medium">Container</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">CPU %</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Memory</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {containers.map((c) => (
                <tr key={c.id} className="border-b border-white/5 last:border-0">
                  <td className="max-w-[14rem] px-4 py-2" title={[c.image, ...c.ports].filter(Boolean).join(" · ")}>
                    <span className="flex min-w-0 items-center gap-2">
                      <span role="img" aria-label={c.state} className={`h-2 w-2 shrink-0 rounded-full ${dotClass(c)}`} />
                      <span className="truncate font-medium text-gray-100">{c.name}</span>
                      {c.project && <span className="shrink-0 truncate text-[11px] text-gray-500">{c.project}</span>}
                    </span>
                  </td>
                  <td className="px-4 py-2">{c.cpu !== null ? <PercentCell value={c.cpu} className="text-white" /> : <span className="block text-right text-gray-500">—</span>}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-gray-300">{c.memory !== null ? formatBytes(c.memory) : "—"}</td>
                  <td className="max-w-[10rem] truncate px-4 py-2 text-right text-gray-400" title={c.status}>{c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
