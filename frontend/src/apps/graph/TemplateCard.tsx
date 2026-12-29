import { useState } from "react";
import { LuChevronRight, LuLoader, LuPencil } from "react-icons/lu";
import { avatarSrc } from "../../api/account";
import { removePublication, type Publication } from "../../api/publications";
import { usesText } from "../../core/publishing/model";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import Modal from "../../ui/Modal";
import Publisher from "../../ui/Publisher";
import { useToaster } from "../../ui/toaster-context";
import { mainKind, type GalleryItem } from "./gallery";
import { NodeIcon } from "./icons";
import { nodeTheme, type Definitions } from "./model";

const MAX_STEPS = 9;

export const PublisherOf = ({ publication, className }: { publication: Publication | null; className?: string }) => publication
  ? <Publisher name={publication.mine ? `${publication.publisher.displayName} (you)` : publication.publisher.displayName} photo={avatarSrc(publication.publisher.avatarUrl)} className={className} />
  : <Publisher official className={className} />;

function Steps({ kinds, definitions, max = MAX_STEPS }: { kinds: string[]; definitions: Definitions; max?: number }) {
  return <span aria-hidden="true" className="flex flex-wrap items-center gap-1">
    {kinds.slice(0, max).map((kind, index) => <span key={index} className="flex items-center gap-1">
      {index > 0 && <LuChevronRight className="h-3 w-3 text-gray-600" />}
      <span title={definitions.get(kind)?.label ?? kind} className={`flex h-6 w-6 items-center justify-center rounded border ${nodeTheme(kind).tile}`}>
        <NodeIcon kind={kind} className="h-3 w-3" />
      </span>
    </span>)}
    {kinds.length > max && <span className="text-[11px] text-gray-500">+{kinds.length - max}</span>}
  </span>;
}

/** One template of the gallery. An official one creates its graph at once; one of the community is first presented. */
export default function TemplateCard({ item, definitions, missing, busy, disabled, onSelect, onName }: {
  item: GalleryItem; definitions: Definitions; missing: string[]; busy: boolean; disabled: boolean; onSelect: () => void; onName: () => void;
}) {
  const output = mainKind(item);
  return <div className="group relative flex flex-col rounded-xl border border-white/10 bg-white/[0.03] transition hover:border-white/20 hover:bg-white/[0.06]">
    <button type="button" disabled={disabled} onClick={onSelect} aria-label={item.publication ? `See the template: ${item.name}, by ${item.publication.publisher.displayName}` : `Create from template: ${item.name}, by Polarstar`}
      className="flex flex-1 flex-col gap-3 p-4 text-left disabled:cursor-not-allowed disabled:opacity-60">
      <span className="flex items-center gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${nodeTheme(output).tile}`}>
          {busy ? <LuLoader className="h-4 w-4 animate-spin" /> : <NodeIcon kind={output} className="h-4 w-4" />}
        </span>
        <span className="min-w-0 break-words pr-5 text-sm font-semibold">{item.name}</span>
      </span>
      <span className={`break-words text-xs text-gray-400 ${item.publication ? "line-clamp-3" : ""}`}>{item.description}</span>
      <span className="mt-auto"><Steps kinds={item.kinds} definitions={definitions} /></span>
      {missing.length > 0 && <span className="text-[11px] text-amber-300/80">Needs {missing.join(" and ")} — add it in Sources.</span>}
      <span className="flex items-center justify-between gap-3 border-t border-white/10 pt-3">
        <PublisherOf publication={item.publication} />
        {item.publication && <span className="shrink-0 text-[11px] tabular-nums text-gray-500">{usesText(item.publication.uses)}</span>}
      </span>
    </button>
    <button type="button" onClick={onName} title="Name it before creating" aria-label={`Name and create: ${item.name}`}
      className="absolute right-2 top-2 rounded-md p-1.5 text-gray-500 opacity-0 transition hover:bg-white/10 hover:text-white focus:opacity-100 group-hover:opacity-100">
      <LuPencil className="h-3.5 w-3.5" />
    </button>
  </div>;
}

/** A template someone published, read in full before a graph is made from it. */
export function TemplateDetails({ item, publication, definitions, missing, busy, onUse, onClose, onRemoved }: {
  item: GalleryItem; publication: Publication; definitions: Definitions; missing: string[]; busy: boolean;
  onUse: () => void; onClose: () => void; onRemoved: () => void;
}) {
  const toaster = useToaster();
  const [removing, setRemoving] = useState(false);
  const [working, setWorking] = useState(false);
  const remove = async () => {
    setWorking(true);
    try { await removePublication(publication.id); toaster.success("Removed from the templates"); onRemoved(); }
    catch (reason) { toaster.error("Unable to remove it", { description: reason instanceof Error ? reason.message : undefined }); setWorking(false); setRemoving(false); }
  };
  if (removing) return <ConfirmDialog open tone="danger" title="Remove this template?" confirmLabel="Remove" loading={working}
    description={`“${item.name}” leaves the templates of the whole platform. The graphs already made from it stay.`}
    onCancel={() => setRemoving(false)} onConfirm={() => void remove()} />;
  const date = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  const updated = date(publication.updatedAt) !== date(publication.publishedAt);
  return <Modal open size="sm" title="Community template" busy={busy} onClose={onClose}>
    <div className="flex items-start gap-3">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${nodeTheme(mainKind(item)).tile}`}><NodeIcon kind={mainKind(item)} className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 className="break-words text-base font-semibold">{item.name}</h3>
        <PublisherOf publication={publication} />
      </div>
    </div>
    <p className="whitespace-pre-line break-words text-sm text-gray-300">{item.description}</p>
    <Steps kinds={item.kinds} definitions={definitions} max={40} />
    {missing.length > 0 && <p className="text-xs text-amber-300/80">Needs {missing.join(" and ")} — add it in Sources.</p>}
    <p className="text-[11px] text-gray-500">
      {usesText(publication.uses)} · Published {date(publication.publishedAt)}{updated && ` · Updated ${date(publication.updatedAt)}`}
    </p>
    <p className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-gray-400">
      {publication.mine ? "Its title, description and content are updated from your graph: Share, then Publish."
        : "Made by a user, not checked by Polarstar. You get your own copy: choose its sources and read its nodes before you run it."}
    </p>
    <div className="flex flex-wrap justify-end gap-2">
      {publication.removable && <Button variant="destructive" className="mr-auto" disabled={busy} onClick={() => setRemoving(true)}>Remove…</Button>}
      <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button onClick={onUse} loading={busy}>Use this template</Button>
    </div>
  </Modal>;
}
