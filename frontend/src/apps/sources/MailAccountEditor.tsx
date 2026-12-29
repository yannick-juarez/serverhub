import { useState, type FormEvent } from "react";
import { LuCheck, LuFolder, LuInbox } from "react-icons/lu";
import {
  createMailAccount, testMailAccount, testMailDraft, updateMailAccount,
  type MailAccount, type MailAccountInput, type MailFolder, type MailSecurity,
} from "../../api/mail";
import Alert from "../../ui/Alert";
import Button from "../../ui/Button";
import Checkbox from "../../ui/Checkbox";
import CollapsibleSection from "../../ui/CollapsibleSection";
import Modal from "../../ui/Modal";
import Toggle from "../../ui/Toggle";
import { useToaster } from "../../ui/toaster-context";
import PasswordField from "../../ui/PasswordField";

/** Settings of the usual providers, picked from the address; anything else gets imap./smtp. + its domain. */
type Preset = { id: string; label: string; domains: RegExp; imap: [string, number, MailSecurity]; smtp: [string, number, MailSecurity]; hint?: string };
const PRESETS: Preset[] = [
  { id: "gmail", label: "Gmail / Google Workspace", domains: /^(gmail|googlemail)\.com$/, imap: ["imap.gmail.com", 993, "tls"], smtp: ["smtp.gmail.com", 465, "tls"],
    hint: "Use an app password: Google account → Security → 2-Step Verification → App passwords. IMAP must be on in Gmail's settings." },
  { id: "outlook", label: "Outlook / Microsoft 365", domains: /^(outlook|hotmail|live|msn)\.[a-z.]+$/, imap: ["outlook.office365.com", 993, "tls"], smtp: ["smtp.office365.com", 587, "starttls"],
    hint: "Microsoft accepts passwords only where basic authentication is still allowed (an app password with 2-step verification)." },
  { id: "icloud", label: "iCloud Mail", domains: /^(icloud|me|mac)\.com$/, imap: ["imap.mail.me.com", 993, "tls"], smtp: ["smtp.mail.me.com", 587, "starttls"],
    hint: "Use an app-specific password from account.apple.com → Sign-In and Security." },
  { id: "yahoo", label: "Yahoo Mail", domains: /^(yahoo|ymail)\.[a-z.]+$/, imap: ["imap.mail.yahoo.com", 993, "tls"], smtp: ["smtp.mail.yahoo.com", 465, "tls"],
    hint: "Use an app password generated in Yahoo's account security settings." },
  { id: "fastmail", label: "Fastmail", domains: /^fastmail\.[a-z.]+$/, imap: ["imap.fastmail.com", 993, "tls"], smtp: ["smtp.fastmail.com", 465, "tls"],
    hint: "Use an app password (Settings → Privacy & Security → Integrations)." },
  { id: "ovh", label: "OVHcloud", domains: /^$/, imap: ["ssl0.ovh.net", 993, "tls"], smtp: ["ssl0.ovh.net", 465, "tls"] },
  { id: "gandi", label: "Gandi", domains: /^$/, imap: ["mail.gandi.net", 993, "tls"], smtp: ["mail.gandi.net", 465, "tls"] },
  { id: "custom", label: "Other server", domains: /^$/, imap: ["", 993, "tls"], smtp: ["", 465, "tls"] },
];
const SECURITY: { value: MailSecurity; label: string }[] = [
  { value: "tls", label: "SSL / TLS" }, { value: "starttls", label: "STARTTLS" }, { value: "none", label: "None (clear text)" },
];
const defaultPort = (kind: "imap" | "smtp", security: MailSecurity) => kind === "imap" ? (security === "tls" ? 993 : 143) : (security === "tls" ? 465 : 587);

type ServerDraft = { host: string; port: string; security: MailSecurity; user: string; password: string };
const folderIcon = (folder: MailFolder) => folder.specialUse === "\\Inbox" ? <LuInbox className="h-3.5 w-3.5" /> : <LuFolder className="h-3.5 w-3.5" />;

