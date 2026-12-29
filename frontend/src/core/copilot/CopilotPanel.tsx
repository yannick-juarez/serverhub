import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { HiOutlineSparkles } from "react-icons/hi2";
import { LuArrowUp, LuCopy, LuHistory, LuMaximize2, LuMinimize2, LuPencil, LuPlus, LuSettings, LuSquare, LuTrash2, LuX } from "react-icons/lu";
import {
  createConversation, deleteConversation, fetchAgents, fetchConversation, fetchConversations,
  sendMessage, updateConversation,
  type CopilotAgentEntry, type CopilotConversation, type CopilotMessage,
} from "../../api/copilot";
import { copyText } from "../../ui/clipboard";
import SearchBar from "../../ui/SearchBar";
import EmptyState from "../../ui/EmptyState";
import Skeleton from "../../ui/Skeleton";
import Button from "../../ui/Button";
import ShortcutKey from "../../ui/ShortcutKey";
import MessageContent from "./MessageContent";
import { COPILOT_SHORTCUT_LABEL } from "./context";
import { environmentStorage } from "../environments/storage";

type View = "chat" | "history";
const LAST_AGENT_KEY = "serverhub:copilot:agent";
const selectClass = "min-w-0 max-w-full truncate rounded-md border border-white/10 bg-white/5 px-2 py-1 text-xs text-slate-200 outline-none hover:bg-white/10 focus:border-white/30 disabled:opacity-50 [&>option]:bg-zinc-900";

const formatTokens = (value: number) => value >= 10_000 ? `${(value / 1000).toFixed(value >= 100_000 ? 0 : 1)}k` : value.toLocaleString();

