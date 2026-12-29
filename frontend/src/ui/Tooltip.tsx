import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const GAP = 8;

/**
 * Explains the control it wraps, on hover and on keyboard focus. Above it, or below when there is no room.
 * Visual only: give the control the same text as aria-description for screen readers.
 */
export default function Tooltip({ title, content, className = "inline-flex", children }: {
  /** Short name of the control, in bold above the explanation. */
  title?: string;
  /** Nothing is shown when empty. */
  content?: string;
  className?: string;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [isShown, setIsShown] = useState(false);
  const isOpen = isShown && Boolean(content);

  // Placed before each paint: the text may change (and the control move) while it is shown.
  useLayoutEffect(() => {
    const anchor = anchorRef.current?.getBoundingClientRect();
    const tip = tipRef.current;
    if (!isOpen || !anchor || !tip) return;
    const { width, height } = tip.getBoundingClientRect();
    const left = anchor.left + anchor.width / 2 - width / 2;
    const above = anchor.top - GAP - height;
    tip.style.left = `${Math.max(GAP, Math.min(left, window.innerWidth - width - GAP))}px`;
    tip.style.top = `${above >= GAP ? above : anchor.bottom + GAP}px`;
  });

  useEffect(() => {
    if (!isOpen) return;
    const dismiss = () => setIsShown(false);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") dismiss(); };
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  return (
    <span
      ref={anchorRef}
      className={className}
      onPointerEnter={(event) => { if (event.pointerType !== "touch") setIsShown(true); }}
      onPointerLeave={() => setIsShown(false)}
      onFocus={(event) => { if (event.target.matches(":focus-visible")) setIsShown(true); }}
      onBlur={() => setIsShown(false)}
    >
      {children}
      {isOpen && createPortal(
        <div ref={tipRef} role="tooltip" aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-[1300] w-max max-w-64 rounded-md border border-white/15 bg-neutral-900 px-2.5 py-1.5 text-xs leading-4 text-gray-300 shadow-xl">
          {title && <div className="font-semibold text-white">{title}</div>}
          {content}
        </div>,
        document.body,
      )}
    </span>
  );
}
