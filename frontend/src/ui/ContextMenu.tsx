import type { ReactNode } from "react";
import { LuEllipsis } from "react-icons/lu";
import { useContextMenu, type ContextMenuItems } from "./useContextMenu";

export type { ContextMenuAction, ContextMenuItem, ContextMenuItems, ContextMenuTone } from "./useContextMenu";

/** Opens `items` on right click (and the context-menu key) anywhere inside `children`. */
export function ContextMenuArea({ items, label, className, children }: {
  items: ContextMenuItems; label?: string; className?: string; children: ReactNode;
}) {
  const { openAt, openFrom, menu } = useContextMenu(label);
  return <div className={className} onContextMenu={(event) => openAt(event, items)}
    onKeyDown={(event) => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        openFrom(event.currentTarget, items, true);
      }
    }}>
    {children}
    {menu}
  </div>;
}

/** A "⋯" button opening `items` below it. */
export function ContextMenuButton({ items, label = "More actions", className = "", disabled }: {
  items: ContextMenuItems; label?: string; className?: string; disabled?: boolean;
}) {
  const { isOpen, openFrom, close, menu } = useContextMenu(label);
  return <>
    <button type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={isOpen} disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        if (isOpen) close();
        else openFrom(event.currentTarget, items, event.detail === 0);
      }}
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-40 aria-expanded:bg-white/10 aria-expanded:text-white ${className}`}>
      <LuEllipsis className="h-4 w-4" />
    </button>
    {menu}
  </>;
}
