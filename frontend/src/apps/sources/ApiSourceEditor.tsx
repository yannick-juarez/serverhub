import { useState, type ReactNode } from "react";
import { createApiSource, testApiDraft, updateApiSource, type ApiAuth, type ApiSource, type ApiSourceInput } from "../../api/apis";
import Button from "../../ui/Button";
import Modal from "../../ui/Modal";
import { useToaster } from "../../ui/toaster-context";
import { apiPresets, headersFromText, headersToText } from "./apiPresets";

const inputClass = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-gray-100 outline-none focus:border-white/25";
const AUTH: { value: ApiAuth; label: string }[] = [
  { value: "none", label: "None (open API)" }, { value: "bearer", label: "Bearer token" }, { value: "header", label: "API key in a header" },
  { value: "query", label: "API key in the address" }, { value: "basic", label: "Username and password" },
];

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return <label className="block">
    <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">{label}</span>
    {children}
    {help && <span className="mt-1 block text-xs text-gray-500">{help}</span>}
  </label>;
}

/** A REST API any graph can call: where it is, how to authenticate, how often it may be asked. */
export default function ApiSourceEditor({ initial, onClose, onSaved }: { initial?: ApiSource; onClose: () => void; onSaved: (api: ApiSource) => void }) {
  const [draft, setDraft] = useState({
    name: initial?.name ?? "", baseUrl: initial?.baseUrl ?? "", auth: initial?.auth ?? "none" as ApiAuth, authName: initial?.authName ?? "",
    username: initial?.username ?? "", testPath: initial?.testPath ?? "", interval: String((initial?.minIntervalMs ?? 0) / 1000), headers: headersToText(initial?.headers ?? {}),
  });
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const toaster = useToaster();
  const [error, setError] = useState("");
  const set = (patch: Partial<typeof draft>) => { setDraft((previous) => ({ ...previous, ...patch })); setError(""); };
  const keepsSecret = !!initial?.hasSecret && initial.auth === draft.auth;

  const body = (): ApiSourceInput => ({
    name: draft.name.trim() || "Untitled API", baseUrl: draft.baseUrl.trim(), auth: draft.auth, authName: draft.authName.trim(), username: draft.username.trim(),
    testPath: draft.testPath.trim(), minIntervalMs: Math.round(Number(draft.interval.replace(",", ".") || 0) * 1000), headers: headersFromText(draft.headers),
    ...(secret ? { secret } : {}),
  });
  const run = async (action: "save" | "test") => {
    setBusy(action); setError("");
    try {
      if (action === "save") { onSaved(initial ? await updateApiSource(initial.id, body()) : await createApiSource(body())); return; }
      const result = await testApiDraft(body(), initial?.id);
      toaster.success(`HTTP ${result.status}`, { description: `${result.format === "json" ? "JSON" : "not JSON: Graph reads JSON answers"} · ${result.size.toLocaleString()} bytes · ${result.durationMs} ms` });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The request failed.");
    } finally { setBusy(null); }
  };

  return <Modal open title={initial ? "Edit REST API" : "New REST API"} size="md" busy={busy === "save"} onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void run("save"); }}>
      <p className="text-sm text-gray-400">An API that graphs can call with REST API and API request nodes. Its key is encrypted on this server and never appears in a graph.</p>
      {!initial && <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-500">Start from</span>
        {apiPresets.map((preset) => <Button key={preset.id} size="sm" variant="secondary" title={preset.note} onClick={() => set(preset.values)}>{preset.label}</Button>)}
      </div>}
      <Field label="Name"><input autoFocus className={inputClass} value={draft.name} onChange={(event) => set({ name: event.target.value })} placeholder="Weather API" /></Field>
      <Field label="Address" help="Public http(s) address every path is added to.">
        <input className={`${inputClass} font-mono`} value={draft.baseUrl} onChange={(event) => set({ baseUrl: event.target.value })} placeholder="https://api.example.com/v1" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Authentication">
          <select className={inputClass} value={draft.auth} onChange={(event) => set({ auth: event.target.value as ApiAuth })}>
            {AUTH.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </Field>
        {draft.auth === "header" && <Field label="Header"><input className={`${inputClass} font-mono`} value={draft.authName} onChange={(event) => set({ authName: event.target.value })} placeholder="X-API-Key" /></Field>}
        {draft.auth === "query" && <Field label="Parameter"><input className={`${inputClass} font-mono`} value={draft.authName} onChange={(event) => set({ authName: event.target.value })} placeholder="api_key" /></Field>}
        {draft.auth === "basic" && <Field label="Username"><input className={inputClass} autoComplete="off" value={draft.username} onChange={(event) => set({ username: event.target.value })} /></Field>}
      </div>
      {draft.auth !== "none" && <Field label={draft.auth === "basic" ? "Password" : draft.auth === "bearer" ? "Token" : "Key"} help={keepsSecret ? "Saved. Leave empty to keep it." : "Only sent over HTTPS, to this address."}>
        <input className={inputClass} type="password" autoComplete="new-password" value={secret} placeholder={keepsSecret ? "••••••••" : ""} onChange={(event) => { setSecret(event.target.value); setError(""); }} />
      </Field>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Test path" help="Asked by Test."><input className={`${inputClass} font-mono`} value={draft.testPath} onChange={(event) => set({ testPath: event.target.value })} placeholder="/status" /></Field>
        <Field label="Seconds between requests" help="For APIs limiting their rate; 0: no wait.">
          <input className={inputClass} type="number" min={0} max={60} step="0.1" value={draft.interval} onChange={(event) => set({ interval: event.target.value })} />
        </Field>
      </div>
      <Field label="Other headers" help="Optional, one “Name: value” per line. Not for secrets: they are shown here again.">
        <textarea className={`${inputClass} min-h-16 font-mono`} value={draft.headers} onChange={(event) => set({ headers: event.target.value })} placeholder="Accept-Language: en" />
      </Field>
      {error && <p role="alert" className="break-words text-sm text-rose-300">{error}</p>}
      <div className="flex justify-between gap-2">
        <Button variant="secondary" onClick={() => { void run("test"); }} loading={busy === "test"} disabled={!draft.baseUrl.trim() || !!busy}>Test</Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy === "save"}>Cancel</Button>
          <Button type="submit" loading={busy === "save"} disabled={!draft.name.trim() || !draft.baseUrl.trim() || busy === "test"}>{initial ? "Save" : "Add API"}</Button>
        </div>
      </div>
    </form>
  </Modal>;
}
