import { type ClipboardEvent, type FormEvent, type ReactNode, useState } from "react";
import { LuKeyRound } from "react-icons/lu";
import { createFileSource, readFileSourceHostKey, testFileSource, updateFileSource, type FileProtocol, type FileSource } from "../../api/connections";
import Button from "../../ui/Button";
import Checkbox from "../../ui/Checkbox";
import Modal from "../../ui/Modal";
import PasswordField from "../../ui/PasswordField";
import SegmentedControl from "../../ui/SegmentedControl";
import { useToaster } from "../../ui/toaster-context";
import { FILE_PROTOCOLS, fileSourceDraft, fileSourcePayload, readFileAddress, withFileProtocol, type FileSourceDraft } from "./model";

const inputClass = "w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm outline-none focus:border-white/40 disabled:opacity-60";

function Field({ label, hint, className = "", children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return <label className={`block text-xs text-gray-300 ${className}`}><span className="mb-1 block">{label}</span>{children}
    {hint && <span className="mt-1 block text-[11px] text-gray-500">{hint}</span>}</label>;
}

const PROTOCOL_NOTES: Record<FileProtocol, string> = {
  sftp: "Files over SSH: the usual choice for a Linux server.",
  ftps: "FTP encrypted with TLS. The connection is refused when the server cannot encrypt it.",
  ftp: "Not encrypted: the password and the files can be read on the way. Prefer SFTP or FTPS when the server offers them.",
};

/** Adds or edits an FTP, FTPS or SFTP server, then opened in Files. */
export default function FileSourceEditor({ protocol, initial, onClose, onSaved }: {
  protocol: FileProtocol; initial?: FileSource; onClose: () => void; onSaved: (source: FileSource) => void;
}) {
  const [draft, setDraft] = useState(() => fileSourceDraft(protocol, initial));
  const [pending, setPending] = useState<"save" | "test" | "key" | null>(null);
  const [error, setError] = useState("");
  /** The key was read from the server rather than given by its administrator: to compare before trusting it. */
  const [keyRead, setKeyRead] = useState(false);
  const toaster = useToaster();
  const busy = !!pending;
  const change = (next: FileSourceDraft) => { setDraft(next); setError(""); };
  const set = <K extends keyof FileSourceDraft>(key: K, value: FileSourceDraft[K]) => change({ ...draft, [key]: value });
  const fail = (reason: unknown, fallback: string) => setError(reason instanceof Error ? reason.message : fallback);

  const pasteAddress = (event: ClipboardEvent<HTMLInputElement>) => {
    const next = readFileAddress(draft, event.clipboardData.getData("text"));
    if (!next) return;
    event.preventDefault();
    change(next);
  };
  const readKey = async () => {
    setPending("key"); setError("");
    try {
      const { fingerprint } = await readFileSourceHostKey(draft.host.trim(), Number(draft.port));
      setDraft((previous) => ({ ...previous, hostFingerprint: fingerprint }));
      setKeyRead(true);
    } catch (reason) { fail(reason, "The host key could not be read."); } finally { setPending(null); }
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test" ? "test" : "save";
    setPending(action); setError("");
    try {
      const payload = fileSourcePayload(draft, !!initial);
      if (action === "test") {
        const result = await testFileSource(initial?.id, payload);
        toaster.success("Connection succeeded", { description: `${result.folder} · ${result.entries} item${result.entries === 1 ? "" : "s"} · ${result.durationMs} ms · not saved yet` });
        setPending(null);
      } else onSaved(initial ? await updateFileSource(initial.id, payload) : await createFileSource(payload));
    } catch (reason) { fail(reason, "The connection failed."); setPending(null); }
  };

  const byKey = draft.protocol === "sftp" && draft.auth === "key";
  return <Modal open title={`${initial ? "Edit" : "New"} ${FILE_PROTOCOLS[draft.protocol]} source`} size="sm" busy={busy} onClose={onClose}>
    <form onSubmit={(event) => { void submit(event); }} className="space-y-4">
      <div className="space-y-2">
        <SegmentedControl label="Protocol" value={draft.protocol} onChange={(value) => change(withFileProtocol(draft, { protocol: value }))}
          options={(Object.keys(FILE_PROTOCOLS) as FileProtocol[]).map((value) => ({ value, label: FILE_PROTOCOLS[value] }))} />
        <p className={`text-xs ${draft.protocol === "ftp" ? "text-amber-300" : "text-gray-400"}`}>{PROTOCOL_NOTES[draft.protocol]}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem]">
        <Field label="Server">
          <input autoFocus required className={inputClass} value={draft.host} disabled={busy} placeholder="files.example.com" autoComplete="off" spellCheck={false}
            onPaste={pasteAddress} onChange={(event) => { set("host", event.target.value); setKeyRead(false); }} />
        </Field>
        <Field label="Port">
          <input required type="number" min={1} max={65535} step={1} className={inputClass} value={draft.port} disabled={busy} onChange={(event) => set("port", event.target.value)} />
        </Field>
      </div>

      {draft.protocol === "sftp" && <SegmentedControl label="Log in with" value={draft.auth} onChange={(value) => set("auth", value)}
        options={[{ value: "password", label: "Password" }, { value: "key", label: "Private key" }]} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Username">
          <input required className={inputClass} value={draft.username} disabled={busy} autoComplete="off" spellCheck={false} onChange={(event) => set("username", event.target.value)} />
        </Field>
        {byKey
          ? <Field label={initial?.hasPassphrase ? "Key passphrase (empty keeps the saved one)" : "Key passphrase (optional)"}>
            <PasswordField value={draft.passphrase} disabled={busy || draft.clearPassphrase} noun="passphrase" autoComplete="new-password" inputClassName={inputClass} onChange={(event) => set("passphrase", event.target.value)} />
          </Field>
          : <Field label={initial?.hasPassword ? "Password (empty keeps the saved one)" : "Password"}>
            <PasswordField value={draft.password} required={draft.protocol === "sftp" && !initial?.hasPassword} disabled={busy} autoComplete="new-password" inputClassName={inputClass} onChange={(event) => set("password", event.target.value)} />
          </Field>}
      </div>
      {byKey && <Field label={initial?.hasPrivateKey ? "Private key (empty keeps the saved one)" : "Private key"} hint="The whole file, from -----BEGIN to END-----. It is encrypted on the server and never shown again.">
        <textarea required={!initial?.hasPrivateKey} rows={4} className={`${inputClass} font-mono text-xs`} value={draft.privateKey} disabled={busy} autoComplete="off" spellCheck={false}
          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" onChange={(event) => set("privateKey", event.target.value)} />
      </Field>}
      {byKey && initial?.hasPassphrase && <Checkbox label="The key no longer has a passphrase" checked={draft.clearPassphrase} disabled={busy} onChange={(event) => set("clearPassphrase", event.target.checked)} />}

      {draft.protocol === "sftp" && <div className="space-y-1">
        <Field label="Host key fingerprint">
          <span className="flex gap-2">
            <input required className={`${inputClass} font-mono text-xs`} value={draft.hostFingerprint} disabled={busy} placeholder="SHA256:…" spellCheck={false}
              onChange={(event) => { set("hostFingerprint", event.target.value); setKeyRead(false); }} />
            <Button variant="secondary" className="shrink-0 whitespace-nowrap" disabled={busy || !draft.host.trim() || !draft.port} loading={pending === "key"} onClick={() => { void readKey(); }}>
              <LuKeyRound aria-hidden="true" className="h-4 w-4" /> Read from server</Button>
          </span>
        </Field>
        <p role={keyRead ? "status" : undefined} className={`text-[11px] ${keyRead ? "text-amber-300" : "text-gray-500"}`}>{keyRead
          ? "Read from the server. Compare it with the one your host or administrator gives before saving."
          : "Identifies the server: the connection is refused if another one answers in its place."}</p>
      </div>}

      {draft.protocol === "ftps" && <div className="space-y-3">
        <SegmentedControl label="Encryption" value={draft.implicit ? "implicit" : "explicit"} onChange={(value) => change(withFileProtocol(draft, { implicit: value === "implicit" }))}
          options={[{ value: "explicit", label: "Explicit", tooltip: "The usual one: the connection starts on port 21, then switches to TLS" }, { value: "implicit", label: "Implicit", tooltip: "Older servers, on port 990: TLS from the start" }]} />
        <Checkbox label="Check the certificate of the server" checked={draft.verifyCertificate} disabled={busy} onChange={(event) => set("verifyCertificate", event.target.checked)}
          description={draft.verifyCertificate ? undefined : "Without it, another server could answer in its place and receive the password."} />
        {draft.verifyCertificate && <Field label="CA certificate (PEM, optional)" hint="Only for a self-signed certificate or a private authority.">
          <textarea rows={2} className={`${inputClass} font-mono text-xs`} value={draft.ca} disabled={busy} spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----" onChange={(event) => set("ca", event.target.value)} />
        </Field>}
      </div>}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Folder (optional)" hint="Files stays inside it. Empty: the folder the account opens.">
          <input className={`${inputClass} font-mono`} value={draft.path} disabled={busy} placeholder="/exports" spellCheck={false} onChange={(event) => set("path", event.target.value)} />
        </Field>
        <Field label="Name" hint="Shown in Files.">
          <input className={inputClass} value={draft.name} maxLength={200} disabled={busy} placeholder={draft.host.trim() || "Production server"} onChange={(event) => set("name", event.target.value)} />
        </Field>
      </div>

      {error && <p role="alert" className="break-words text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" value="test" variant="secondary" loading={pending === "test"} disabled={busy}>Test connection</Button>
        <Button type="submit" value="save" loading={pending === "save"} disabled={busy}>{initial ? "Save changes" : "Add source"}</Button>
      </div>
    </form>
  </Modal>;
}
