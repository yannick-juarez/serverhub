import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { HiOutlineArrowLeft, HiOutlineArrowPath, HiOutlinePaperAirplane } from "react-icons/hi2";
import { LuMailCheck, LuUndo2, LuWorkflow } from "react-icons/lu";
import { fetchMailReviews, rejectMailReview, restoreMailReview, sendMailReview, updateMailReview, type MailAccount, type MailReview, type MailReviewPatch } from "../../api/mail";
import Alert from "../../ui/Alert";
import AppToolbar from "../../ui/AppToolbar";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import EmptyState from "../../ui/EmptyState";
import ScrollArea from "../../ui/ScrollArea";
import SegmentedControl from "../../ui/SegmentedControl";
import Skeleton from "../../ui/Skeleton";
import { useToaster } from "../../ui/toaster-context";
import { listDate } from "./format";

type Tab = "waiting" | "decided";
type Draft = { accountId: string; to: string; cc: string; bcc: string; subject: string; text: string };
const fieldClass = "min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-gray-600 disabled:text-gray-400";
const draftOf = (review: MailReview): Draft => ({ accountId: review.accountId, to: review.to.join(", "), cc: review.cc.join(", "), bcc: review.bcc.join(", "), subject: review.subject, text: review.text });
const addresses = (value: string) => value.split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);
const messageOf = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;
/** What changed in the draft, as the server takes it; null when nothing did. */
function patchOf(review: MailReview, draft: Draft): MailReviewPatch | null {
  const before = draftOf(review);
  const patch: MailReviewPatch = {
    ...(draft.accountId !== before.accountId ? { accountId: draft.accountId } : {}),
    ...(draft.to !== before.to ? { to: addresses(draft.to) } : {}), ...(draft.cc !== before.cc ? { cc: addresses(draft.cc) } : {}), ...(draft.bcc !== before.bcc ? { bcc: addresses(draft.bcc) } : {}),
    ...(draft.subject !== before.subject ? { subject: draft.subject } : {}), ...(draft.text !== before.text ? { text: draft.text } : {}),
  };
  return Object.keys(patch).length ? patch : null;
}

