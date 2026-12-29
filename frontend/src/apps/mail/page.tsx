import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  HiOutlineArchiveBox, HiOutlineArrowPath, HiOutlineArrowTopRightOnSquare, HiOutlineEnvelope, HiOutlineExclamationTriangle, HiOutlineFlag, HiOutlineFolder,
  HiOutlineInbox, HiOutlinePaperAirplane, HiOutlinePencilSquare, HiOutlinePlus, HiOutlineTrash,
} from "react-icons/hi2";
import { LuMailCheck, LuWorkflow } from "react-icons/lu";
import {
  countMailReviews, deleteMessages, downloadAttachment, fetchGraphMailState, fetchMailAccounts, fetchMailFolders, fetchMessage, fetchMessages, moveMessages,
  setGraphMailState, setMessageFlags, type Address, type FullMessage, type GraphMailState, type MailAccount, type MailFolder, type MessageSummary,
} from "../../api/mail";
import { fetchGraphMailSources, fetchGraphOutputRows, type GraphMailSource } from "../../api/graphs";
import { useAppHeader } from "../../components/Header/appHeader";
import { useEnvironments } from "../../core/environments/context";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import Alert from "../../ui/Alert";
import AppToolbar from "../../ui/AppToolbar";
import Button from "../../ui/Button";
import EmptyState from "../../ui/EmptyState";
import type { FilePickerItem } from "../../ui/FilePicker";
import ScrollArea from "../../ui/ScrollArea";
import SearchBar from "../../ui/SearchBar";
import SegmentedControl from "../../ui/SegmentedControl";
import ShortcutKey from "../../ui/ShortcutKey";
import LoadingView from "../../ui/LoadingView";
import Skeleton from "../../ui/Skeleton";
import { app as graphApp } from "../graph/app";
import { useToaster } from "../../ui/toaster-context";
import Composer, { type ComposeRequest } from "./Composer";
import ReviewSection from "./ReviewSection";
import MessageList, { type ListItem } from "./MessageList";
import MessageView from "./MessageView";
import type { ComposeMode, ViewMessage } from "./format";
import { environmentStorage } from "../../core/environments/storage";

const PAGE = 50;
const POLL_MS = 90_000;
const LAST_KEY = "serverhub.mail.last";
const RECENT_KEY = "serverhub.mail.recent";
const selectClass = "rounded-md border border-white/10 bg-zinc-900 px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-white/30 disabled:opacity-50";

type Filter = "all" | "unread" | "flagged";
type Source = { kind: "account"; accountId: string } | { kind: "graph"; graphId: string; nodeId: string };
/** The section of messages written by graphs, in the mailbox picker. */
const REVIEW_KEY = "review";
const sourceKey = (source: Source) => source.kind === "account" ? `account:${source.accountId}` : `graph:${source.graphId}:${source.nodeId}`;
function parseSource(key: string | null): Source | null {
  if (!key) return null;
  if (key.startsWith("account:")) return { kind: "account", accountId: key.slice(8) };
  const [graphId, nodeId] = key.startsWith("graph:") ? key.slice(6).split(":") : [];
  return graphId && nodeId ? { kind: "graph", graphId, nodeId } : null;
}

const FOLDER_ICONS: Record<string, typeof HiOutlineInbox> = {
  "\\Inbox": HiOutlineInbox, "\\Sent": HiOutlinePaperAirplane, "\\Drafts": HiOutlinePencilSquare, "\\Trash": HiOutlineTrash,
  "\\Junk": HiOutlineExclamationTriangle, "\\Archive": HiOutlineArchiveBox, "\\All": HiOutlineArchiveBox, "\\Flagged": HiOutlineFlag,
};
const folderLabel = (folder: MailFolder) => folder.specialUse === "\\Inbox" ? "Inbox" : folder.name;

// ── Messages from IMAP and from graphs, as the list and the reading pane need them ─────────────────

const summaryItem = (message: MessageSummary): ListItem => ({
  id: String(message.uid), subject: message.subject, from: message.from, to: message.to, date: message.date, snippet: message.snippet,
  seen: message.seen, flagged: message.flagged, answered: message.answered, hasAttachments: message.hasAttachments, tags: [],
});
const fullView = (message: FullMessage, accountId: string): ViewMessage => ({
  id: String(message.uid), subject: message.subject, date: message.date, from: message.from, to: message.to, cc: message.cc, replyTo: message.replyTo,
  html: message.html, text: message.text, seen: message.seen, flagged: message.flagged, answered: message.answered,
  messageId: message.messageId, references: message.references, attachments: message.attachments, attachmentNames: [], tags: [],
  listUnsubscribe: message.listUnsubscribe, origin: { accountId, folder: message.folder, uid: message.uid },
});

