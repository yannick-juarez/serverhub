import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Portal } from "@headlessui/react";
import { pushPopover } from "./popoverStack";
import type { ContextMenuItem, ContextMenuTone } from "./useContextMenu";

const toneClasses: Record<ContextMenuTone, string> = {
  default: "text-neutral-200 hover:bg-white/10 focus:bg-white/10",
  danger: "text-red-300 hover:bg-red-500/15 focus:bg-red-500/15",
  success: "text-emerald-300 hover:bg-emerald-500/15 focus:bg-emerald-500/15",
  warning: "text-amber-300 hover:bg-amber-500/15 focus:bg-amber-500/15",
  accent: "text-sky-300 hover:bg-sky-500/15 focus:bg-sky-500/15",
};

const MARGIN = 8;

export type MenuState = { x: number; y: number; items: ContextMenuItem[]; label?: string; focusFirst: boolean; anchor?: HTMLElement };

/** The floating list itself, at a point of the viewport, kept inside it. */
export default function ContextMenuPopup({ state, onClose }: { state: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  /** Where the keyboard was: Escape goes back there. */
  const [origin] = useState(() => document.activeElement);
  const [position, setPosition] = useState({ left: state.x, top: state.y, ready: false });

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(state.x, window.innerWidth - width - MARGIN));
    const top = state.y + height + MARGIN > window.innerHeight ? Math.max(MARGIN, state.y - height) : state.y;
    setPosition({ left, top, ready: true });
    if (state.focusFirst) menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    else menu.focus();
  }, [state]);

  // A click in the menu is not outside the panel it was opened from.
  useEffect(() => ref.current ? pushPopover(ref.current) : undefined, []);

  useEffect(() => {
    const close = (event: Event) => {
      if (event.target instanceof Node && (ref.current?.contains(event.target) || (event.type === "pointerdown" && state.anchor?.contains(event.target)))) return;
      onClose();
    };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); if (origin instanceof HTMLElement) origin.focus(); } };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("contextmenu", close, true);
    document.addEventListener("scroll", close, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("contextmenu", close, true);
      document.removeEventListener("scroll", close, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose, state.anchor, origin]);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (index + 1) % buttons.length
      : event.key === "ArrowUp" ? (index <= 0 ? buttons.length - 1 : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    buttons[next].focus();
  };

  // Headless UI's portal, so that its popovers and dialogs keep treating the menu as theirs.
  return <Portal>
    <div ref={ref} role="menu" aria-label={state.label} tabIndex={-1} onKeyDown={(event) => { event.stopPropagation(); move(event); }}
      // React events bubble through portals: keep the menu's clicks and keys away from the card it opened from.
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
      className={`fixed z-[1200] min-w-48 max-w-72 overflow-hidden rounded-lg border border-white/15 bg-neutral-950/95 py-1 shadow-2xl shadow-black/60 backdrop-blur focus:outline-none ${position.ready ? "" : "invisible"}`}
      style={{ left: position.left, top: position.top }}>
      {state.items.map((item, index) => {
        if (item.type === "separator") return <div key={`separator-${index}`} role="separator" className="my-1 h-px bg-white/10" />;
        if (item.type === "label") return <div key={`label-${index}`} className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">{item.label}</div>;
        return <button key={item.id ?? item.label} type="button" role="menuitem" disabled={item.disabled} title={item.title}
          onClick={() => { onClose(); item.onSelect(); }}
          className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${toneClasses[item.tone ?? "default"]}`}>
          <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5">{item.icon}</span>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.hint && <span className="shrink-0 text-[10px] text-neutral-500">{item.hint}</span>}
        </button>;
      })}
    </div>
  </Portal>;
}

