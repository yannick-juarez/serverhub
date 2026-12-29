import { createElement, useCallback, useState, type MouseEvent, type ReactNode } from "react";
import ContextMenuPopup, { type MenuState } from "./ContextMenuPopup";

/** Colour of an action: `danger` for destructive ones, the others to set an action apart. */
export type ContextMenuTone = "default" | "danger" | "success" | "warning" | "accent";

export type ContextMenuAction = {
  type?: "action";
  /** Stable key; defaults to the label. */
  id?: string;
  label: string;
  icon?: ReactNode;
  tone?: ContextMenuTone;
  /** Grey text on the right: a shortcut or a short hint. */
  hint?: string;
  disabled?: boolean;
  /** Tooltip, e.g. why the action is disabled. */
  title?: string;
  /** The menu closes before this runs. */
  onSelect: () => void;
};
export type ContextMenuItem = ContextMenuAction | { type: "separator" } | { type: "label"; label: string };
/** Falsy entries are dropped, so items can be written `canManage && { ... }`. */
export type ContextMenuItems = Array<ContextMenuItem | false | null | undefined>;

const isAction = (item: ContextMenuItem): item is ContextMenuAction => !item.type || item.type === "action";

/**
 * State of one context menu: `openAt` from a right click, `openFrom` from a button; render `menu`.
 * Use it directly for a custom trigger; `ContextMenuArea` and `ContextMenuButton` cover the usual cases.
 */
export function useContextMenu(label?: string) {
  const [state, setState] = useState<MenuState | null>(null);
  const close = useCallback(() => setState(null), []);
  const normalize = (items: ContextMenuItems) => {
    const kept = items.filter((item): item is ContextMenuItem => !!item);
    // No separator at the ends or twice in a row, so conditional items never leave stray lines.
    return kept.filter((item, index) => item.type !== "separator"
      || (index > 0 && index < kept.length - 1 && kept[index - 1].type !== "separator"));
  };
  const openAt = (event: MouseEvent, items: ContextMenuItems) => {
    const kept = normalize(items);
    if (!kept.some(isAction)) return;
    event.preventDefault();
    event.stopPropagation();
    setState({ x: event.clientX, y: event.clientY, items: kept, label, focusFirst: false });
  };
  /** At a point of the viewport, when there is no DOM event to open from (a click handled by a map or a canvas). */
  const openPoint = (x: number, y: number, items: ContextMenuItems) => {
    const kept = normalize(items);
    if (kept.some(isAction)) setState({ x, y, items: kept, label, focusFirst: false });
  };
  /** `side`: below the element, right-aligned (a "⋯" button), or beside it on the right (a sidebar item). */
  const openFrom = (element: HTMLElement, items: ContextMenuItems, focusFirst = false, side: "below" | "end" = "below") => {
    const kept = normalize(items);
    if (!kept.some(isAction)) return;
    const rect = element.getBoundingClientRect();
    const point = side === "end" ? { x: rect.right + 4, y: rect.top } : { x: rect.right - 192, y: rect.bottom + 4 };
    setState({ ...point, items: kept, label, focusFirst, anchor: element });
  };
  return { isOpen: !!state, openAt, openPoint, openFrom, close, menu: state ? createElement(ContextMenuPopup, { state, onClose: close }) : null };
}

