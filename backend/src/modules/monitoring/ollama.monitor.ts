import { status, type OllamaModel, type OllamaRunning } from '../copilot/ollama.service';
import { SYSTEM_OLLAMA } from '../copilot/ollama.upgrade';

/**
 * This server's Ollama for System Monitoring: installed models, those loaded in memory, version.
 * Read-only and without the address or configuration details; administration stays in Settings → Copilot.
 */
export type OllamaMonitorStatus =
  | {
    available: true; version: string | null; latestVersion: string | null; updateAvailable: boolean | null;
    latencyMs: number | null; service: string | null;
    models: OllamaModel[]; running: OllamaRunning[]; diskBytes: number; loadedBytes: number; vramBytes: number;
  }
  | { available: false; reason: 'not-installed' | 'not-running' | 'error'; message?: string };

export async function getOllamaMonitorStatus(): Promise<OllamaMonitorStatus> {
  const result = await status({ environmentId: null, baseUrl: SYSTEM_OLLAMA.replace(/\/+$/, ''), apiKey: '' });
  if (!result.reachable) {
    if (!result.cli) return { available: false, reason: 'not-installed' };
    return result.service && result.service !== 'active'
      ? { available: false, reason: 'not-running' }
      : { available: false, reason: 'error', message: result.error ?? undefined };
  }
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return {
    available: true, version: result.version, latestVersion: result.latestVersion, updateAvailable: result.updateAvailable,
    latencyMs: result.latencyMs, service: result.service,
    models: [...result.models].sort((a, b) => b.size - a.size), running: result.running,
    diskBytes: sum(result.models.map((model) => model.size)),
    loadedBytes: sum(result.running.map((model) => model.size)),
    vramBytes: sum(result.running.map((model) => model.sizeVram)),
  };
}