/** Messages written by graphs: read, corrected, then sent or discarded here. Nothing leaves without someone's click. */
export default function ReviewSection({ accounts, onClose, onWaiting }: { accounts: MailAccount[]; onClose: () => void; onWaiting: (count: number) => void }) {
  const navigate = useNavigate();
  const toaster = useToaster();
  const [tab, setTab] = useState<Tab>("waiting");
  const [reviews, setReviews] = useState<MailReview[] | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** What is being typed, by message: kept while moving from one to another. */
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saveError, setSaveError] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const request = useRef(0);
  const reviewsRef = useRef(reviews);
  reviewsRef.current = reviews;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const result = await fetchMailReviews(tab);
      if (current !== request.current) return;
      setReviews(result.reviews); setWaiting(result.waiting); onWaiting(result.waiting); setError("");
    } catch (reason) { if (current === request.current) { setError(messageOf(reason, "The messages to review could not be read.")); setReviews((previous) => previous ?? []); } }
  }, [tab, onWaiting]);
  useEffect(() => {
    void load();
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [load]);

  const selected = useMemo(() => reviews?.find((item) => item.id === selectedId) ?? null, [reviews, selectedId]);
  const draft = selected ? drafts[selected.id] ?? draftOf(selected) : null;
  const editable = tab === "waiting" && selected?.status !== "sending" && !busy;
  const edit = (changes: Partial<Draft>) => { if (selected && draft) setDrafts((previous) => ({ ...previous, [selected.id]: { ...draft, ...changes } })); };

  // One save at a time: a send that follows a change waits for it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const flush = useCallback((id: string): Promise<void> => {
    const next = queue.current.catch(() => undefined).then(async () => {
      const review = reviewsRef.current?.find((item) => item.id === id);
      const typed = draftsRef.current[id];
      const patch = review && typed ? patchOf(review, typed) : null;
      if (!patch) return;
      const saved = await updateMailReview(id, patch);
      // Read by a send that follows before the next render.
      reviewsRef.current = reviewsRef.current?.map((item) => item.id === id ? saved : item) ?? null;
      setReviews((previous) => previous?.map((item) => item.id === id ? saved : item) ?? null);
      setDrafts((previous) => {
        if (previous[id] !== typed) return previous;
        const { [id]: _saved, ...rest } = previous;
        void _saved;
        return rest;
      });
      setSaveError((previous) => previous?.id === id ? null : previous);
    });
    queue.current = next;
    return next;
  }, []);
  const saveQuietly = useCallback((id: string) => { flush(id).catch((reason: unknown) => setSaveError({ id, text: messageOf(reason, "The changes could not be saved.") })); }, [flush]);
  // Leaving the section keeps what was typed.
  useEffect(() => () => { for (const id of Object.keys(draftsRef.current)) flush(id).catch(() => undefined); }, [flush]);

  /** Takes a message out of the list, and opens the next one. */
  const drop = (id: string) => {
    const list = reviewsRef.current ?? [];
    const index = list.findIndex((item) => item.id === id);
    if (selectedId === id) setSelectedId((list[index + 1] ?? list[index - 1])?.id ?? null);
    setReviews((previous) => previous?.filter((item) => item.id !== id) ?? null);
    setDrafts((previous) => { const { [id]: _gone, ...rest } = previous; void _gone; return rest; });
  };
  const act = async (id: string, action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(id);
    try { await action(); drop(id); }
    catch (reason) { toaster.error(failure, { description: messageOf(reason, "") || undefined }); }
    finally { setBusy(null); void load(); }
  };
  const send = (review: MailReview) => act(review.id, async () => {
    await flush(review.id);
    const { result } = await sendMailReview(review.id);
    toaster.success("Message sent", { description: [`To ${result.accepted.join(", ")}`, result.rejected.length ? `refused: ${result.rejected.join(", ")}` : ""].filter(Boolean).join(" · ") });
  }, "The message could not be sent");
  const reject = (review: MailReview) => act(review.id, async () => {
    await rejectMailReview(review.id);
    toaster.info("Message discarded", { action: { label: "Undo", onClick: () => { restoreMailReview(review.id).then(load).catch((reason: unknown) => toaster.error("It could not be restored", { description: messageOf(reason, "") })); } } });
  }, "The message could not be discarded");
  const restore = (review: MailReview) => act(review.id, async () => { await restoreMailReview(review.id); toaster.success("Back to review"); }, "The message could not be restored");

  const ready = (reviews ?? []).filter((item) => item.status === "pending");
  const sendAll = async () => {
    setConfirmAll(false); setBusy("all");
    let sent = 0;
    const failures: string[] = [];
    for (const review of ready) {
      try { await flush(review.id); await sendMailReview(review.id); sent++; drop(review.id); }
      catch (reason) { failures.push(`${review.to[0] ?? review.subject}: ${messageOf(reason, "not sent")}`); }
    }
    setBusy(null); setSelectedId(null); void load();
    toaster.show({ title: `${sent} message${sent === 1 ? "" : "s"} sent`, description: failures.length ? `${failures.length} not sent — ${failures[0]}` : undefined, status: failures.length ? "warning" : "success", duration: 8000 });
  };

  const accountName = (id: string) => accounts.find((item) => item.id === id)?.email;
  const row = (label: string, key: "to" | "cc" | "bcc" | "subject") => <label className="flex items-center gap-3 border-b border-white/10">
    <span className="w-14 shrink-0 text-xs text-gray-500">{label}</span>
    <input value={draft?.[key] ?? ""} disabled={!editable} autoComplete="off" onChange={(event) => edit({ [key]: event.target.value })} className={`${fieldClass} ${key === "subject" ? "font-medium" : ""}`} />
  </label>;

  return <>
    <AppToolbar title="To review" className="-mx-4 sm:-mx-6">
      <SegmentedControl label="Show" hideLabel value={tab} onChange={(value) => { for (const id of Object.keys(drafts)) saveQuietly(id); setTab(value); setReviews(null); setSelectedId(null); }}
        options={[{ value: "waiting", label: waiting ? `Waiting · ${waiting}` : "Waiting" }, { value: "decided", label: "Sent or discarded" }]} />
      <div className="flex-1" />
      <Button variant="secondary" onClick={() => { void load(); }} aria-label="Refresh" title="Refresh"><HiOutlineArrowPath className="h-4 w-4" /></Button>
      {tab === "waiting" && ready.length > 1 && <Button variant="secondary" loading={busy === "all"} disabled={!!busy} onClick={() => setConfirmAll(true)}><HiOutlinePaperAirplane className="h-4 w-4" /> Send all {ready.length}</Button>}
      <Button variant="secondary" onClick={onClose}>Back to mailboxes</Button>
    </AppToolbar>

    <div className="-mx-4 flex min-h-0 flex-1 sm:-mx-6">
      <section aria-label="Messages to review" className={`min-h-0 w-full flex-col border-r border-white/10 lg:flex lg:w-[24rem] lg:shrink-0 ${selected ? "hidden" : "flex"}`}>
        {error && <div className="shrink-0 p-3"><Alert tone="danger" title={error} action={<Button size="sm" variant="secondary" onClick={() => { void load(); }}>Retry</Button>} /></div>}
        <ScrollArea label="Messages to review" className="min-h-0 flex-1">
          {!reviews ? <div role="status" aria-label="Loading messages" className="space-y-3 p-4">{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-14 w-full" />)}</div>
            : !reviews.length && !error ? <EmptyState icon={<LuMailCheck />} className="min-h-[40vh] justify-center" title={tab === "waiting" ? "Nothing to review" : "Nothing sent or discarded yet"}
              description={tab === "waiting" ? "Messages written by the Reply to mail and Send mail nodes of a graph wait here for your approval." : undefined} />
            : <ul className="divide-y divide-white/[0.06]">
              {reviews.map((review) => <li key={review.id}>
                <button type="button" aria-current={review.id === selectedId} onClick={() => { if (selectedId && selectedId !== review.id) saveQuietly(selectedId); setSelectedId(review.id); }}
                  className={`relative block w-full px-4 py-3 text-left outline-none transition focus-visible:bg-white/[0.06] ${review.id === selectedId ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"}`}>
                  {review.id === selectedId && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-white" />}
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{review.to.join(", ") || "No recipient"}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-gray-500">{listDate(review.decidedAt ?? review.createdAt)}</span>
                  </span>
                  <span className="block truncate text-[13px] text-gray-200">{review.subject || "(no subject)"}</span>
                  <span className="line-clamp-2 text-xs leading-snug text-gray-500">{review.text}</span>
                  <span className="mt-1 flex items-center gap-2 text-[11px] text-gray-500">
                    {review.status === "failed" ? <span className="text-rose-300">Not sent</span> : review.status === "sending" ? <span className="text-amber-200">Sending…</span>
                      : review.status === "sent" ? <span className="text-emerald-300">Sent</span> : review.status === "rejected" ? <span>Discarded</span> : null}
                    {review.decidedBy && <span>by {review.decidedBy}</span>}
                    <span className="flex min-w-0 items-center gap-1"><LuWorkflow aria-hidden="true" className="h-3 w-3 shrink-0" /><span className="truncate">{review.graphName}</span></span>
                  </span>
                </button>
              </li>)}
            </ul>}
        </ScrollArea>
      </section>

      <section aria-label="Message" className={`min-h-0 min-w-0 flex-1 flex-col ${selected ? "flex" : "hidden lg:flex"}`}>
        {!selected || !draft ? reviews?.length ? <div className="flex flex-1 items-center justify-center p-6"><EmptyState icon={<LuMailCheck />} title="Select a message" description="Read it, change it if needed, then send or discard it." /></div> : null
          : <>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2">
              <Button size="sm" variant="secondary" className="lg:hidden" aria-label="Back to the list" onClick={() => { saveQuietly(selected.id); setSelectedId(null); }}><HiOutlineArrowLeft className="h-4 w-4" /></Button>
              {selected.graphId ? <button type="button" onClick={() => navigate(`/graph/${encodeURIComponent(selected.graphId!)}`)} className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1 text-xs text-gray-400 hover:bg-white/10 hover:text-white">
                <LuWorkflow className="h-3.5 w-3.5 shrink-0" /><span className="truncate">Written by {selected.graphName}</span></button> : <span className="text-xs text-gray-500">Written by {selected.graphName}</span>}
              <span className="flex-1 text-right text-[11px] text-gray-500">{tab === "waiting" && (saveError?.id === selected.id ? <span className="text-rose-300">Not saved: {saveError.text}</span> : drafts[selected.id] ? "Editing…" : "")}</span>
              {tab === "waiting" ? <>
                <Button variant="secondary" disabled={!editable} onClick={() => { void reject(selected); }}>Discard</Button>
                <Button loading={busy === selected.id} disabled={!editable || !accountName(draft.accountId)} onClick={() => { void send(selected); }}><HiOutlinePaperAirplane className="h-4 w-4" /> Send</Button>
              </> : selected.status === "rejected" && <Button variant="secondary" loading={busy === selected.id} onClick={() => { void restore(selected); }}><LuUndo2 className="h-4 w-4" /> Review again</Button>}
            </div>
            <ScrollArea label="Message to review" className="min-h-0 flex-1" contentClassName="space-y-4 p-4 sm:p-6" inertia={false}>
              {selected.error && <Alert tone="danger" title={selected.error} />}
              <div className={`grid gap-6 ${selected.original ? "2xl:grid-cols-2" : ""}`}>
                <div onBlur={() => { if (tab === "waiting") saveQuietly(selected.id); }}>
                  <label className="flex items-center gap-3 border-b border-white/10">
                    <span className="w-14 shrink-0 text-xs text-gray-500">From</span>
                    <select value={draft.accountId} disabled={!editable} onChange={(event) => edit({ accountId: event.target.value })} className={`${fieldClass} [&>option]:bg-zinc-900`}>
                      {!accountName(draft.accountId) && <option value={draft.accountId}>Missing account: choose another one</option>}
                      {accounts.map((item) => <option key={item.id} value={item.id}>{item.displayName ? `${item.displayName} <${item.email}>` : item.email}</option>)}
                    </select>
                  </label>
                  {row("To", "to")}{row("Cc", "cc")}{row("Bcc", "bcc")}{row("Subject", "subject")}
                  <textarea aria-label="Message text" value={draft.text} disabled={!editable} rows={18} onChange={(event) => edit({ text: event.target.value })}
                    className="mt-3 w-full resize-y rounded-lg border border-white/10 bg-black/30 px-4 py-3 text-sm leading-relaxed text-gray-100 outline-none focus:border-white/30 disabled:text-gray-400" />
                </div>
                {selected.original && <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.03] p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">In answer to</p>
                  <p className="mt-2 text-sm font-medium text-gray-100">{selected.original.subject || "(no subject)"}</p>
                  <p className="mt-0.5 break-words text-xs text-gray-500">{[selected.original.from, selected.original.date && listDate(selected.original.date)].filter(Boolean).join(" · ")}</p>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-300">{selected.original.text}</p>
                </div>}
              </div>
            </ScrollArea>
          </>}
      </section>
    </div>
    <ConfirmDialog open={confirmAll} title={`Send ${ready.length} messages?`} confirmLabel={`Send ${ready.length} messages`}
      description="Every message waiting is sent as it is, one after the other. A sent message cannot be called back." onCancel={() => setConfirmAll(false)} onConfirm={() => { void sendAll(); }} />
  </>;
}
