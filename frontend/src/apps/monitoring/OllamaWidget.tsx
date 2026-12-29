import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { OllamaMonitorRunning, OllamaMonitorStatus } from "../../api/monitoring";
import { getOllamaMonitorStatus } from "../../api/monitoring";
import Badge from "../../ui/Badge";
import { Panel } from "./components";
import { formatBytes } from "./format";

const REFRESH_INTERVAL = 15_000;

/** "until 18:06", or "kept loaded" when Ollama never unloads it (keep_alive -1 gives a far-future date). */
function residency(model: OllamaMonitorRunning): string {
  if (!model.expiresAt) return "Loaded";
  const expires = new Date(model.expiresAt);
  if (Number.isNaN(expires.getTime()) || expires.getFullYear() > new Date().getFullYear() + 1) return "Kept loaded";
  const minutes = Math.round((expires.getTime() - Date.now()) / 60_000);
  return minutes <= 0 ? "Unloading" : `Loaded · ${minutes < 60 ? `${minutes} min` : expires.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/** Where a loaded model runs: all in GPU memory, all in RAM, or split between both. */
function processor(model: OllamaMonitorRunning): string {
  if (!model.sizeVram) return "CPU";
  if (model.sizeVram >= model.size) return "GPU";
  return `${Math.round((model.sizeVram / model.size) * 100)}% GPU`;
}

/** Overview widget for this server's Ollama; renders nothing when Ollama is not installed. */
export default function OllamaWidget() {
  const [status, setStatus] = useState<OllamaMonitorStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => getOllamaMonitorStatus()
      .then((result) => { if (!cancelled) setStatus(result); })
      .catch(() => { if (!cancelled) setStatus(null); });
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_INTERVAL);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  if (!status || (!status.available && status.reason === "not-installed")) return null;

  const loaded = status.available ? new Map(status.running.map((model) => [model.name, model])) : new Map<string, OllamaMonitorRunning>();
  // A model can be loaded under a name absent from the list (removed while in memory): show it too.
  const models = status.available
    ? [...status.models, ...status.running.filter((model) => !status.models.some((item) => item.name === model.name))
      .map((model) => ({ name: model.name, size: model.size, parameterSize: null, quantization: null }))]
    : [];

  return (
    <Panel title="Ollama" bodyClassName="" className="lg:col-span-2" actions={status.available && (
      <span className="flex items-center gap-1.5">
        {status.updateAvailable && <Badge tone="warning" className="!px-1.5 !py-0.5 text-[11px]">Update {status.latestVersion}</Badge>}
        <Badge tone={status.running.length ? "success" : "neutral"} className="!px-1.5 !py-0.5 text-[11px]">{status.running.length}/{status.models.length} loaded</Badge>
      </span>
    )}>
      {!status.available ? (
        <p className="p-4 text-xs text-gray-400">
          {status.reason === "not-running" ? "Ollama is installed but its service is not running." : `Ollama did not answer${status.message ? `: ${status.message}` : "."}`}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-px border-b border-white/10 bg-white/5 text-xs sm:grid-cols-4">
            {[
              ["Version", status.version ?? "—"],
              ["Models", `${status.models.length} · ${formatBytes(status.diskBytes)}`],
              ["In memory", status.running.length ? formatBytes(status.loadedBytes) : "None"],
              ["GPU memory", status.vramBytes ? formatBytes(status.vramBytes) : status.running.length ? "None (CPU)" : "—"],
            ].map(([label, value]) => (
              <div key={label} className="bg-black/40 px-4 py-2">
                <dt className="text-[11px] text-gray-500">{label}</dt>
                <dd className="truncate tabular-nums text-gray-100">{value}</dd>
              </div>
            ))}
          </dl>
          {models.length === 0 ? (
            <p className="p-4 text-xs text-gray-400">No model installed. <Link to="/settings/copilot?tab=ollama" className="underline hover:text-white">Download one</Link></p>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-gray-400">
                    <th scope="col" className="px-4 py-2 text-left font-medium">Model</th>
                    <th scope="col" className="px-4 py-2 text-left font-medium">Parameters</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Size</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">State</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((model) => {
                    const running = loaded.get(model.name);
                    return (
                      <tr key={model.name} className="border-b border-white/5 last:border-0">
                        <td className="max-w-[16rem] px-4 py-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <span role="img" aria-label={running ? "loaded" : "idle"} className={`h-2 w-2 shrink-0 rounded-full ${running ? "bg-emerald-400" : "bg-gray-500"}`} />
                            <span className="truncate font-mono text-gray-100">{model.name}</span>
                          </span>
                        </td>
                        <td className="px-4 py-2 text-gray-400">{[model.parameterSize, model.quantization].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-gray-300">{formatBytes(model.size)}</td>
                        <td className="px-4 py-2 text-right text-gray-400" title={running?.contextLength ? `Context ${running.contextLength.toLocaleString()} tokens` : undefined}>
                          {running ? <span className="text-emerald-300">{residency(running)} · {processor(running)} · {formatBytes(running.size)} in memory</span> : "Idle"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
