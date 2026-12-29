import { type FormEvent, useState } from "react";
import {
  createDbConnection, testDbConnection, updateSavedDbConnection,
  type DatabaseConnection, type DatabaseConnectionInput,
} from "../../api/connections";
import Modal from "../../ui/Modal";
import Button from "../../ui/Button";
import { useToaster } from "../../ui/toaster-context";
import { databaseDraft, databasePayload, type DatabaseDraft } from "./model";
import PasswordField from "../../ui/PasswordField";

type TextDraftKey = { [K in keyof DatabaseDraft]: string extends DatabaseDraft[K] ? K : never }[keyof DatabaseDraft];

export default function DatabaseConnectionEditor({ engine, initial, onClose, onSaved }: {
  engine: DatabaseConnectionInput["engine"]; initial?: DatabaseConnection;
  onClose: () => void; onSaved: (connection: DatabaseConnection) => void;
}) {
  const [draft, setDraft] = useState(() => databaseDraft(engine, initial));
  const [pending, setPending] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState("");
  const toaster = useToaster();
  const set = <K extends keyof DatabaseDraft>(field: K, value: DatabaseDraft[K]) => {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setError("");
  };
  const inputClass = "w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm outline-none";
  const fieldClass = `mt-1 ${inputClass}`;
  const field = (key: TextDraftKey, label: string, type = "text", required = false) => (
    <label className="block text-xs text-slate-300">{label}
      {type === "password" ? <PasswordField value={String(draft[key])} required={required} disabled={!!pending} autoComplete="new-password"
        onChange={(event) => set(key, event.target.value)} className="mt-1" inputClassName={inputClass} /> :
      <input type={type} value={String(draft[key])} required={required} disabled={!!pending}
        min={type === "number" ? 1 : undefined} max={type === "number" ? 65535 : undefined}
        step={type === "number" ? 1 : undefined} autoComplete="off"
        onChange={(event) => set(key, event.target.value)} className={fieldClass} />}
    </label>
  );
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test" ? "test" : "save";
    setPending(action); setError("");
    try {
      const payload = databasePayload(draft, engine, Boolean(initial));
      if (action === "test") {
        const checked = await testDbConnection(initial?.db_id, payload);
        toaster.success("Connection succeeded", { description: `${checked.durationMs} ms · not saved yet` });
      } else {
        const saved = initial?.db_id ? await updateSavedDbConnection(initial.db_id, payload) : await createDbConnection(payload);
        onSaved(saved);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Database connection failed.");
    } finally { setPending(null); }
  };
  return <Modal open title={`${initial ? "Edit" : "New"} ${engine === "mysql" ? "MySQL / MariaDB" : "PostgreSQL"} connection`} size="md" busy={!!pending} onClose={onClose}>
    <p className="text-xs text-slate-400">Saved in this environment. SQL permissions are those of the database account; testing executes SELECT 1.</p>
    <form onSubmit={(event) => { void submit(event); }} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {field("name", "Connection name", "text", true)}
        {field("database", "Database (optional)")}
        {field("host", draft.useSsh ? "Database host as seen from the SSH server" : "Database host", "text", true)}
        {field("port", "Database port", "number", true)}
        {field("username", "Database username", "text", true)}
        {field("password", initial?.hasPassword ? "Password (empty keeps saved password)" : "Database password", "password")}
      </div>
      {initial && <label className="flex gap-2 text-xs"><input type="checkbox" checked={draft.clearPassword} disabled={!!pending} onChange={(event) => set("clearPassword", event.target.checked)} />Clear saved database password</label>}
      <label className="block text-xs">Database TLS
        <select value={draft.tls} disabled={!!pending} onChange={(event) => set("tls", event.target.value === "verify" ? "verify" : "disabled")} className={fieldClass}>
          <option value="verify">Verify certificate and hostname</option><option value="disabled">Disabled (unencrypted database connection)</option>
        </select>
      </label>
      {draft.tls === "verify" && <label className="block text-xs">Custom CA certificate (PEM, optional)
        <textarea value={draft.ca} disabled={!!pending} onChange={(event) => set("ca", event.target.value)} className={fieldClass} rows={3} />
      </label>}
      <label className="flex gap-2 text-xs"><input type="checkbox" checked={draft.useSsh} disabled={!!pending} onChange={(event) => set("useSsh", event.target.checked)} />Connect through an SSH tunnel</label>
      {draft.useSsh && <div className="space-y-3 rounded-lg border border-white/10 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {field("sshHost", "SSH server", "text", true)}{field("sshPort", "SSH port", "number", true)}
          {field("sshUser", "SSH username", "text", true)}{field("fingerprint", "Verified SSH host fingerprint (SHA256:...)", "text", true)}
        </div>
        <p className="text-xs text-slate-400">Get the host key fingerprint from your server administrator through a trusted channel. Unknown or changed keys are rejected.</p>
        <label className="block text-xs">SSH authentication
          <select value={draft.auth} disabled={!!pending} onChange={(event) => set("auth", event.target.value === "key" ? "key" : "password")} className={fieldClass}>
            <option value="password">Password</option><option value="key">Private key</option>
          </select>
        </label>
        {draft.auth === "password" ? field("sshPassword", initial?.ssh?.hasPassword ? "SSH password (empty keeps saved password)" : "SSH password", "password", !initial?.ssh?.hasPassword) : <>
          <label className="block text-xs">SSH private key {initial?.ssh?.hasPrivateKey ? "(empty keeps saved key)" : ""}
            <textarea value={draft.privateKey} required={!initial?.ssh?.hasPrivateKey} disabled={!!pending} autoComplete="off"
              onChange={(event) => set("privateKey", event.target.value)} className={fieldClass} rows={4} />
          </label>
          {field("passphrase", initial?.ssh?.hasPassphrase ? "Key passphrase (empty keeps saved passphrase)" : "Key passphrase (optional)", "password")}
          {initial?.ssh?.hasPassphrase && <label className="flex gap-2 text-xs"><input type="checkbox" checked={draft.clearPassphrase} disabled={!!pending} onChange={(event) => set("clearPassphrase", event.target.checked)} />Clear saved passphrase</label>}
        </>}
      </div>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={!!pending} onClick={onClose}>Cancel</Button>
        <Button type="submit" value="test" variant="secondary" loading={pending === "test"} disabled={!!pending}>Test connection</Button>
        <Button type="submit" value="save" loading={pending === "save"} disabled={!!pending}>Save connection</Button>
      </div>
    </form>
  </Modal>;
}
