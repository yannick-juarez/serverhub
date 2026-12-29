import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { popoverStack as stack, pushPopover } from "./popoverStack";

const MARGIN = 8;
const GAP = 4;

type PopoverProps = {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** `right`: beside the anchor (docks, sidebars) instead of under it. */
  side?: "bottom" | "right";
  /** Which edge of the anchor the popover lines up with. */
  align?: "start" | "end";
  /** Centred on this element rather than lined up with the anchor (`side="bottom"`). */
  centerOn?: RefObject<HTMLElement | null>;
  /** Space between the anchor and the popover, in pixels. */
  gap?: number;
  /** At least as wide as the anchor (dropdowns). */
  matchWidth?: boolean;
  className?: string;
  id?: string;
  label?: string;
  role?: "dialog" | "presentation";
};

/**
 * A floating surface under (or above, when there is no room) or beside an anchor, kept inside the viewport.
 * Closes on Escape (the newest popover only), on a click outside, and gives focus back to the anchor.
 * It is portaled to the dialog the anchor sits in, or to the body, so modals keep treating it as theirs.
 */
export default function Popover({ anchorRef, open, onClose, children, side = "bottom", align = "start", centerOn, gap = GAP, matchWidth = false, className = "", id, label, role = "dialog" }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; maxHeight: number; minWidth: number } | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useLayoutEffect(() => {
    if (!open) { setPosition(null); return; }
    const place = () => {
      const anchor = anchorRef.current;
      const popover = ref.current;
      if (!anchor || !popover) return;
      const box = anchor.getBoundingClientRect();
      const width = popover.offsetWidth;
      const height = popover.scrollHeight;
      if (side === "right") {
        const maxHeight = window.innerHeight - 2 * MARGIN;
        const preferred = align === "end" ? box.bottom - height : box.top;
        const top = Math.max(MARGIN, Math.min(preferred, window.innerHeight - height - MARGIN));
        const left = Math.max(MARGIN, Math.min(box.right + 2 * GAP, window.innerWidth - width - MARGIN));
        setPosition((previous) => previous && previous.left === left && previous.top === top && previous.maxHeight === maxHeight && previous.minWidth === box.width
          ? previous : { left, top, maxHeight, minWidth: box.width });
        return;
      }
      const below = window.innerHeight - box.bottom - gap - MARGIN;
      const above = box.top - gap - MARGIN;
      const flip = height > below && above > below;
      const maxHeight = Math.max(160, flip ? above : below);
      const top = flip ? Math.max(MARGIN, box.top - gap - Math.min(height, maxHeight)) : box.bottom + gap;
      const center = centerOn?.current?.getBoundingClientRect();
      const preferred = center ? center.left + (center.width - width) / 2 : align === "end" ? box.right - width : box.left;
      const left = Math.max(MARGIN, Math.min(preferred, window.innerWidth - width - MARGIN));
      setPosition((previous) => previous && previous.left === left && previous.top === top && previous.maxHeight === maxHeight && previous.minWidth === box.width
        ? previous : { left, top, maxHeight, minWidth: box.width });
    };
    place();
    const observer = new ResizeObserver(place);
    if (ref.current) observer.observe(ref.current);
    // Scrolling the page moves the anchor: follow it rather than close (a picker inside a scrolling panel stays usable).
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { observer.disconnect(); window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open, anchorRef, side, align, centerOn, gap]);

  useEffect(() => {
    const element = ref.current;
    if (!open || !element) return;
    const pop = pushPopover(element);
    const isTop = () => stack[stack.length - 1] === element;
    const close = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target)) return; // the anchor toggles itself
      const index = stack.indexOf(element);
      if (stack.slice(index).some((layer) => layer.contains(target))) return;
      onCloseRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !isTop()) return;
      // A filter field with text clears itself first.
      const focused = document.activeElement;
      if (focused instanceof HTMLInputElement && focused.matches("[data-clear-on-escape]") && focused.value && element.contains(focused)) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      anchorRef.current?.focus();
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", onKey, true);
      pop();
    };
  }, [open, anchorRef]);

  if (!open) return null;
  // Headless UI closes a dialog on clicks outside its panel: the panel first, then any other dialog.
  const container = anchorRef.current?.closest<HTMLElement>('[id^="headlessui-dialog-panel"], [role="dialog"]:not([data-popover]), [role="alertdialog"]') ?? document.body;
  return createPortal(
    <div ref={ref} id={id} role={role} aria-label={label} data-popover=""
      // React events bubble through portals: keep the popover's clicks and keys away from rows or cards behind the anchor.
      onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
      className={`fixed z-[1200] flex max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-lg border border-white/15 bg-neutral-950/95 text-xs text-gray-200 shadow-2xl shadow-black/60 backdrop-blur ${position ? "" : "invisible"} ${className}`}
      style={{ left: position?.left ?? 0, top: position?.top ?? 0, maxHeight: position?.maxHeight, minWidth: matchWidth ? position?.minWidth : undefined }}>
      {children}
    </div>,
    container,
  );
}