export default function MailAccountEditor({ initial, onClose, onSaved }: {
  initial?: MailAccount; onClose: () => void; onSaved: (account: MailAccount) => void;
}) {
  const toaster = useToaster();
  const [preset, setPreset] = useState(initial ? "custom" : "");
  const [draft, setDraft] = useState({
    name: initial?.name ?? "", email: initial?.email ?? "", displayName: initial?.displayName ?? "", password: "", signature: initial?.signature ?? "",
    allowSelfSigned: initial?.allowSelfSigned ?? false,
  });
  const server = (value?: MailAccount["imap"]): ServerDraft => ({ host: value?.host ?? "", port: value ? String(value.port) : "", security: value?.security ?? "tls", user: value?.user ?? "", password: "" });
  const [imap, setImap] = useState<ServerDraft>(server(initial?.imap));
  const [smtp, setSmtp] = useState<ServerDraft>(server(initial?.smtp));
  // Folders from the last test; the boxes shown in Mail (empty: all of them).
  const [folders, setFolders] = useState<MailFolder[] | null>(null);
  const [mailboxes, setMailboxes] = useState<string[]>(initial?.mailboxes ?? []);
  const [pending, setPending] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<MailAccount | null>(null);
  const current = created ?? initial;
  const close = () => { if (created) onSaved(created); else onClose(); };
  const inputClass = "w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm outline-none disabled:opacity-60";
  const fieldClass = `mt-1 ${inputClass}`;
  const chosen = PRESETS.find((item) => item.id === preset);
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => { setDraft((previous) => ({ ...previous, [key]: value })); setError(""); };

  /** Fills the servers from the provider; the address's domain gives the user and, for an unknown provider, the host names. */
  const applyPreset = (id: string, email = draft.email) => {
    const item = PRESETS.find((entry) => entry.id === id);
    if (!item) return;
    setPreset(id);
    const domain = email.split("@")[1]?.toLowerCase() ?? "";
    const host = (prefix: string, value: string) => value || (domain ? `${prefix}.${domain}` : "");
    setImap((previous) => ({ ...previous, host: host("imap", item.imap[0]), port: String(item.imap[1]), security: item.imap[2], user: previous.user || email }));
    setSmtp((previous) => ({ ...previous, host: host("smtp", item.smtp[0]), port: String(item.smtp[1]), security: item.smtp[2], user: previous.user || email }));
  };
  const onEmailBlur = () => {
    const email = draft.email.trim().toLowerCase();
    const domain = email.split("@")[1] ?? "";
    if (!domain || initial) return;
    // The address is the login of both servers unless they were typed already.
    setImap((previous) => ({ ...previous, user: previous.user || email }));
    setSmtp((previous) => ({ ...previous, user: previous.user || email }));
    if (!preset || preset === "custom") applyPreset(PRESETS.find((item) => item.domains.test(domain))?.id ?? "custom", email);
  };

  const payload = (): MailAccountInput => {
    const email = draft.email.trim();
    const serverInput = (value: ServerDraft, kind: "imap" | "smtp", password: string) => ({
      host: value.host.trim(), port: Number(value.port) || defaultPort(kind, value.security), security: value.security, user: value.user.trim() || email,
      ...(password ? { password } : {}),
    });
    return {
      name: draft.name.trim(), email, displayName: draft.displayName.trim(), signature: draft.signature, allowSelfSigned: draft.allowSelfSigned, mailboxes,
      imap: serverInput(imap, "imap", imap.password || draft.password),
      smtp: serverInput(smtp, "smtp", smtp.password || draft.password),
    };
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test" ? "test" : "save";
    setPending(action); setError("");
    let saved: MailAccount | null = null;
    try {
      if (action === "test") {
        const checked = await testMailDraft(payload(), current?.id);
        setFolders(checked.folders);
        toaster.success("Mail account reachable", { description: `IMAP and SMTP logins accepted · ${checked.folders.length} folders · ${checked.durationMs} ms · not saved yet` });
        return;
      }
      saved = current ? await updateMailAccount(current.id, payload()) : await createMailAccount(payload());
      setCreated(saved);
      const checked = await testMailAccount(saved.id);
      setFolders(checked.folders);
      toaster.success(`${saved.name} connected`, { description: `${checked.folders.length} folders · open it in Mail or use it in Graph` });
      onSaved({ ...saved, lastCheck: { at: new Date().toISOString(), success: true, error: null } });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "The mail account could not be saved.";
      // Saved but not reachable: the form stays open to fix it (Connect then updates the saved account).
      setError(saved ? `Saved, but the servers did not accept it: ${message}` : message);
    } finally { setPending(null); }
  };

  const serverFields = (label: "IMAP" | "SMTP", value: ServerDraft, change: (next: ServerDraft) => void) => {
    const kind = label === "IMAP" ? "imap" : "smtp";
    const saved = current?.[kind];
    return <fieldset className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <legend className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label === "IMAP" ? "Incoming · IMAP" : "Outgoing · SMTP"}</legend>
      <div className="grid gap-2 sm:grid-cols-[1fr_6rem_9rem]">
        <label className="block text-xs text-slate-300">Server
          <input required value={value.host} disabled={!!pending} placeholder={`${kind}.example.com`} onChange={(event) => change({ ...value, host: event.target.value })} className={`${fieldClass} font-mono`} />
        </label>
        <label className="block text-xs text-slate-300">Port
          <input inputMode="numeric" value={value.port} disabled={!!pending} placeholder={String(defaultPort(kind, value.security))} onChange={(event) => change({ ...value, port: event.target.value.replace(/\D/g, "") })} className={fieldClass} />
        </label>
        <label className="block text-xs text-slate-300">Security
          <select value={value.security} disabled={!!pending} onChange={(event) => {
            const security = event.target.value as MailSecurity;
            change({ ...value, security, port: String(defaultPort(kind, security)) });
          }} className={fieldClass}>
            {SECURITY.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-xs text-slate-300">User
          <input value={value.user} disabled={!!pending} placeholder={draft.email || "Usually the address"} autoComplete="off" onChange={(event) => change({ ...value, user: event.target.value })} className={fieldClass} />
        </label>
        <label className="block text-xs text-slate-300">Password {saved?.hasPassword ? "(empty keeps the saved one)" : "(empty: the password above)"}
          <PasswordField value={value.password} disabled={!!pending} autoComplete="new-password" onChange={(event) => change({ ...value, password: event.target.value })} className="mt-1" inputClassName={inputClass} />
        </label>
      </div>
      {value.security === "none" && <p className="text-[11px] text-amber-300">The password and messages cross the network unencrypted: only for a server of the local network.</p>}
    </fieldset>;
  };

  const toggleBox = (path: string, on: boolean) => setMailboxes((previous) => on ? [...new Set([...previous, path])] : previous.filter((item) => item !== path));

  return <Modal open title={`${initial ? "Edit" : "Connect a"} mail account`} size="md" busy={!!pending} onClose={close}>
    <form onSubmit={(event) => { void submit(event); }} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-slate-300">Address
          <input required type="email" maxLength={320} value={draft.email} disabled={!!pending} placeholder="support@example.com" autoComplete="off"
            onChange={(event) => set("email", event.target.value)} onBlur={onEmailBlur} className={fieldClass} />
        </label>
        <label className="block text-xs text-slate-300">Provider
          <select value={preset} disabled={!!pending} onChange={(event) => applyPreset(event.target.value)} className={fieldClass}>
            {!preset && <option value="">Detected from the address</option>}
            {PRESETS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="block text-xs text-slate-300">Name
          <input maxLength={200} value={draft.name} disabled={!!pending} placeholder={draft.email || "Support inbox"} onChange={(event) => set("name", event.target.value)} className={fieldClass} />
          <span className="mt-1 block text-[11px] text-slate-500">How the account appears in Mail, Sources and Graph.</span>
        </label>
        <label className="block text-xs text-slate-300">Sender name
          <input maxLength={200} value={draft.displayName} disabled={!!pending} placeholder="ServerHub Support" onChange={(event) => set("displayName", event.target.value)} className={fieldClass} />
          <span className="mt-1 block text-[11px] text-slate-500">Shown beside the address in sent messages.</span>
        </label>
      </div>
      <label className="block text-xs text-slate-300">Password {current?.imap.hasPassword ? "(empty keeps the saved one)" : ""}
        <PasswordField value={draft.password} required={!current?.imap.hasPassword && !imap.password} disabled={!!pending} autoComplete="new-password"
          onChange={(event) => set("password", event.target.value)} className="mt-1" inputClassName={inputClass} />
        <span className="mt-1 block text-[11px] text-slate-500">{chosen?.hint ?? "Used for both servers. Encrypted on the server and never shown again."}</span>
      </label>

      <CollapsibleSection title="Servers" defaultOpen={!!initial || preset === "custom"} bodyClassName="border-t border-white/10 p-3">
        <div className="space-y-3">
          {serverFields("IMAP", imap, (next) => { setImap(next); setError(""); })}
          {serverFields("SMTP", smtp, (next) => { setSmtp(next); setError(""); })}
          <Toggle checked={draft.allowSelfSigned} onChange={(value) => set("allowSelfSigned", value)} disabled={!!pending}
            label="Allow self-signed certificates" description="For a mail server of the local network. Otherwise certificates are verified." />
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="Mailboxes shown in Mail" defaultOpen={!!initial?.mailboxes.length} bodyClassName="border-t border-white/10 p-3">
        <div className="space-y-2">
          {!folders ? <p className="text-[11px] text-slate-500">
            {mailboxes.length ? `${mailboxes.length} chosen folder${mailboxes.length > 1 ? "s" : ""} and the inbox. ` : "Every folder of the account. "}
            Test the account to list its folders and choose.
          </p> : <>
            <Toggle checked={!mailboxes.length} disabled={!!pending} onChange={(all) => setMailboxes(all ? [] : folders.filter((folder) => folder.specialUse !== "\\Inbox").map((folder) => folder.path))}
              label="Every folder" description="Off: only the folders ticked below (the inbox is always shown)." />
            {mailboxes.length > 0 && <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-white/10 p-2 sm:grid-cols-2">
              {folders.map((folder) => {
                const inbox = folder.specialUse === "\\Inbox";
                return <div key={folder.path} className="flex items-center gap-2" style={{ paddingLeft: folder.depth * 12 }}>
                  <span className="text-slate-500">{folderIcon(folder)}</span>
                  <Checkbox label={`${folder.name}${folder.unseen ? ` (${folder.unseen})` : ""}`} checked={inbox || mailboxes.includes(folder.path)} disabled={inbox || !!pending}
                    onChange={(event) => toggleBox(folder.path, event.target.checked)} />
                </div>;
              })}
            </div>}
          </>}
        </div>
      </CollapsibleSection>

      <label className="block text-xs text-slate-300">Signature
        <textarea rows={3} maxLength={5000} value={draft.signature} disabled={!!pending} placeholder={"—\nThe support team"} onChange={(event) => set("signature", event.target.value)} className={`${fieldClass} resize-y`} />
        <span className="mt-1 block text-[11px] text-slate-500">Added below new messages and replies.</span>
      </label>

      {error && <Alert tone="danger" title={error} />}
      {current?.lastCheck?.success && !error && !pending && <p className="flex items-center gap-1.5 text-[11px] text-emerald-300"><LuCheck className="h-3.5 w-3.5" /> Last test succeeded · {new Date(current.lastCheck.at).toLocaleString()}</p>}
      <p className="text-[11px] leading-relaxed text-slate-500">Every member of this environment can read and send with this account in Mail; environment administrators manage it here.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={!!pending} onClick={close}>{created ? "Close" : "Cancel"}</Button>
        <Button type="submit" value="test" variant="secondary" loading={pending === "test"} disabled={!!pending}>Test</Button>
        <Button type="submit" value="save" loading={pending === "save"} disabled={!!pending}>{current ? "Save" : "Connect"}</Button>
      </div>
    </form>
  </Modal>;
}
