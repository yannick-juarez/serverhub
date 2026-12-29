import { useCallback, useEffect, useState, type FormEvent } from "react";
import { HiOutlineShieldCheck } from "react-icons/hi2";
import { fetchPublication, publishFile, unpublishFile, type PublicationCategory, type PublicationState } from "../../api/publications";
import type { ShareKind } from "../../api/shares";
import Alert from "../../ui/Alert";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import Modal from "../../ui/Modal";
import ScrollArea from "../../ui/ScrollArea";
import Select from "../../ui/Select";
import Skeleton from "../../ui/Skeleton";
import { useToaster } from "../../ui/toaster-context";
import { DESCRIPTION_MAX, removedByNode, templateCategories, TITLE_MAX, usesText } from "./model";

const messageOf = (error: unknown): string => error instanceof Error ? error.message : "Try again in a moment.";
const inputClass = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none focus:border-white/25";
const labelClass = "mb-1 flex items-baseline justify-between text-xs font-semibold uppercase tracking-wide text-gray-400";

/**
 * Offers a copy of a file to every user of the platform, with a title and a description. Mounted only while open.
 * Sharing gives access to the file itself; here nobody but its owner opens it.
 */
export default function PublishDialog({ kind, id, name, onClose, onChanged }: {
  kind: ShareKind; id: string; name: string; onClose: () => void; onChanged?: (state: PublicationState) => void;
}) {
  const toaster = useToaster();
  const [state, setState] = useState<PublicationState | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<PublicationCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError("");
    fetchPublication(kind, id).then((loaded) => {
      if (!active) return;
      const from = loaded.publication ?? { title: name, ...loaded.suggested };
      setTitle(from.title.slice(0, TITLE_MAX)); setDescription(from.description); setCategory(from.category);
      setState(loaded);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; };
    // The name only fills the title in when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, id, attempt]);

  const published = state?.publication ?? null;
  const ready = !!state && !state.empty && !!title.trim() && !!description.trim() && (kind !== "graph" || !!category);
  const finish = useCallback((next: PublicationState, message: string, detail: string) => {
    onChanged?.(next);
    toaster.success(message, { description: detail });
    onClose();
  }, [onChanged, onClose, toaster]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setError("");
    try {
      const next = await publishFile(kind, id, { title: title.trim(), description: description.trim(), category });
      finish(next, published ? "Publication updated" : "Published", kind === "graph" ? "Everyone on the platform finds it in the templates of Graph." : "Everyone on the platform finds it in the published documents of Notepad.");
    } catch (reason) { setError(messageOf(reason)); setBusy(false); }
  };
  const withdraw = async () => {
    setBusy(true); setError("");
    try { finish(await unpublishFile(kind, id), "Unpublished", "The copies people already made stay theirs."); }
    catch (reason) { setError(messageOf(reason)); setBusy(false); setWithdrawing(false); }
  };

  if (withdrawing) return <ConfirmDialog open tone="danger" title="Unpublish it?" confirmLabel="Unpublish" loading={busy}
    description={`“${published?.title ?? name}” leaves the gallery. Your file stays, and so do the copies people already made.`}
    onCancel={() => setWithdrawing(false)} onConfirm={() => void withdraw()} />;

  const removed = removedByNode(state?.removed ?? []);
  return <Modal open size="sm" title={published ? "Your publication" : "Publish on the platform"} busy={busy} onClose={onClose}>
    <p className="text-xs text-gray-400">
      Every user of the platform, in any environment, will find it and can make their own copy. Nobody gets access to your file.
      {published && ` ${usesText(published.uses)}.`}
    </p>
    {!state ? error
      ? <Alert tone="danger" title={error} action={<Button size="sm" variant="secondary" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>} />
      : <div aria-busy="true" className="space-y-3"><Skeleton className="h-9 w-full" /><Skeleton className="h-24 w-full" /></div>
    : <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      {state.empty && <Alert tone="warning" title="This file is empty: there is nothing to publish yet." />}
      {state.outdated && <Alert title="The file changed since you published it">Update the publication to offer the version saved now.</Alert>}
      <label className="block">
        <span className={labelClass}>Title</span>
        <input autoFocus required value={title} maxLength={TITLE_MAX} onChange={(event) => setTitle(event.target.value)} className={inputClass} />
      </label>
      <label className="block">
        <span className={labelClass}>Description<span className="font-normal tabular-nums text-gray-500">{description.length}/{DESCRIPTION_MAX}</span></span>
        <textarea required rows={4} value={description} maxLength={DESCRIPTION_MAX} onChange={(event) => setDescription(event.target.value)}
          placeholder="What it does, and what someone needs to use it" className={`${inputClass} resize-y`} />
      </label>
      {kind === "graph" && <Select<PublicationCategory> label="Category" showLabel value={category} onChange={setCategory} placeholder="Choose a category"
        options={templateCategories.map((item) => ({ value: item.id, label: item.label }))} />}
      {kind === "graph" && <div className="flex gap-3 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-gray-400">
        <HiOutlineShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1 space-y-1.5">
          {removed.length > 0 ? <>
            <p className="text-gray-200">Left out of the public copy</p>
            <ScrollArea label="Settings left out" className="max-h-28" contentClassName="pr-3">
              <ul>{removed.map((item) => <li key={item.node}><span className="text-gray-300">{item.node}</span>: {item.settings}</li>)}</ul>
            </ScrollArea>
          </> : <p className="text-gray-200">No connection, account or key to leave out.</p>}
          <p>The rest is public: queries, addresses, node names, notes on the canvas. Check that none of it is confidential.</p>
        </div>
      </div>}
      {kind === "note" && <p className="text-xs text-gray-400">All of its content becomes public, pictures included. Check that none of it is confidential.</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {published && <Button variant="destructive" className="mr-auto" onClick={() => setWithdrawing(true)} disabled={busy}>Unpublish…</Button>}
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!ready}>{published ? "Update" : "Publish"}</Button>
      </div>
    </form>}
  </Modal>;
}
