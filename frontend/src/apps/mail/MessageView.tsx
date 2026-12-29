import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  HiOutlineArrowDownTray, HiOutlineArrowLeft, HiOutlineArrowUturnLeft, HiOutlineArrowUturnRight, HiOutlineEnvelope, HiOutlineEnvelopeOpen,
  HiOutlineFlag, HiOutlineFolderArrowDown, HiOutlinePaperClip, HiOutlinePhoto, HiOutlineTrash,
} from "react-icons/hi2";
import { LuReplyAll, LuWorkflow } from "react-icons/lu";
import type { MailFolder } from "../../api/mail";
import ShortcutKey from "../../ui/ShortcutKey";
import Button from "../../ui/Button";
import { ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import { UserAvatar } from "../../ui/Users";
import { addressFull, addressText, formatBytes, fullDate, hasRemoteContent, messageDocument, textToHtml, trustedSenders, trustSender, type ViewMessage } from "./format";

/** Keys as the shortcut hints show them (aria-keyshortcuts keeps the key names). */
const KEY_HINTS: Record<string, string> = { Delete: "Del", Escape: "Esc" };

function ActionButton({ label, shortcut, icon, onClick, disabled, active }: { label: string; shortcut?: string; icon: ReactNode; onClick: () => void; disabled?: boolean; active?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active} aria-keyshortcuts={shortcut}
    title={shortcut ? `${label} (${KEY_HINTS[shortcut] ?? shortcut})` : label}
    className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs transition disabled:opacity-40 [&>svg]:h-4 [&>svg]:w-4 ${active ? "text-amber-300 hover:bg-amber-500/10" : "text-neutral-300 hover:bg-white/10 hover:text-white"}`}>
    {icon}<span className="hidden xl:inline">{label}</span>{shortcut && <ShortcutKey>{KEY_HINTS[shortcut] ?? shortcut}</ShortcutKey>}
  </button>;
}

/** The message, sandboxed: no script runs, nothing is loaded from the network unless remote content is allowed. Grows to its content. */
function MessageFrame({ html, allowRemote }: { html: string; allowRemote: boolean }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(240);
  const document = useMemo(() => messageDocument(html, allowRemote), [html, allowRemote]);
  useEffect(() => () => observer.current?.disconnect(), []);
  const measure = () => {
    const inner = frameRef.current?.contentDocument;
    if (!inner?.body) return;
    const update = () => setHeight(Math.max(120, Math.ceil(inner.documentElement.scrollHeight)));
    update();
    // Images arriving later make the message taller.
    observer.current?.disconnect();
    observer.current = new ResizeObserver(update);
    observer.current.observe(inner.body);
  };
  // allow-same-origin only lets this page measure the frame: without allow-scripts, the message cannot use it.
  return <iframe ref={frameRef} title="Message" srcDoc={document} onLoad={measure} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
    referrerPolicy="no-referrer" className="block w-full rounded-lg bg-white" style={{ height }} />;
}

function Recipients({ label, value }: { label: string; value: ViewMessage["to"] }) {
  if (!value.length) return null;
  return <div className="flex min-w-0 gap-1.5 text-xs">
    <span className="shrink-0 text-neutral-500">{label}</span>
    <span className="min-w-0 break-words text-neutral-300">{value.map((item, index) => <span key={`${item.address}-${index}`} title={item.address}>
      {index > 0 && ", "}{item.name ? <>{item.name} <span className="text-neutral-500">&lt;{item.address}&gt;</span></> : item.address}
    </span>)}</span>
  </div>;
}

export type MessageActions = {
  onReply: () => void; onReplyAll: () => void; onForward: () => void;
  onToggleSeen: () => void; onToggleFlag: () => void; onDelete?: () => void;
  onMove?: (folder: string) => void; onDownload?: (index: number) => void; onBack?: () => void; onOpenGraph?: () => void;
};

export default function MessageView({ message, folders, currentFolder, busy, canSend, sourceLabel, actions }: {
  message: ViewMessage; folders: MailFolder[]; currentFolder: string | null; busy: boolean; canSend: boolean;
  /** Set for graph mailboxes: where the message comes from. */
  sourceLabel?: string;
  actions: MessageActions;
}) {
  const sender = message.from[0];
  const remote = useMemo(() => !!message.html && hasRemoteContent(message.html), [message.html]);
  const [allowRemote, setAllowRemote] = useState(false);
  useEffect(() => { setAllowRemote(!!sender && trustedSenders().has(sender.address.toLowerCase())); }, [message.id, sender]);
  const attachments = message.attachments.filter((item) => !item.inline);
  const moveItems: ContextMenuItems = [
    { type: "label", label: "Move to" },
    ...folders.filter((folder) => folder.path !== currentFolder).map((folder) => ({
      id: folder.path, label: `${"\u2002".repeat(folder.depth)}${folder.name}`, onSelect: () => actions.onMove?.(folder.path),
    })),
  ];

  return <article aria-label={message.subject || "(no subject)"} className="flex min-h-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-white/10 px-3 py-1.5">
      {actions.onBack && <ActionButton label="Back" shortcut="Escape" icon={<HiOutlineArrowLeft />} onClick={actions.onBack} />}
      <ActionButton label="Reply" shortcut="R" icon={<HiOutlineArrowUturnLeft />} onClick={actions.onReply} disabled={busy || !canSend} />
      <ActionButton label="Reply all" shortcut="A" icon={<LuReplyAll />} onClick={actions.onReplyAll} disabled={busy || !canSend} />
      <ActionButton label="Forward" shortcut="F" icon={<HiOutlineArrowUturnRight />} onClick={actions.onForward} disabled={busy || !canSend} />
      <span className="mx-1 h-5 w-px bg-white/10" />
      <ActionButton label={message.seen ? "Mark unread" : "Mark read"} shortcut="U" icon={message.seen ? <HiOutlineEnvelope /> : <HiOutlineEnvelopeOpen />} onClick={actions.onToggleSeen} disabled={busy} />
      <ActionButton label={message.flagged ? "Unflag" : "Flag"} shortcut="S" icon={<HiOutlineFlag className={message.flagged ? "fill-amber-400/80" : ""} />} onClick={actions.onToggleFlag} disabled={busy} active={message.flagged} />
      {actions.onMove && folders.length > 1 && <span className="inline-flex items-center text-neutral-300">
        <HiOutlineFolderArrowDown aria-hidden="true" className="ml-1 h-4 w-4" />
        <ContextMenuButton items={moveItems} label="Move to folder" disabled={busy} />
      </span>}
      {actions.onDelete && <ActionButton label="Delete" shortcut="Delete" icon={<HiOutlineTrash />} onClick={actions.onDelete} disabled={busy} />}
      {actions.onOpenGraph && <ActionButton label="Open in Graph" icon={<LuWorkflow />} onClick={actions.onOpenGraph} />}
    </div>

    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl px-4 py-5 sm:px-8">
        <h1 className="break-words text-xl font-semibold leading-snug text-white sm:text-2xl">{message.subject || "(no subject)"}</h1>
        {(message.tags.length > 0 || sourceLabel) && <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {sourceLabel && <span className="inline-flex items-center gap-1 rounded-md border border-violet-400/30 bg-violet-500/10 px-1.5 py-0.5 text-[11px] text-violet-200"><LuWorkflow className="h-3 w-3" />{sourceLabel}</span>}
          {message.tags.map((tag) => <span key={tag} className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[11px] text-neutral-300">{tag}</span>)}
        </div>}

        <div className="mt-4 flex items-start gap-3">
          <UserAvatar name={addressText(sender) || "?"} size="lg" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold text-white">{sender?.name || sender?.address || "Unknown sender"}</span>
              {sender?.name && <span className="text-xs text-neutral-400">{sender.address}</span>}
              <span className="ml-auto text-xs text-neutral-500">{fullDate(message.date)}</span>
            </div>
            <Recipients label="To" value={message.to} />
            <Recipients label="Cc" value={message.cc} />
            {message.replyTo.length > 0 && message.replyTo.some((item) => item.address !== sender?.address) && <Recipients label="Reply to" value={message.replyTo} />}
          </div>
        </div>

        {remote && !allowRemote && <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-neutral-300">
          <HiOutlinePhoto className="h-4 w-4 shrink-0 text-neutral-400" />
          <span className="min-w-0 flex-1">Remote images are blocked: loading them tells the sender you opened this message.</span>
          <Button size="sm" variant="secondary" onClick={() => setAllowRemote(true)}>Load images</Button>
          {sender?.address && <Button size="sm" variant="secondary" onClick={() => { trustSender(sender.address); setAllowRemote(true); }}>Always from {sender.address}</Button>}
        </div>}

        <div className="mt-4">
          {message.html
            ? <MessageFrame html={message.html} allowRemote={allowRemote} />
            : <div className="rounded-lg border border-white/10 bg-white/[0.02] px-5 py-4 text-sm leading-relaxed text-neutral-200 [&_a]:text-white [&_a]:underline"
              style={{ overflowWrap: "anywhere" }} dangerouslySetInnerHTML={{ __html: textToHtml(message.text || "") || '<span class="text-neutral-500">This message has no text.</span>' }} />}
        </div>

        {(attachments.length > 0 || message.attachmentNames.length > 0) && <section aria-label="Attachments" className="mt-5">
          <h2 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
            <HiOutlinePaperClip className="h-3.5 w-3.5" />{attachments.length || message.attachmentNames.length} attachment{(attachments.length || message.attachmentNames.length) > 1 ? "s" : ""}
          </h2>
          <div className="flex flex-wrap gap-2">
            {attachments.map((item) => <button key={item.index} type="button" disabled={!actions.onDownload} onClick={() => actions.onDownload?.(item.index)}
              title={`Download ${item.filename}`}
              className="flex max-w-xs items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-left text-xs transition hover:border-white/25 hover:bg-white/[0.07] disabled:cursor-default">
              <HiOutlineArrowDownTray className="h-4 w-4 shrink-0 text-neutral-300" />
              <span className="min-w-0"><span className="block truncate text-neutral-200">{item.filename}</span><span className="block text-[11px] text-neutral-500">{formatBytes(item.size)}</span></span>
            </button>)}
            {!attachments.length && message.attachmentNames.map((name) => <span key={name} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-neutral-300">
              <HiOutlinePaperClip className="h-4 w-4 text-neutral-500" />{name}
            </span>)}
          </div>
        </section>}

        {canSend && <div className="mt-6 flex flex-wrap gap-2 border-t border-white/10 pt-4">
          <Button variant="secondary" disabled={busy} onClick={actions.onReply} aria-keyshortcuts="R"><HiOutlineArrowUturnLeft className="h-4 w-4" /> Reply to {addressText((message.replyTo.length ? message.replyTo : message.from)[0]) || "sender"} <ShortcutKey>R</ShortcutKey></Button>
          {(message.to.length + message.cc.length > 1) && <Button variant="secondary" disabled={busy} onClick={actions.onReplyAll} aria-keyshortcuts="A"><LuReplyAll className="h-4 w-4" /> Reply all <ShortcutKey>A</ShortcutKey></Button>}
          <Button variant="secondary" disabled={busy} onClick={actions.onForward} aria-keyshortcuts="F"><HiOutlineArrowUturnRight className="h-4 w-4" /> Forward <ShortcutKey>F</ShortcutKey></Button>
        </div>}
        {message.listUnsubscribe && <p className="mt-4 text-[11px] text-neutral-600" title={message.listUnsubscribe}>Mailing list message · {addressFull(sender ?? { name: "", address: "" })}</p>}
      </div>
    </div>
  </article>;
}
