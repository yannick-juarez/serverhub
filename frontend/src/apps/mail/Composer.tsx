import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { HiOutlinePaperAirplane, HiOutlinePaperClip, HiOutlineXMark } from "react-icons/hi2";
import { LuBold, LuItalic, LuLink, LuList, LuListOrdered, LuQuote, LuRemoveFormatting, LuUnderline } from "react-icons/lu";
import { sendMail, type MailAccount, type OutgoingMessage, type SendResult } from "../../api/mail";
import Alert from "../../ui/Alert";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import Modal from "../../ui/Modal";
import ShortcutKey from "../../ui/ShortcutKey";
import { formatBytes, htmlToText, messageDocument, quoteOf, replyRecipients, subjectFor, textToHtml, type ComposeMode, type ViewMessage } from "./format";

export type ComposeRequest = {
  mode: ComposeMode;
  /** The message replied to or forwarded. */
  original?: ViewMessage;
  accountId?: string;
  /** Prefilled recipients (a new message to someone). */
  to?: string[];
  /** A message of a graph mailbox: marked replied once sent. */
  graphRecord?: { graphId: string; nodeId: string; key: string };
};

type Attachment = { id: string; filename: string; contentType: string; size: number; content: string };
const MAX_BYTES = 7 * 1024 * 1024;
const fieldClass = "min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-neutral-600";
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 items-center gap-3 border-b border-white/10 px-1">
    <span className="w-14 shrink-0 text-xs text-neutral-500">{label}</span>{children}
  </label>;
}

function ToolButton({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  // mousedown keeps the selection in the editor.
  return <button type="button" aria-label={label} title={label} onMouseDown={(event) => event.preventDefault()} onClick={onClick}
    className="rounded p-1.5 text-neutral-400 transition hover:bg-white/10 hover:text-white [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</button>;
}

const readFile = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
  reader.readAsDataURL(file);
});

