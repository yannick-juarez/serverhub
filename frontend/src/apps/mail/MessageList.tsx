import { useEffect, useRef } from "react";
import { HiOutlineArrowUturnLeft, HiOutlineFlag, HiOutlinePaperClip } from "react-icons/hi2";
import type { Address } from "../../api/mail";
import Button from "../../ui/Button";
import { UserAvatar } from "../../ui/Users";
import { addressText, listDate } from "./format";

export type ListItem = {
  id: string; subject: string; from: Address | null; to: Address[]; date: string; snippet: string;
  seen: boolean; flagged: boolean; answered: boolean; hasAttachments: boolean; tags: string[];
};

/** The message column: sender, subject, preview, date and state of each message; unread ones in bold with a dot. */
export default function MessageList({ items, selectedId, showRecipients, total, loadingMore, onSelect, onLoadMore }: {
  items: ListItem[]; selectedId: string | null;
  /** In Sent and Drafts the recipients matter more than the sender. */
  showRecipients: boolean;
  total: number; loadingMore: boolean;
  onSelect: (item: ListItem) => void; onLoadMore?: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (selectedId) listRef.current?.querySelector(`[data-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return <div>
    <ul ref={listRef} role="listbox" aria-label="Messages" className="divide-y divide-white/[0.06]">
      {items.map((item) => {
        const selected = item.id === selectedId;
        const person = showRecipients ? item.to[0] ?? null : item.from;
        const name = showRecipients ? (item.to.map(addressText).join(", ") || "No recipient") : addressText(item.from) || "Unknown sender";
        return <li key={item.id} data-id={item.id} role="option" aria-selected={selected}>
          <button type="button" onClick={() => onSelect(item)}
            className={`group relative flex w-full gap-3 px-4 py-3 text-left outline-none transition focus-visible:bg-white/[0.06] ${selected ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"}`}>
            {selected && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-white" />}
            <span className="relative mt-0.5 shrink-0">
              <UserAvatar name={addressText(person) || "?"} />
              {!item.seen && <span role="img" aria-label="Unread" className="absolute -left-1.5 top-1/2 h-2 w-2 -translate-y-1/2 -translate-x-full rounded-full bg-white" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className={`min-w-0 flex-1 truncate text-sm ${item.seen ? "text-neutral-300" : "font-semibold text-white"}`}>{name}</span>
                <span className={`shrink-0 text-[11px] tabular-nums ${item.seen ? "text-neutral-500" : "font-medium text-white"}`}>{listDate(item.date)}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className={`min-w-0 flex-1 truncate text-[13px] ${item.seen ? "text-neutral-400" : "font-medium text-neutral-100"}`}>{item.subject || "(no subject)"}</span>
                {item.answered && <HiOutlineArrowUturnLeft aria-label="Replied" className="h-3.5 w-3.5 shrink-0 text-neutral-500" />}
                {item.hasAttachments && <HiOutlinePaperClip aria-label="Attachments" className="h-3.5 w-3.5 shrink-0 text-neutral-500" />}
                {item.flagged && <HiOutlineFlag aria-label="Flagged" className="h-3.5 w-3.5 shrink-0 fill-amber-400/80 text-amber-400" />}
              </span>
              {(item.snippet || item.tags.length > 0) && <span className="mt-0.5 flex items-center gap-1.5">
                {item.tags.slice(0, 2).map((tag) => <span key={tag} className="shrink-0 rounded border border-white/10 bg-white/5 px-1 text-[10px] text-neutral-400">{tag}</span>)}
                <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-neutral-500">{item.snippet}</span>
              </span>}
            </span>
          </button>
        </li>;
      })}
    </ul>
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-[11px] text-neutral-500">
      <span>{items.length.toLocaleString()} of {total.toLocaleString()} message{total === 1 ? "" : "s"}</span>
      {onLoadMore && items.length < total && <Button size="sm" variant="secondary" loading={loadingMore} onClick={onLoadMore}>Load more</Button>}
    </div>
  </div>;
}