function relativeDay(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const days = Math.floor((new Date(today.toDateString()).getTime() - new Date(date.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 days";
  if (days < 30) return "Previous 30 days";
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function MessageBubble({ message, streaming = false }: { message: CopilotMessage; streaming?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (message.role === "user") {
    return <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-white/10 bg-white/10 px-3 py-2 text-sm text-white">{message.content}</div>
    </div>;
  }
  return <div className="group/message">
    <div className="mb-1 flex items-center gap-1.5 text-[11px] text-slate-500">
      <HiOutlineSparkles className="h-3.5 w-3.5 text-violet-300" />
      <span className="font-medium text-slate-400">{message.agentName ?? "Copilot"}</span>
    </div>
    {message.content ? <MessageContent text={message.content} /> : streaming || message.status === "error" ? null : <p className="text-sm italic text-slate-500">No answer.</p>}
    {streaming && <span aria-hidden="true" className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-violet-300/80 align-middle motion-reduce:animate-none" />}
    {message.status === "error" && <p role="alert" className="mt-1 rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 py-1.5 text-xs text-rose-200">{message.error ?? "The agent could not answer."}</p>}
    {message.status === "aborted" && <p className="mt-1 text-[11px] text-amber-300/80">Stopped</p>}
    {!streaming && message.status !== "error" && <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 opacity-70 transition group-hover/message:opacity-100">
      <span title={message.estimated ? "Estimated: the provider did not report token counts" : "Reported by the provider"}>
        {message.estimated ? "≈ " : ""}{formatTokens(message.inputTokens)} in · {formatTokens(message.outputTokens)} out
      </span>
      {message.durationMs !== null && <span>· {(message.durationMs / 1000).toFixed(1)} s</span>}
      {message.content && <button type="button" className="ml-auto flex items-center gap-1 rounded px-1 hover:bg-white/10 hover:text-white" aria-label="Copy answer"
        onClick={() => { void copyText(message.content).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }); }}>
        <LuCopy className="h-3 w-3" />{copied ? "Copied" : "Copy"}
      </button>}
    </div>}
  </div>;
}

/** Bottom of the platform chrome (environment banner, top status bar), followed live: the panel opens below it. */
function useChromeTop(active: boolean): number {
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    if (!active) return;
    const elements = ["banner", "header"].map((name) => document.querySelector<HTMLElement>(`[data-app-chrome="${name}"]`)).filter((element): element is HTMLElement => !!element);
    const measure = () => setTop(Math.max(0, ...elements.map((element) => element.getBoundingClientRect().bottom)));
    measure();
    const observer = new ResizeObserver(measure);
    elements.forEach((element) => observer.observe(element));
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [active]);
  return top;
}

export default function CopilotPanel({ open, onClose, canManage }: { open: boolean; onClose: () => void; canManage: boolean }) {
  const [view, setView] = useState<View>("chat");
  const [expanded, setExpanded] = useState(false);
  const [agents, setAgents] = useState<CopilotAgentEntry[] | null>(null);
  const [agentsError, setAgentsError] = useState("");
  const [conversations, setConversations] = useState<CopilotConversation[]>([]);
  const [conversationsRead, setConversationsRead] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [agentId, setAgentId] = useState<string>("");
  const [input, setInput] = useState("");
  const [draft, setDraft] = useState<CopilotMessage | null>(null);
  const [error, setError] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const chromeTop = useChromeTop(open);
  const streaming = draft !== null;

  const enabledAgents = useMemo(() => (agents ?? []).filter((agent) => agent.enabled), [agents]);
  const agent = enabledAgents.find((item) => item.id === agentId) ?? null;

  const loadAgents = useCallback(async () => {
    try {
      const list = await fetchAgents();
      setAgents(list);
      setAgentsError("");
      setAgentId((current) => {
        const usable = list.filter((item) => item.enabled);
        if (usable.some((item) => item.id === current)) return current;
        const remembered = environmentStorage.getItem(LAST_AGENT_KEY);
        return usable.find((item) => item.id === remembered)?.id ?? usable[0]?.id ?? "";
      });
    } catch (err) {
      setAgentsError(err instanceof Error ? err.message : "Unable to load agents.");
      setAgents((current) => current ?? []);
    }
  }, []);
  const loadConversations = useCallback(async () => {
    try { setConversations(await fetchConversations()); } catch { /* the list stays as it was */ }
    finally { setConversationsRead(true); }
  }, []);

  // Agents may be added in Sources while the panel is closed: refresh them each time it opens.
  useEffect(() => {
    if (!open) return;
    void loadAgents();
    void loadConversations();
    window.setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, loadAgents, loadConversations]);

  useEffect(() => { if (agentId) environmentStorage.setItem(LAST_AGENT_KEY, agentId); }, [agentId]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
    if (nearBottom || !streaming) element.scrollTop = element.scrollHeight;
  }, [messages, draft, streaming]);

  const openConversation = async (id: string) => {
    if (streaming) return;
    setView("chat");
    setConversationId(id);
    setLoadingConversation(true);
    setError("");
    try {
      const detail = await fetchConversation(id);
      setMessages(detail.messages);
      if (detail.conversation.agentId && enabledAgents.some((item) => item.id === detail.conversation.agentId)) {
        setAgentId(detail.conversation.agentId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open this conversation.");
    } finally {
      setLoadingConversation(false);
    }
  };

  const newConversation = () => {
    if (streaming) return;
    setConversationId(null);
    setMessages([]);
    setError("");
    setView("chat");
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const send = async () => {
    const content = input.trim();
    if (!content || streaming || !agent) return;
    setError("");
    const controller = new AbortController();
    abortRef.current = controller;
    const now = new Date().toISOString();
    const base = { agentId: agent.id, agentName: agent.name, model: null, inputTokens: 0, outputTokens: 0, estimated: false, error: null, durationMs: null, createdAt: now };
    const pendingUser: CopilotMessage = { ...base, id: `pending-${now}`, role: "user", content, status: "ok" };
    setMessages((previous) => [...previous, pendingUser]);
    setInput("");
    setDraft({ ...base, id: "draft", role: "assistant", content: "", status: "ok" });
    let id = conversationId;
    let answer = "";
    let streamStarted = false;
    try {
      if (!id) {
        const created = await createConversation({ agentId: agent.id });
        id = created.id;
        setConversationId(created.id);
      }
      let finished = false;
      await sendMessage(id, { content, agentId: agent.id }, {
        onStart: ({ userMessage }) => { streamStarted = true; setMessages((previous) => previous.map((message) => message.id === pendingUser.id ? userMessage : message)); },
        onDelta: (text) => { answer += text; setDraft((current) => current ? { ...current, content: current.content + text } : current); },
        onDone: (message) => { finished = true; setDraft(null); setMessages((previous) => [...previous, message]); },
        onError: (message, saved) => {
          finished = true;
          setDraft(null);
          setMessages((previous) => [...previous, saved ?? { ...base, id: `error-${Date.now()}`, role: "assistant", content: "", status: "error", error: message }]);
        },
      }, controller.signal);
      if (!finished) throw new Error("The connection closed before the answer finished.");
    } catch (err) {
      const aborted = controller.signal.aborted;
      setDraft(null);
      if (streamStarted || aborted) {
        setMessages((previous) => [...previous, {
          ...base, id: `local-${Date.now()}`, role: "assistant", content: answer, estimated: true,
          status: aborted ? "aborted" : "error", error: aborted ? null : err instanceof Error ? err.message : "Request failed.",
        }]);
      } else {
        setMessages((previous) => previous.filter((message) => message.id !== pendingUser.id));
        setInput(content);
        setError(err instanceof Error ? err.message : "Unable to start the conversation.");
      }
    } finally {
      abortRef.current = null;
      void loadConversations();
    }
  };

  const stop = () => abortRef.current?.abort();

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const removeConversation = async (id: string) => {
    try {
      await deleteConversation(id);
      setConversations((previous) => previous.filter((item) => item.id !== id));
      if (id === conversationId) newConversation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete this conversation.");
    }
  };
  const saveRename = async () => {
    if (!renaming) return;
    const { id, title } = renaming;
    setRenaming(null);
    try {
      const updated = await updateConversation(id, { title: title.trim() });
      setConversations((previous) => previous.map((item) => item.id === id ? updated : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to rename this conversation.");
    }
  };

  const conversationTitle = conversations.find((item) => item.id === conversationId)?.title;
  const filteredConversations = conversations.filter((item) => (item.title || "Untitled").toLowerCase().includes(historyQuery.trim().toLowerCase()));
  const historyGroups = filteredConversations.reduce<Array<{ label: string; items: CopilotConversation[] }>>((groups, item) => {
    const label = relativeDay(item.updatedAt);
    const group = groups.find((entry) => entry.label === label);
    if (group) group.items.push(item); else groups.push({ label, items: [item] });
    return groups;
  }, []);
  const sessionTokens = messages.reduce((sum, message) => sum + message.inputTokens + message.outputTokens, 0);

  return <aside
    ref={panelRef}
    style={{ top: chromeTop + 8 }}
    data-copilot
    aria-label="Copilot"
    hidden={!open}
    onKeyDown={(event) => { if (event.key === "Escape" && !renaming) { event.stopPropagation(); onClose(); } }}
    className={`fixed bottom-3 right-3 z-[1000] ${open ? "flex" : "hidden"} flex-col overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/95 text-white shadow-[0_24px_80px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-[width] duration-200 ${expanded ? "w-[min(960px,calc(100vw-1.5rem))]" : "w-[min(440px,calc(100vw-1.5rem))]"}`}
  >
    <div className="pointer-events-none absolute -right-24 -top-24 h-60 w-60 rounded-full bg-violet-500/10 blur-3xl" />
    <header className="relative flex items-center gap-2 border-b border-white/10 px-3 py-2">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-violet-300/30 bg-violet-500/15"><HiOutlineSparkles className="h-4 w-4 text-violet-200" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-tight">Copilot</p>
        <p className="truncate text-[11px] text-slate-500">{view === "chat" ? (conversationTitle || "New conversation") : `History · ${conversations.length} conversation${conversations.length === 1 ? "" : "s"}`}</p>
      </div>
      <button type="button" aria-pressed={view === "history"} title="History" aria-label="History"
        className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white aria-pressed:bg-white/15 aria-pressed:text-white"
        onClick={() => setView((current) => current === "history" ? "chat" : "history")}><LuHistory className="h-4 w-4" /></button>
      <button type="button" className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-40" title="New conversation" aria-label="New conversation" disabled={streaming} onClick={newConversation}><LuPlus className="h-4 w-4" /></button>
      <Link to="/settings/copilot" onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Copilot settings: agents and usage" aria-label="Copilot settings"><LuSettings className="h-4 w-4" /></Link>
      <button type="button" className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title={expanded ? "Reduce" : "Expand"} aria-label={expanded ? "Reduce" : "Expand"} onClick={() => setExpanded((value) => !value)}>
        {expanded ? <LuMinimize2 className="h-4 w-4" /> : <LuMaximize2 className="h-4 w-4" />}
      </button>
      <button type="button" className="flex items-center gap-1 rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Close (Esc)" aria-label="Close Copilot" onClick={onClose}>
        <ShortcutKey>{COPILOT_SHORTCUT_LABEL}</ShortcutKey><LuX className="h-4 w-4" />
      </button>
    </header>

    {view === "history" && <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="p-3 pb-2"><SearchBar label="Search conversations" placeholder="Search conversations…" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} /></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!conversationsRead && <div role="status" aria-label="Loading conversations" className="space-y-1.5">{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}</div>}
        {conversationsRead && filteredConversations.length === 0 && <EmptyState className="mx-1" title={historyQuery ? "No matching conversation" : "No conversation yet"} description={historyQuery ? "Try another search." : "Your conversations with agents are kept here."} />}
        {historyGroups.map((group) => <section key={group.label} className="mb-2">
          <h3 className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{group.label}</h3>
          <ul>
            {group.items.map((item) => <li key={item.id} className={`group/item flex items-center gap-1 rounded-lg pr-1 ${item.id === conversationId ? "bg-white/10" : "hover:bg-white/5"}`}>
              {renaming?.id === item.id
                ? <input autoFocus className="m-1 min-w-0 flex-1 rounded-md border border-white/20 bg-black/40 px-2 py-1 text-sm outline-none" value={renaming.title}
                    aria-label="Conversation title"
                    onChange={(event) => setRenaming({ id: item.id, title: event.target.value })}
                    onBlur={() => { void saveRename(); }}
                    onKeyDown={(event) => { if (event.key === "Enter") void saveRename(); if (event.key === "Escape") { event.stopPropagation(); setRenaming(null); } }} />
                : <button type="button" className="min-w-0 flex-1 px-2 py-1.5 text-left" onClick={() => { void openConversation(item.id); }} disabled={streaming}>
                    <span className="block truncate text-sm text-slate-200">{item.title || "Untitled"}</span>
                    <span className="block truncate text-[11px] text-slate-500">{item.messageCount} message{item.messageCount === 1 ? "" : "s"} · {new Date(item.updatedAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</span>
                  </button>}
              <button type="button" className="rounded p-1 text-slate-500 opacity-0 hover:bg-white/10 hover:text-white focus:opacity-100 group-hover/item:opacity-100" aria-label={`Rename ${item.title || "conversation"}`} onClick={() => setRenaming({ id: item.id, title: item.title })}><LuPencil className="h-3.5 w-3.5" /></button>
              <button type="button" className="rounded p-1 text-slate-500 opacity-0 hover:bg-rose-500/20 hover:text-rose-200 focus:opacity-100 group-hover/item:opacity-100" aria-label={`Delete ${item.title || "conversation"}`} disabled={streaming && item.id === conversationId} onClick={() => { void removeConversation(item.id); }}><LuTrash2 className="h-3.5 w-3.5" /></button>
            </li>)}
          </ul>
        </section>)}
      </div>
    </div>}


    {view === "chat" && <>
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite" aria-busy={streaming}>
        {agents === null && <p className="text-xs text-slate-400">Loading agents…</p>}
        {agentsError && <p role="alert" className="mb-3 text-xs text-rose-300">{agentsError} <button type="button" className="underline" onClick={() => { void loadAgents(); }}>Retry</button></p>}
        {agents !== null && enabledAgents.length === 0 && !agentsError && <EmptyState icon={<HiOutlineSparkles />} title="No agent available"
          description={canManage ? "Add an AI agent (Claude, an OpenAI-compatible API or a local Ollama) in Settings → Copilot to start chatting." : "Ask an administrator of this environment to add an AI agent in Settings → Copilot."}
          action={canManage ? <Link to="/settings/copilot?add=agent" onClick={onClose} className="inline-flex min-h-8 items-center rounded-lg border border-white bg-white px-3 text-xs font-semibold text-black hover:bg-white/90">Add an agent</Link> : undefined} />}
        {loadingConversation && <p className="text-xs text-slate-400">Loading conversation…</p>}
        {!loadingConversation && enabledAgents.length > 0 && messages.length === 0 && !streaming && <div className="flex h-full flex-col items-center justify-center text-center">
          <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-300/30 bg-violet-500/10"><HiOutlineSparkles className="h-6 w-6 text-violet-200" /></span>
          <p className="text-base font-semibold">How can I help?</p>
          <p className="mt-1 max-w-xs text-xs text-slate-400">Chatting with <span className="text-slate-200">{agent?.name}</span>. Switch agent below at any time.</p>
          <div className="mt-4 flex max-w-sm flex-wrap justify-center gap-2">
            {["Explain a cron expression", "Write a SQL query", "Summarize these logs"].map((prompt) => <button key={prompt} type="button"
              className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-300 hover:border-white/25 hover:bg-white/10"
              onClick={() => { setInput(prompt + ": "); inputRef.current?.focus(); }}>{prompt}</button>)}
          </div>
        </div>}
        <div className="space-y-5">
          {messages.map((message) => <MessageBubble key={message.id} message={message} />)}
          {draft && <MessageBubble message={draft} streaming />}
        </div>
      </div>

      <div className="relative border-t border-white/10 p-3">
        {error && <p role="alert" className="mb-2 text-xs text-rose-300">{error}</p>}
        <div className="rounded-xl border border-white/15 bg-black/40 focus-within:border-white/30">
          <textarea
            ref={inputRef}
            rows={Math.min(8, Math.max(2, input.split("\n").length))}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onComposerKeyDown}
            disabled={!agent}
            placeholder={agent ? `Message ${agent.name}…` : "No agent available"}
            aria-label="Message"
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-sm text-white outline-none placeholder:text-slate-500 disabled:cursor-not-allowed"
          />
          <div className="flex items-center gap-1.5 px-2 pb-2">
            <select aria-label="Agent" className={`${selectClass} max-w-[60%]`} value={agentId} disabled={streaming || enabledAgents.length === 0}
              onChange={(event) => setAgentId(event.target.value)}>
              {enabledAgents.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <div className="ml-auto flex items-center gap-2">
              {sessionTokens > 0 && <span className="hidden text-[11px] text-slate-500 sm:inline" title="Tokens used in this conversation">{formatTokens(sessionTokens)} tok</span>}
              {streaming
                ? <Button size="sm" variant="secondary" onClick={stop} aria-label="Stop generating" title="Stop"><LuSquare className="h-3 w-3 fill-current" /></Button>
                : <Button size="sm" onClick={() => { void send(); }} disabled={!input.trim() || !agent} aria-label="Send" title="Send (Enter)"><LuArrowUp className="h-3.5 w-3.5" /></Button>}
            </div>
          </div>
        </div>
        <p className="mt-1.5 text-center text-[10px] text-slate-600">Enter to send · Shift+Enter for a new line · Answers can be wrong: check them.</p>
      </div>
    </>}
  </aside>;
}