/** What is typed in the editor, cleaned: only formatting, never styles or scripts pasted from elsewhere. */
function cleanHtml(html: string): string {
  const document = new DOMParser().parseFromString(html, "text/html");
  document.querySelectorAll("script, style, meta, link, iframe, object, embed").forEach((node) => node.remove());
  document.body.querySelectorAll("*").forEach((node) => {
    for (const attribute of [...node.attributes]) {
      const keep = (node.tagName === "A" && attribute.name === "href" && /^(https?:|mailto:)/i.test(attribute.value)) || (node.tagName === "IMG" && attribute.name === "src" && /^data:image\//.test(attribute.value));
      if (!keep) node.removeAttribute(attribute.name);
    }
  });
  return document.body.innerHTML;
}

export default function Composer({ request, accounts, onClose, onSent }: {
  request: ComposeRequest; accounts: MailAccount[]; onClose: () => void; onSent: (result: SendResult, accountId: string) => void;
}) {
  const { mode, original } = request;
  const [accountId, setAccountId] = useState(request.accountId && accounts.some((item) => item.id === request.accountId) ? request.accountId : accounts[0]?.id ?? "");
  const account = accounts.find((item) => item.id === accountId);
  const initial = useMemo(() => {
    const own = accounts.find((item) => item.id === accountId)?.email ?? "";
    const recipients = original ? replyRecipients(mode, original, own) : { to: [], cc: [] };
    return { to: [...(request.to ?? []), ...recipients.to].join(", "), cc: recipients.cc.join(", "), subject: original ? subjectFor(mode, original.subject) : "" };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [to, setTo] = useState(initial.to);
  const [cc, setCc] = useState(initial.cc);
  const [bcc, setBcc] = useState("");
  const [showCc, setShowCc] = useState(!!initial.cc);
  const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState(initial.subject);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [includeQuote, setIncludeQuote] = useState(true);
  const [showQuote, setShowQuote] = useState(mode === "forward");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const quote = useMemo(() => original && mode !== "new" ? quoteOf(mode, original) : null, [original, mode]);
  const totalBytes = attachments.reduce((sum, item) => sum + item.size, 0);

  // The signature of the account, below where the cursor starts; it follows the account chosen until something is typed.
  const signatureHtml = (value?: MailAccount) => value?.signature ? `<br><br><div data-signature>-- <br>${textToHtml(value.signature)}</div>` : "";
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || dirty) return;
    editor.innerHTML = `<div><br></div>${signatureHtml(account)}`;
  }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const target = mode === "new" && !initial.to ? "to" : mode === "forward" ? "to" : "editor";
    if (target === "editor") {
      const editor = editorRef.current;
      editor?.focus();
      const range = document.createRange();
      if (editor?.firstChild) { range.setStart(editor.firstChild, 0); range.collapse(true); window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(range); }
    } else document.getElementById("mail-compose-to")?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const command = (name: string, value?: string) => { editorRef.current?.focus(); document.execCommand(name, false, value); setDirty(true); };
  const addLink = () => {
    const url = window.prompt("Link address", "https://");
    if (url && /^(https?:|mailto:)/i.test(url.trim())) command("createLink", url.trim());
  };
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    // Pasted HTML keeps its structure (bold, lists, links) but none of its styles.
    const html = event.clipboardData.getData("text/html");
    if (!html) return;
    event.preventDefault();
    document.execCommand("insertHTML", false, cleanHtml(html));
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError("");
    const added: Attachment[] = [];
    let bytes = totalBytes;
    for (const file of Array.from(files)) {
      bytes += file.size;
      if (bytes > MAX_BYTES) { setError(`Attachments are limited to ${formatBytes(MAX_BYTES)} in all.`); break; }
      added.push({ id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`, filename: file.name, contentType: file.type || "application/octet-stream", size: file.size, content: await readFile(file) });
    }
    setAttachments((previous) => [...previous, ...added]);
    setDirty(true);
  };

  const send = async () => {
    if (!account) { setError("Choose the account to send from."); return; }
    const body = cleanHtml(editorRef.current?.innerHTML ?? "");
    const bodyText = htmlToText(body);
    const withQuote = includeQuote && quote;
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px">${body}</div>${withQuote ? `<br>${quote.html}` : ""}`;
    const text = `${bodyText}${withQuote ? `\n\n${quote.text}` : ""}`;
    const split = (value: string) => value.split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);
    const message: OutgoingMessage = {
      to: split(to), cc: split(cc), bcc: split(bcc), subject: subject.trim(), html, text,
      attachments: attachments.map(({ filename, contentType, content }) => ({ filename, contentType, content })),
    };
    if (original && mode !== "forward" && original.messageId) {
      message.inReplyTo = original.messageId;
      message.references = [...original.references, original.messageId].filter((item) => /^<[^<>\s]+>$/.test(item)).slice(-20);
    }
    if (original?.origin && mode !== "forward" && original.origin.accountId === account.id) message.original = { folder: original.origin.folder, uid: original.origin.uid };
    if (request.graphRecord && mode !== "forward") message.graphRecord = request.graphRecord;
    if (!message.to.length && !message.cc?.length && !message.bcc?.length) { setError("Add at least one recipient."); return; }
    if (!message.subject && !window.confirm("Send this message without a subject?")) return;
    setSending(true); setError("");
    try { onSent(await sendMail(account.id, message), account.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The message could not be sent."); }
    finally { setSending(false); }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (!sending) void send(); }
  };
  const close = () => { if (dirty && !sending) setConfirmDiscard(true); else onClose(); };
  const title = mode === "reply" ? "Reply" : mode === "replyAll" ? "Reply all" : mode === "forward" ? "Forward" : "New message";

  return <>
    <Modal open title={title} size="lg" busy={sending} onClose={close}>
      <div className="space-y-3" onKeyDown={onKeyDown}>
        <div>
          <Row label="From">
            <select value={accountId} disabled={sending} onChange={(event) => setAccountId(event.target.value)} className={`${fieldClass} cursor-pointer [&>option]:bg-zinc-900`}>
              {!accounts.length && <option value="">No mail account</option>}
              {accounts.map((item) => <option key={item.id} value={item.id}>{item.displayName ? `${item.displayName} <${item.email}>` : item.email}</option>)}
            </select>
          </Row>
          <Row label="To">
            <input id="mail-compose-to" value={to} disabled={sending} onChange={(event) => { setTo(event.target.value); setDirty(true); }} placeholder="name@example.com, …" className={fieldClass} autoComplete="off" />
            <span className="flex shrink-0 gap-1 text-[11px]">
              {!showCc && <button type="button" className="rounded px-1.5 py-0.5 text-neutral-400 hover:bg-white/10 hover:text-white" onClick={() => setShowCc(true)}>Cc</button>}
              {!showBcc && <button type="button" className="rounded px-1.5 py-0.5 text-neutral-400 hover:bg-white/10 hover:text-white" onClick={() => setShowBcc(true)}>Bcc</button>}
            </span>
          </Row>
          {showCc && <Row label="Cc"><input value={cc} disabled={sending} onChange={(event) => { setCc(event.target.value); setDirty(true); }} className={fieldClass} autoComplete="off" /></Row>}
          {showBcc && <Row label="Bcc"><input value={bcc} disabled={sending} onChange={(event) => { setBcc(event.target.value); setDirty(true); }} className={fieldClass} autoComplete="off" /></Row>}
          <Row label="Subject"><input value={subject} disabled={sending} maxLength={998} onChange={(event) => { setSubject(event.target.value); setDirty(true); }} className={`${fieldClass} font-medium`} /></Row>
        </div>

        <div className="rounded-lg border border-white/10 bg-black/30">
          <div className="flex flex-wrap items-center gap-0.5 border-b border-white/10 px-1.5 py-1">
            <ToolButton label="Bold" icon={<LuBold />} onClick={() => command("bold")} />
            <ToolButton label="Italic" icon={<LuItalic />} onClick={() => command("italic")} />
            <ToolButton label="Underline" icon={<LuUnderline />} onClick={() => command("underline")} />
            <span className="mx-1 h-4 w-px bg-white/10" />
            <ToolButton label="Bulleted list" icon={<LuList />} onClick={() => command("insertUnorderedList")} />
            <ToolButton label="Numbered list" icon={<LuListOrdered />} onClick={() => command("insertOrderedList")} />
            <ToolButton label="Quote" icon={<LuQuote />} onClick={() => command("formatBlock", "blockquote")} />
            <ToolButton label="Link" icon={<LuLink />} onClick={addLink} />
            <ToolButton label="Clear formatting" icon={<LuRemoveFormatting />} onClick={() => command("removeFormat")} />
            <span className="flex-1" />
            <button type="button" onClick={() => fileRef.current?.click()} disabled={sending}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs text-neutral-400 hover:bg-white/10 hover:text-white"><HiOutlinePaperClip className="h-3.5 w-3.5" /> Attach</button>
            <input ref={fileRef} type="file" multiple hidden onChange={(event) => { void addFiles(event.target.files); event.target.value = ""; }} />
          </div>
          <div ref={editorRef} role="textbox" aria-multiline="true" aria-label="Message" contentEditable={!sending} suppressContentEditableWarning
            onInput={() => setDirty(true)} onPaste={onPaste}
            className="min-h-[14rem] max-h-[45vh] overflow-y-auto px-4 py-3 text-sm leading-relaxed text-neutral-100 outline-none [&_a]:text-white [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-white/20 [&_blockquote]:pl-3 [&_blockquote]:text-neutral-400 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6 [&_[data-signature]]:text-neutral-400" />
        </div>

        {attachments.length > 0 && <div className="flex flex-wrap gap-2">
          {attachments.map((item) => <span key={item.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] py-1 pl-2.5 pr-1 text-xs text-neutral-200">
            <HiOutlinePaperClip className="h-3.5 w-3.5 text-neutral-500" /><span className="max-w-[14rem] truncate">{item.filename}</span><span className="text-neutral-500">{formatBytes(item.size)}</span>
            <button type="button" aria-label={`Remove ${item.filename}`} className="rounded p-0.5 text-neutral-500 hover:bg-white/10 hover:text-white" onClick={() => setAttachments((previous) => previous.filter((entry) => entry.id !== item.id))}>
              <HiOutlineXMark className="h-3.5 w-3.5" />
            </button>
          </span>)}
        </div>}

        {quote && <div className="rounded-lg border border-white/10">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-neutral-400">
            <label className="flex items-center gap-2"><input type="checkbox" checked={includeQuote} onChange={(event) => setIncludeQuote(event.target.checked)} />
              {mode === "forward" ? "Forwarded message included" : "Original message quoted below"}</label>
            <button type="button" className="ml-auto rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-white" onClick={() => setShowQuote(!showQuote)}>{showQuote ? "Hide" : "Show"}</button>
          </div>
          {showQuote && includeQuote && <iframe title="Quoted message" sandbox="" srcDoc={messageDocument(quote.html, false)} className="h-56 w-full rounded-b-lg bg-white" />}
          {mode === "forward" && (original?.attachments.some((item) => !item.inline) ?? false) && <p className="px-3 pb-2 text-[11px] text-neutral-500">The original attachments are not forwarded: download and attach them again if needed.</p>}
        </div>}

        {error && <Alert tone="danger" title={error} />}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-neutral-500">{account ? `From ${account.email}` : ""}</span>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={sending} onClick={close} aria-keyshortcuts="Escape" title="Discard (Esc)">Discard <ShortcutKey>Esc</ShortcutKey></Button>
            <Button loading={sending} disabled={!account} onClick={() => { void send(); }} aria-keyshortcuts={isMac() ? "Meta+Enter" : "Control+Enter"} title={`Send (${isMac() ? "⌘" : "Ctrl"}+Enter)`}>
              <HiOutlinePaperAirplane className="h-4 w-4" /> Send <ShortcutKey>{isMac() ? "⌘↵" : "Ctrl+↵"}</ShortcutKey>
            </Button>
          </div>
        </div>
      </div>
    </Modal>
    <ConfirmDialog open={confirmDiscard} title="Discard this message?" description="What you wrote will be lost." tone="danger" confirmLabel="Discard"
      onCancel={() => setConfirmDiscard(false)} onConfirm={() => { setConfirmDiscard(false); onClose(); }} />
  </>;
}
