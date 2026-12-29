import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import SmoothScrollbar, { ScrollbarPlugin } from "smooth-scrollbar";

class PreserveButtonSpacePlugin extends ScrollbarPlugin {
  static pluginName = "preserveButtonSpace";

  transformDelta(delta: { x: number; y: number }, event: Event) {
    if (
      event instanceof KeyboardEvent &&
      event.key === " " &&
      event.target instanceof Element &&
      event.target.closest("button, [role='button']") &&
      this.scrollbar.containerEl.classList.contains("ui-scroll-area")
    ) {
      return { x: 0, y: 0 };
    }
    return delta;
  }
}

const { use: registerScrollbarPlugin } = SmoothScrollbar;
registerScrollbarPlugin(PreserveButtonSpacePlugin);

type ScrollAreaProps = {
  label: string;
  className?: string;
  contentClassName?: string;
  hideScrollbar?: boolean;
  initialScrollTop?: number;
  /**
   * Smooth, eased scrolling (default). Pass false for native scrolling: no easing, the browser scrolls on its
   * compositor and CSS `position: sticky` works inside. Prefer it for large or dense content such as data grids.
   */
  inertia?: boolean;
  /** Called on every scroll with the current offset; use it to keep headers or gutters in place. */
  onScroll?: (offset: { x: number; y: number }) => void;
  /** "presentation" inside a widget that owns the semantics (a listbox around the scrolled options). */
  role?: "region" | "presentation";
  /** False keeps the area out of the Tab order: the widget around it holds the focus and the keyboard. */
  focusable?: boolean;
  /** The scrolling element, to read or set its position from outside; only meaningful with `inertia={false}`. */
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
};

export default function ScrollArea({ label, className = "", contentClassName = "", hideScrollbar = false, initialScrollTop = 0, inertia = true, onScroll, role = "region", focusable = true, scrollRef, children }: ScrollAreaProps) {
  const ownRef = useRef<HTMLDivElement>(null);
  const containerRef = scrollRef ?? ownRef;
  const onScrollRef = useRef(onScroll);
  onScrollRef.current = onScroll;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (!inertia) {
      container.scrollTop = initialScrollTop;
      const handleScroll = () => onScrollRef.current?.({ x: container.scrollLeft, y: container.scrollTop });
      container.addEventListener("scroll", handleScroll, { passive: true });
      return () => container.removeEventListener("scroll", handleScroll);
    }

    let scrollbar: ReturnType<typeof SmoothScrollbar.init> | undefined;
    // Avoid initializing an instance that StrictMode immediately destroys before its first frame.
    const timer = window.setTimeout(() => {
      scrollbar = SmoothScrollbar.init(container);
      // Without an explicit start, keep the offset taken over from the container: an item may already have been revealed.
      if (initialScrollTop > 0) scrollbar.setPosition(0, initialScrollTop);
      scrollbar.addListener(({ offset }) => onScrollRef.current?.({ x: offset.x, y: offset.y }));
      container.tabIndex = focusable ? 0 : -1;
    }, 0);
    return () => {
      window.clearTimeout(timer);
      scrollbar?.destroy();
    };
  }, [containerRef, initialScrollTop, inertia, focusable]);

  return (
    <div ref={containerRef} role={role} aria-label={role === "region" ? label : undefined} tabIndex={focusable ? 0 : -1} className={`ui-scroll-area min-h-0 overflow-auto ${inertia ? "" : "ui-scroll-area--native"} ${hideScrollbar ? "ui-scroll-area--hide-scrollbar" : ""} ${className}`}>
      <div className={contentClassName}>{children}</div>
    </div>
  );
}