type GraphMessage = { item: ListItem; view: ViewMessage; key: string };
const text = (value: unknown): string => value === null || value === undefined ? "" : String(value).trim();
const list = (value: unknown): string[] => Array.isArray(value) ? value.map(text).filter(Boolean) : text(value) ? text(value).split(/[,;]/).map((item) => item.trim()).filter(Boolean) : [];
function parseAddress(value: string, name = ""): Address {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value);
  return match ? { name: match[1].trim() || name, address: match[2].trim().toLowerCase() } : { name, address: value.trim().toLowerCase() };
}
const stripTags = (html: string) => html.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** One row of a Mail output, with the state Mail keeps for it (read, flagged, replied). */
function graphMessage(row: Record<string, unknown>, position: number, state: GraphMailState | undefined): GraphMessage {
  const key = text(row.key) || `#${position}`;
  const from = text(row.from) ? [parseAddress(text(row.from), text(row.fromName))] : [];
  const replyTo = text(row.replyTo) ? [parseAddress(text(row.replyTo))] : [];
  const html = text(row.html) || null;
  const body = text(row.text);
  const seen = state?.seen ?? row.read === true;
  const flagged = state?.flagged ?? row.flagged === true;
  const answered = !!state?.repliedAt || row.answered === true;
  const date = text(row.date);
  const uid = Number(row.uid);
  const origin = text(row.accountId) && text(row.folder) && Number.isInteger(uid) && uid > 0 ? { accountId: text(row.accountId), folder: text(row.folder), uid } : null;
  const to = list(row.to).map((item) => parseAddress(item));
  const attachments = list(row.attachments);
  return {
    key,
    item: { id: key, subject: text(row.subject), from: from[0] ?? null, to, date, snippet: (body || stripTags(html ?? "")).slice(0, 220),
      seen, flagged, answered, hasAttachments: attachments.length > 0, tags: list(row.tags) },
    view: { id: key, subject: text(row.subject), date, from, to, cc: list(row.cc).map((item) => parseAddress(item)), replyTo, html, text: body, seen, flagged, answered,
      messageId: text(row.messageId), references: [], attachments: [], attachmentNames: attachments, tags: list(row.tags), listUnsubscribe: null, origin },
  };
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function MailPage() {
  useDocumentTitle("MAIL - SERVERHUB");
  const { active, isAppEnabled, canSet } = useEnvironments();
  return <MailApp key={active?.id ?? "none"} canManage={canSet("sources")} graphAvailable={isAppEnabled("graph")} />;
}

function MailApp({ canManage, graphAvailable }: { canManage: boolean; graphAvailable: boolean }) {
  const navigate = useNavigate();
  const toaster = useToaster();
  const [searchParams, setSearchParams] = useSearchParams();
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null);
  const [graphSources, setGraphSources] = useState<GraphMailSource[]>([]);
  const [sourcesError, setSourcesError] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [folders, setFolders] = useState<MailFolder[]>([]);
  // The folder belongs to the mailbox it was chosen in: switching accounts never reads the previous account's folder.
  const [folderState, setFolderState] = useState<{ key: string; path: string } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");

  const [items, setItems] = useState<ListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [graphMessages, setGraphMessages] = useState<GraphMessage[]>([]);
  const [graphWarnings, setGraphWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  /** The list last read (or that failed), as `listKey`: until it is the one asked for, an empty list means nothing yet. */
  const [loadedList, setLoadedList] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<ViewMessage | null>(null);
  const [messageLoading, setMessageLoading] = useState(false);
  const [messageError, setMessageError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [composer, setComposer] = useState<ComposeRequest | null>(null);
  /** Messages written by graphs, waiting for approval: shown in place of a mailbox. */
  const [reviewing, setReviewing] = useState(() => searchParams.has("review"));
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!searchParams.has("review")) return;
    setReviewing(true);
    setSearchParams((params) => { params.delete("review"); return params; }, { replace: true });
  }, [searchParams, setSearchParams]);
  useEffect(() => {
    if (reviewing) return; // The section counts them itself.
    const count = () => { if (document.visibilityState === "visible") countMailReviews().then((result) => setWaiting(result.waiting)).catch(() => undefined); };
    count();
    const timer = window.setInterval(count, POLL_MS);
    window.addEventListener("focus", count);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", count); };
  }, [reviewing]);
  const listRequest = useRef(0);
  const messageRequest = useRef(0);

  const key = source ? sourceKey(source) : "";
  const folder = folderState?.key === key ? folderState.path : null;
  /** What the list should show; null while the mailbox or its folder is not known. Graph mailboxes are filtered here, not read again. */
  const listKey = source?.kind === "graph" ? key : source && folder ? JSON.stringify([key, folder, filter, search]) : null;
  const account = source?.kind === "account" ? accounts?.find((item) => item.id === source.accountId) ?? null : null;
  const graphSource = source?.kind === "graph" ? graphSources.find((item) => item.graphId === source.graphId && item.nodeId === source.nodeId) ?? null : null;
  const currentFolder = folders.find((item) => item.path === folder) ?? null;
  const showRecipients = currentFolder?.specialUse === "\\Sent" || currentFolder?.specialUse === "\\Drafts";

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  // ── Sources: accounts of Sources, Mail outputs of graphs ─────────────────────
  const loadSources = useCallback(async () => {
    try {
      const [mailAccounts, mailGraphs] = await Promise.all([
        fetchMailAccounts().then((result) => result.accounts),
        graphAvailable ? fetchGraphMailSources().catch(() => []) : Promise.resolve([]),
      ]);
      setAccounts(mailAccounts);
      setGraphSources(mailGraphs);
      setSourcesError("");
    } catch (reason) {
      setAccounts((previous) => previous ?? []);
      setSourcesError(reason instanceof Error ? reason.message : "Unable to load mail accounts.");
    }
  }, [graphAvailable]);
  useEffect(() => { void loadSources(); }, [loadSources]);

  // The mailbox opened: from the address (?account= from Sources, ?graph= from Graph), the last one, or the first.
  // Before paint: the page never shows accounts without the mailbox chosen among them.
  useLayoutEffect(() => {
    if (!accounts) return;
    const requested = searchParams.get("account") ? `account:${searchParams.get("account")}` : searchParams.get("graph") ? `graph:${searchParams.get("graph")}` : null;
    if (requested) setSearchParams((params) => { params.delete("account"); params.delete("graph"); return params; }, { replace: true });
    const exists = (candidate: Source | null) => !!candidate && (candidate.kind === "account"
      ? accounts.some((item) => item.id === candidate.accountId)
      : graphSources.some((item) => item.graphId === candidate.graphId && item.nodeId === candidate.nodeId));
    setSource((previous) => {
      const wanted = parseSource(requested);
      if (wanted && exists(wanted)) return wanted;
      if (previous && exists(previous)) return previous;
      const last = parseSource(environmentStorage.getItem(LAST_KEY));
      if (exists(last)) return last;
      if (accounts[0]) return { kind: "account", accountId: accounts[0].id };
      if (graphSources[0]) return { kind: "graph", graphId: graphSources[0].graphId, nodeId: graphSources[0].nodeId };
      return null;
    });
  }, [accounts, graphSources]); // eslint-disable-line react-hooks/exhaustive-deps

  const openSource = useCallback((next: Source) => {
    setSource(next); setReviewing(false);
    environmentStorage.setItem(LAST_KEY, sourceKey(next));
  }, []);

  // A new mailbox starts afresh.
  useEffect(() => {
    setItems([]); setTotal(0); setSelectedId(null); setMessage(null); setListError(""); setMessageError(""); setGraphMessages([]); setGraphWarnings([]);
    setFolders([]); setFilter("all"); setQuery(""); setSearch("");
  }, [key]);

  // ── Folders of an account ───────────────────────────────────────────────
  const loadFolders = useCallback(async (accountId: string) => {
    const owner = `account:${accountId}`;
    const pick = (list: MailFolder[]) => (previous: { key: string; path: string } | null) => {
      if (previous?.key === owner && list.some((item) => item.path === previous.path)) return previous;
      const remembered = environmentStorage.getItem(`${LAST_KEY}.folder.${accountId}`);
      const path = remembered && list.some((item) => item.path === remembered) ? remembered : list.find((item) => item.specialUse === "\\Inbox")?.path ?? list[0]?.path ?? "INBOX";
      return { key: owner, path };
    };
    try {
      const list = await fetchMailFolders(accountId);
      setFolders(list);
      setFolderState(pick(list));
    } catch (reason) {
      setListError(reason instanceof Error ? reason.message : "The folders could not be read.");
      setFolderState((previous) => previous?.key === owner ? previous : { key: owner, path: "INBOX" });
    }
  }, []);
  useEffect(() => { if (source?.kind === "account") void loadFolders(source.accountId); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseFolder = (path: string) => {
    setFolderState({ key, path }); setSelectedId(null); setMessage(null);
    if (source?.kind === "account") environmentStorage.setItem(`${LAST_KEY}.folder.${source.accountId}`, path);
  };

  // ── Lists ────────────────────────────────────────────────────────────────
  const loadAccountList = useCallback(async (silent = false) => {
    if (source?.kind !== "account" || !folder) return;
    const request = ++listRequest.current;
    if (!silent) { setLoading(true); setListError(""); }
    try {
      const page = await fetchMessages(source.accountId, folder, { limit: PAGE, filter: filter === "all" ? undefined : filter, search: search || undefined });
      if (request !== listRequest.current) return;
      setItems((previous) => {
        const fresh = page.messages.map(summaryItem);
        // A silent refresh keeps the pages loaded below the first one.
        if (!silent) return fresh;
        const seen = new Set(fresh.map((item) => item.id));
        const lowest = Math.min(...fresh.map((item) => Number(item.id)));
        return [...fresh, ...previous.filter((item) => !seen.has(item.id) && Number(item.id) < lowest)];
      });
      setTotal(page.total);
      setFolders((previous) => previous.map((item) => item.path === folder ? { ...item, unseen: page.unseen, messages: filter === "all" && !search ? page.total : item.messages } : item));
      if (silent) setListError("");
    } catch (reason) {
      if (request === listRequest.current && !silent) setListError(reason instanceof Error ? reason.message : "The messages could not be read.");
    } finally {
      if (request === listRequest.current) { setLoading(false); setLoadedList(listKey); }
    }
  }, [source, folder, filter, search, listKey]);

  const loadGraphList = useCallback(async (silent = false) => {
    if (source?.kind !== "graph") return;
    const request = ++listRequest.current;
    if (!silent) { setLoading(true); setListError(""); }
    try {
      const [output, state] = await Promise.all([fetchGraphOutputRows(source.graphId, source.nodeId), fetchGraphMailState(source.graphId, source.nodeId).catch(() => ({}))]);
      if (request !== listRequest.current) return;
      const seenKeys = new Set<string>();
      const messages = output.rows.map((row, position) => graphMessage(row, position, (state as Record<string, GraphMailState>)[text(row.key)]))
        .filter((entry) => !seenKeys.has(entry.key) && (seenKeys.add(entry.key), true))
        .sort((a, b) => (Date.parse(b.item.date) || 0) - (Date.parse(a.item.date) || 0));
      setGraphMessages(messages);
      setGraphWarnings(output.warnings);
      if (silent) setListError("");
    } catch (reason) {
      if (request === listRequest.current && !silent) setListError(reason instanceof Error ? reason.message : "The graph could not run.");
    } finally {
      if (request === listRequest.current) { setLoading(false); setLoadedList(sourceKey(source)); }
    }
  }, [source]);

  useEffect(() => { void loadAccountList(); }, [loadAccountList]);
  useEffect(() => { void loadGraphList(); }, [loadGraphList]);

  // Graph mailboxes are filtered and searched here: the graph gives every row at once.
  const graphItems = useMemo(() => {
    if (source?.kind !== "graph") return [];
    const needle = search.toLowerCase();
    return graphMessages.map((entry) => entry.item).filter((item) => (filter === "all" || (filter === "unread" ? !item.seen : item.flagged))
      && (!needle || `${item.subject} ${item.from?.name ?? ""} ${item.from?.address ?? ""} ${item.snippet} ${item.tags.join(" ")}`.toLowerCase().includes(needle)));
  }, [source, graphMessages, filter, search]);
  const [graphShown, setGraphShown] = useState(200);
  useEffect(() => setGraphShown(200), [key, filter, search]);
  const shownItems = source?.kind === "graph" ? graphItems.slice(0, graphShown) : items;
  const shownTotal = source?.kind === "graph" ? graphItems.length : total;
  const unreadCount = source?.kind === "graph" ? graphMessages.filter((entry) => !entry.item.seen).length : currentFolder?.unseen ?? 0;

  const refresh = useCallback(() => {
    if (source?.kind === "account") { void loadAccountList(); void loadFolders(source.accountId); }
    else void loadGraphList();
  }, [source, loadAccountList, loadGraphList, loadFolders]);

  // New mail: the first page is read again every 90 seconds and when coming back to the tab.
  useEffect(() => {
    if (source?.kind !== "account") return;
    // Not over a list being read: the silent refresh would take its place, and hide its error.
    const tick = () => { if (document.visibilityState === "visible" && !loading) void loadAccountList(true); };
    const timer = window.setInterval(tick, POLL_MS);
    window.addEventListener("focus", tick);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [source, loadAccountList, loading]);

  const loadMore = async () => {
    if (source?.kind === "graph") { setGraphShown((count) => count + 200); return; }
    if (source?.kind !== "account" || !folder) return;
    setLoadingMore(true);
    try {
      const page = await fetchMessages(source.accountId, folder, { offset: items.length, limit: PAGE, filter: filter === "all" ? undefined : filter, search: search || undefined });
      setItems((previous) => [...previous, ...page.messages.map(summaryItem).filter((item) => !previous.some((entry) => entry.id === item.id))]);
      setTotal(page.total);
    } catch (reason) {
      toaster.error("More messages could not be read", { description: reason instanceof Error ? reason.message : undefined });
    } finally { setLoadingMore(false); }
  };

  // ── One message ──────────────────────────────────────────────────────────
  const patchItem = useCallback((id: string, changes: Partial<Pick<ListItem, "seen" | "flagged" | "answered">>) => {
    setItems((previous) => previous.map((item) => item.id === id ? { ...item, ...changes } : item));
    setGraphMessages((previous) => previous.map((entry) => entry.key === id ? { ...entry, item: { ...entry.item, ...changes }, view: { ...entry.view, ...changes } } : entry));
    setMessage((previous) => previous?.id === id ? { ...previous, ...changes } : previous);
  }, []);

  const open = useCallback(async (item: ListItem) => {
    setSelectedId(item.id);
    setMessageError("");
    const request = ++messageRequest.current;
    if (source?.kind === "account" && folder) {
      setMessageLoading(true);
      try {
        const full = await fetchMessage(source.accountId, folder, Number(item.id));
        if (request !== messageRequest.current) return;
        setMessage(fullView(full, source.accountId));
        if (!item.seen) {
          patchItem(item.id, { seen: true });
          setFolders((previous) => previous.map((entry) => entry.path === folder ? { ...entry, unseen: Math.max(0, entry.unseen - 1) } : entry));
        }
      } catch (reason) {
        if (request === messageRequest.current) { setMessage(null); setMessageError(reason instanceof Error ? reason.message : "The message could not be opened."); }
      } finally { if (request === messageRequest.current) setMessageLoading(false); }
      return;
    }
    if (source?.kind !== "graph") return;
    const entry = graphMessages.find((candidate) => candidate.key === item.id);
    if (!entry) return;
    setMessage({ ...entry.view, seen: true });
    if (!entry.item.seen) {
      patchItem(item.id, { seen: true });
      void setGraphMailState(source.graphId, source.nodeId, [entry.key], { seen: true }).catch(() => undefined);
    }
    // A message read from a mail account by the graph: the original gives the full message and its attachments.
    const origin = entry.view.origin;
    if (origin && accounts?.some((candidate) => candidate.id === origin.accountId)) {
      setMessageLoading(true);
      try {
        const full = await fetchMessage(origin.accountId, origin.folder, origin.uid);
        if (request !== messageRequest.current) return;
        setMessage({ ...fullView(full, origin.accountId), id: entry.key, tags: entry.view.tags, flagged: entry.item.flagged, answered: entry.item.answered || full.answered });
      } catch { /* moved or deleted since: the graph's copy stays shown */ }
      finally { if (request === messageRequest.current) setMessageLoading(false); }
    }
  }, [source, folder, graphMessages, accounts, patchItem]);

  const selectedItem = shownItems.find((item) => item.id === selectedId) ?? null;
  const move = (step: number) => {
    if (!shownItems.length) return;
    const index = shownItems.findIndex((item) => item.id === selectedId);
    const next = shownItems[Math.min(shownItems.length - 1, Math.max(0, index < 0 ? 0 : index + step))];
    if (next && next.id !== selectedId) void open(next);
  };

  const run = async (action: () => Promise<void>, failure: string) => {
    setBusy(true);
    try { await action(); }
    catch (reason) { toaster.error(failure, { description: reason instanceof Error ? reason.message : undefined }); refresh(); }
    finally { setBusy(false); }
  };
  const toggleSeen = (item: ListItem) => {
    const seen = !item.seen;
    patchItem(item.id, { seen });
    if (source?.kind === "account" && folder) {
      setFolders((previous) => previous.map((entry) => entry.path === folder ? { ...entry, unseen: Math.max(0, entry.unseen + (seen ? -1 : 1)) } : entry));
      void run(() => setMessageFlags(source.accountId, folder, [Number(item.id)], { seen }), "The message could not be marked");
    } else if (source?.kind === "graph") void run(() => setGraphMailState(source.graphId, source.nodeId, [item.id], { seen }), "The message could not be marked");
  };
  const toggleFlag = (item: ListItem) => {
    const flagged = !item.flagged;
    patchItem(item.id, { flagged });
    if (source?.kind === "account" && folder) void run(() => setMessageFlags(source.accountId, folder, [Number(item.id)], { flagged }), "The message could not be flagged");
    else if (source?.kind === "graph") void run(() => setGraphMailState(source.graphId, source.nodeId, [item.id], { flagged }), "The message could not be flagged");
  };
  /** Removes a message from the list and opens the next one. */
  const dropFromList = (id: string) => {
    const index = shownItems.findIndex((item) => item.id === id);
    const next = shownItems[index + 1] ?? shownItems[index - 1];
    setItems((previous) => previous.filter((item) => item.id !== id));
    setTotal((previous) => Math.max(0, previous - 1));
    if (selectedId === id) { if (next) void open(next); else { setSelectedId(null); setMessage(null); } }
  };
  const remove = (item: ListItem) => {
    if (source?.kind !== "account" || !folder) return;
    const accountId = source.accountId;
    dropFromList(item.id);
    void run(async () => {
      const result = await deleteMessages(accountId, folder, [Number(item.id)]);
      setNotice(result.permanently ? "Message deleted." : "Moved to the Trash.");
    }, "The message could not be deleted");
  };
  const moveTo = (item: ListItem, destination: string) => {
    if (source?.kind !== "account" || !folder) return;
    const accountId = source.accountId;
    dropFromList(item.id);
    void run(async () => {
      await moveMessages(accountId, folder, [Number(item.id)], destination);
      const target = folders.find((entry) => entry.path === destination);
      setNotice(`Moved to ${target ? folderLabel(target) : destination}.`);
    }, "The message could not be moved");
  };
  const download = async (index: number) => {
    if (!message?.origin) return;
    const attachment = message.attachments.find((item) => item.index === index);
    try {
      const blob = await downloadAttachment(message.origin.accountId, message.origin.folder, message.origin.uid, index);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = attachment?.filename ?? `attachment-${index + 1}`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (reason) { toaster.error("The attachment could not be downloaded", { description: reason instanceof Error ? reason.message : undefined }); }
  };

  // ── Writing ───────────────────────────────────────────────────────────────
  const canSend = !!accounts?.length;
  const replyAccount = (view?: ViewMessage | null) => source?.kind === "account" ? source.accountId
    : graphSource?.replyAccountId ?? view?.origin?.accountId ?? accounts?.[0]?.id;
  const compose = (mode: ComposeMode) => {
    if (!canSend) return;
    if (mode === "new") { setComposer({ mode, accountId: replyAccount() }); return; }
    if (!message) return;
    setComposer({
      mode, original: message, accountId: replyAccount(message),
      graphRecord: source?.kind === "graph" ? { graphId: source.graphId, nodeId: source.nodeId, key: message.id } : undefined,
    });
  };
  const onSent = (result: { accepted: string[]; rejected: string[]; savedIn: string | null }) => {
    const request = composer;
    setComposer(null);
    toaster.success("Message sent", { description: [`To ${result.accepted.join(", ") || "the recipients"}`, result.rejected.length ? `refused: ${result.rejected.join(", ")}` : "", result.savedIn ? `saved in ${result.savedIn}` : ""].filter(Boolean).join(" · ") });
    if (request?.original && (request.mode === "reply" || request.mode === "replyAll")) patchItem(request.original.id, { answered: true });
    if (source?.kind === "account" && currentFolder?.specialUse === "\\Sent") void loadAccountList(true);
  };

  // ── Keyboard ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (composer || reviewing || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.composedPath().some((target) => target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select, [role='menu'], [role='dialog']")))) return;
      const key = event.key;
      if (key === "j" || key === "ArrowDown") { event.preventDefault(); move(1); }
      else if (key === "k" || key === "ArrowUp") { event.preventDefault(); move(-1); }
      else if (!selectedItem) return;
      else if (key === "a" && message) { event.preventDefault(); compose("replyAll"); }
      else if (key === "f" && message) { event.preventDefault(); compose("forward"); }
      else if (key === "s") { event.preventDefault(); toggleFlag(selectedItem); }
      else if (key === "u") { event.preventDefault(); toggleSeen(selectedItem); }
      else if ((key === "Delete" || key === "#") && source?.kind === "account") { event.preventDefault(); remove(selectedItem); }
      else if (key === "Escape") { setSelectedId(null); setMessage(null); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // ── Header ────────────────────────────────────────────────────────────────
  const pickerItems = useMemo<FilePickerItem[]>(() => [
    ...(graphAvailable || waiting ? [{ id: REVIEW_KEY, name: "To review", section: "review", icon: <LuMailCheck />, color: "#fbbf24", detail: "Messages written by graphs, waiting for approval", meta: waiting ? `${waiting} waiting` : undefined }] : []),
    ...(accounts ?? []).map((item): FilePickerItem => ({
      id: `account:${item.id}`, name: item.name, section: "accounts", icon: <HiOutlineEnvelope />, color: "#38bdf8",
      detail: item.name === item.email ? item.imap.host : item.email, keywords: `${item.email} ${item.imap.host}`,
      meta: source?.kind === "account" && source.accountId === item.id && currentFolder?.specialUse === "\\Inbox" && currentFolder.unseen ? `${currentFolder.unseen} unread` : undefined,
      actions: canManage ? [{ label: "Edit in Sources", icon: <HiOutlineArrowTopRightOnSquare />, onSelect: () => navigate("/sources") }] : [],
    })),
    ...graphSources.map((item): FilePickerItem => ({
      id: `graph:${item.graphId}:${item.nodeId}`, name: item.name, section: "graphs", icon: <LuWorkflow />, color: "#a78bfa", updatedAt: item.updatedAt,
      detail: `Graph ${item.graphName}${item.replyAccountId ? ` · replies from ${accounts?.find((entry) => entry.id === item.replyAccountId)?.email ?? "an account"}` : ""}`,
      actions: [{ label: "Open in Graph", icon: <HiOutlineArrowTopRightOnSquare />, onSelect: () => navigate(`/graph/${encodeURIComponent(item.graphId)}`) }],
    })),
  ], [accounts, graphSources, source, currentFolder, canManage, navigate, graphAvailable, waiting]);

  const menusDisabled = !!composer || reviewing;
  useAppHeader({
    menus: [
      { label: "File", items: [
        { name: "New message", shortcut: "N", disabled: menusDisabled || !canSend, action: () => compose("new") },
        { name: "Reply", shortcut: "R", disabled: menusDisabled || !message || !canSend, action: () => compose("reply") },
        { name: "Reply all", shortcut: "A", disabled: menusDisabled || !message || !canSend, action: () => compose("replyAll") },
        { name: "Forward", shortcut: "F", disabled: menusDisabled || !message || !canSend, action: () => compose("forward") },
        { name: "Connect an account…", disabled: !canManage, action: () => navigate("/sources?add=mail") },
        { name: "New mailbox from a graph…", disabled: !graphAvailable, action: () => navigate("/graph") },
      ] },
      { label: "Message", items: [
        { name: selectedItem?.seen === false ? "Mark as read" : "Mark as unread", shortcut: "U", disabled: menusDisabled || !selectedItem || busy, action: () => { if (selectedItem) toggleSeen(selectedItem); } },
        { name: selectedItem?.flagged ? "Unflag" : "Flag", shortcut: "S", disabled: menusDisabled || !selectedItem || busy, action: () => { if (selectedItem) toggleFlag(selectedItem); } },
        { name: "Delete", shortcut: "Delete", disabled: menusDisabled || !selectedItem || busy || source?.kind !== "account", action: () => { if (selectedItem) remove(selectedItem); } },
      ] },
      { label: "View", items: [
        { name: "All messages", disabled: menusDisabled, action: () => setFilter("all") },
        { name: "Unread", disabled: menusDisabled, action: () => setFilter("unread") },
        { name: "Flagged", disabled: menusDisabled, action: () => setFilter("flagged") },
        { name: "Messages to review", disabled: !!composer, action: () => setReviewing(true) },
        { name: "Next message", shortcut: "J", disabled: menusDisabled, action: () => move(1) },
        { name: "Previous message", shortcut: "K", disabled: menusDisabled, action: () => move(-1) },
        { name: "Refresh", disabled: menusDisabled || !source, action: refresh },
      ] },
    ],
    status: reviewing ? { tone: "idle", text: "" } : {
      tone: listError ? "error" : busy || loading ? "pending" : notice ? "success" : "idle",
      text: listError || (busy ? "Saving…" : loading ? (source?.kind === "graph" ? "Running the graph…" : "Loading…") : notice),
    },
    picker: {
      label: "Mailboxes", items: pickerItems, selected: reviewing ? [REVIEW_KEY] : source ? [sourceKey(source)] : [], placeholder: "Choose a mailbox", recentKey: RECENT_KEY,
      sections: [...(graphAvailable || waiting ? [{ id: "review", label: "Approval", icon: <LuMailCheck /> }] : []), { id: "accounts", label: "Accounts", icon: <HiOutlineEnvelope /> }, ...(graphAvailable ? [{ id: "graphs", label: "Graphs", icon: <LuWorkflow /> }] : [])],
      onSelect: (id) => { if (id === REVIEW_KEY) { setReviewing(true); return; } const next = parseSource(id); if (next) openSource(next); },
      loading: accounts === null, error: sourcesError || undefined, disabled: !!composer,
      emptyText: "No mailbox yet: connect an account in Sources, or send a graph to a Mail output.",
      onOpen: () => { void loadSources(); },
      actions: [
        ...(canManage ? [{ label: "Connect an account…", icon: <HiOutlinePlus />, onSelect: () => navigate("/sources?add=mail") }] : []),
        ...(graphAvailable ? [{ label: "Mailbox from a graph…", icon: <LuWorkflow />, onSelect: () => navigate("/graph") }] : []),
      ],
    },
    fileStatus: reviewing ? undefined : source && unreadCount ? { tone: "idle", text: `${unreadCount} unread` } : undefined,
  });
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // ── Render ────────────────────────────────────────────────────────────────
  const noMailbox = accounts !== null && !source;
  /** Mailboxes, folders or messages still on their way: skeletons, never "This mailbox is empty". */
  const listPending = !shownItems.length && !listError && (accounts === null || loading || loadedList !== listKey || !listKey);
  const folderOptions = folders.map((item) => ({ ...item, label: `${"\u2003".repeat(item.depth)}${folderLabel(item)}${item.unseen ? ` (${item.unseen})` : ""}` }));
  const FolderIcon = (currentFolder?.specialUse && FOLDER_ICONS[currentFolder.specialUse]) || HiOutlineFolder;

  return (
    <div className="h-full w-full overflow-hidden bg-black text-white">
      <main className="flex h-full min-h-0 flex-col px-4 pt-1.5 sm:px-6">
        {reviewing ? <ReviewSection accounts={accounts ?? []} onClose={() => setReviewing(false)} onWaiting={setWaiting} /> : <>
        <AppToolbar title={account?.name ?? graphSource?.name ?? "Mail"} className="-mx-4 sm:-mx-6">
          {source?.kind === "account" && <label className="flex items-center gap-2">
            <FolderIcon aria-hidden="true" className="h-4 w-4 text-neutral-400" />
            <select aria-label="Folder" className={`${selectClass} max-w-[14rem]`} value={folder ?? ""} disabled={!folders.length || !!composer} onChange={(event) => chooseFolder(event.target.value)}>
              {!folders.length && <option value={folder ?? ""}>{folder === "INBOX" || !folder ? "Inbox" : folder}</option>}
              {folderOptions.map((item) => <option key={item.path} value={item.path}>{item.label}</option>)}
            </select>
          </label>}
          {source && <SegmentedControl label="Show" hideLabel keyboardShortcuts={!composer} value={filter} onChange={setFilter}
            options={[{ value: "all", label: "All" }, { value: "unread", label: unreadCount ? `Unread · ${unreadCount}` : "Unread" }, { value: "flagged", label: "Flagged" }]} />}
          {source ? <SearchBar label="Search messages" className="min-w-[160px] flex-1" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder={source.kind === "account" ? "Sender, subject or text (searched on the server)" : "Sender, subject, text or tag"} /> : <div className="flex-1" />}
          <Button variant="secondary" disabled={!source} onClick={refresh} aria-label="Refresh" title="Refresh">
            <HiOutlineArrowPath className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {waiting > 0 && <Button variant="secondary" disabled={!!composer} onClick={() => setReviewing(true)} title="Messages written by graphs, waiting for approval"><LuMailCheck className="h-4 w-4 text-amber-300" /> To review · {waiting}</Button>}
          <Button disabled={!canSend || !!composer} onClick={() => compose("new")} title="New message (N)" aria-keyshortcuts="N"><HiOutlinePencilSquare className="h-4 w-4" /> New message <ShortcutKey>N</ShortcutKey></Button>
        </AppToolbar>

        {noMailbox && sourcesError ? <div className="py-3"><Alert tone="danger" title={sourcesError} action={<Button size="sm" variant="secondary" onClick={() => { void loadSources(); }}>Retry</Button>} /></div>
          : noMailbox ? <div className="flex flex-1 items-center justify-center">
            <EmptyState icon={<HiOutlineInbox />} title="No mailbox yet"
              description={`Connect an IMAP / SMTP account in Sources${canManage ? "" : " (whoever manages the sources can)"} to read and send mail here. A graph can also gather messages (a support table, unread mail of several accounts…) into a Mail output.`}
              action={<div className="flex flex-wrap justify-center gap-2">
                {canManage && <Button onClick={() => navigate("/sources?add=mail")}><HiOutlinePlus className="h-4 w-4" /> Connect an account</Button>}
                {graphAvailable && <Button variant="secondary" onClick={() => navigate("/graph")}><LuWorkflow className="h-4 w-4" /> Build a mailbox in Graph</Button>}
              </div>} />
          </div>
          : <div className="-mx-4 flex min-h-0 flex-1 sm:-mx-6">
            <section aria-label="Message list" className={`min-h-0 w-full flex-col border-r border-white/10 lg:flex lg:w-[24rem] lg:shrink-0 xl:w-[26rem] ${selectedId ? "hidden" : "flex"}`}>
              {source?.kind === "graph" && graphWarnings.length > 0 && <p className="shrink-0 truncate border-b border-white/10 px-4 py-1.5 text-[11px] text-amber-300" title={graphWarnings.join("\n")}>{graphWarnings[0]}{graphWarnings.length > 1 ? ` (+${graphWarnings.length - 1})` : ""}</p>}
              {listError && <div className="shrink-0 p-3"><Alert tone="danger" title={listError} action={<Button size="sm" variant="secondary" onClick={refresh}>Retry</Button>} /></div>}
              <ScrollArea label="Messages" className="min-h-0 flex-1">
                {listPending && source?.kind === "graph" ? <LoadingView app={graphApp} className="min-h-[60vh]" showElapsed
                  title={graphSource?.name ?? "Mail"} step={graphSource ? "Running the graph…" : "Loading mailboxes…"} />
                  : listPending ? <div role="status" aria-label="Loading messages" className="space-y-3 p-4">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-14 w-full" />)}</div>
                  : !shownItems.length && !listError ? <EmptyState icon={<HiOutlineInbox />} className="min-h-[40vh] justify-center"
                    title={search ? "No message matches this search." : filter === "unread" ? "No unread message." : filter === "flagged" ? "No flagged message." : "This mailbox is empty."}
                    description={search || filter !== "all" ? undefined : source?.kind === "graph" ? "The graph produced no message: check it in Graph." : undefined}
                    action={search || filter !== "all" ? <Button variant="secondary" onClick={() => { setQuery(""); setFilter("all"); }}>Show all messages</Button>
                      : source?.kind === "graph" ? <Button variant="secondary" onClick={() => navigate(`/graph/${encodeURIComponent(source.graphId)}`)}><LuWorkflow className="h-4 w-4" /> Open in Graph</Button> : undefined} />
                  : <MessageList items={shownItems} selectedId={selectedId} showRecipients={showRecipients} total={shownTotal} loadingMore={loadingMore}
                    onSelect={(item) => { void open(item); }} onLoadMore={() => { void loadMore(); }} />}
              </ScrollArea>
            </section>

            <section aria-label="Message" className={`min-h-0 min-w-0 flex-1 flex-col ${selectedId ? "flex" : "hidden lg:flex"}`}>
              {messageLoading && !message ? <div className="space-y-4 p-8"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-12 w-1/2" /><Skeleton className="h-64 w-full" /></div>
                : messageError ? <div className="p-6"><Alert tone="danger" title={messageError} action={selectedItem ? <Button size="sm" variant="secondary" onClick={() => { void open(selectedItem); }}>Retry</Button> : undefined} /></div>
                : message && selectedItem ? <MessageView message={message} folders={source?.kind === "account" ? folders : []} currentFolder={folder} busy={busy} canSend={canSend}
                  sourceLabel={source?.kind === "graph" ? graphSource?.graphName : undefined}
                  actions={{
                    onReply: () => compose("reply"), onReplyAll: () => compose("replyAll"), onForward: () => compose("forward"),
                    onToggleSeen: () => toggleSeen(selectedItem), onToggleFlag: () => toggleFlag(selectedItem),
                    onDelete: source?.kind === "account" ? () => remove(selectedItem) : undefined,
                    onMove: source?.kind === "account" ? (path) => moveTo(selectedItem, path) : undefined,
                    onDownload: message.origin ? (index) => { void download(index); } : undefined,
                    onBack: () => { setSelectedId(null); setMessage(null); },
                    onOpenGraph: source?.kind === "graph" ? () => navigate(`/graph/${encodeURIComponent(source.graphId)}`) : undefined,
                  }} />
                : listPending ? null
                : <div className="flex flex-1 items-center justify-center p-6">
                  <EmptyState icon={<HiOutlineEnvelope />} title={shownItems.length ? "Select a message" : "Nothing to read"}
                    description={shownItems.length ? "J / K or the arrows move through the list; R replies, A replies to all, F forwards." : undefined} />
                </div>}
            </section>
          </div>}
        </>}
      </main>
      {composer && accounts && <Composer request={composer} accounts={accounts} onClose={() => setComposer(null)} onSent={onSent} />}
    </div>
  );
}
