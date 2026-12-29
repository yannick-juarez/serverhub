import SmoothScrollbar from "smooth-scrollbar";

/**
 * Brings an element into view inside the ScrollArea that holds it (eased scrolling), or the native way
 * when it is not in one. Only scrolls when the element is not already visible.
 */
export function revealInScrollArea(element: Element | null | undefined): void {
  if (!element) return;
  const container = element.closest<HTMLElement>(".ui-scroll-area");
  const scrollbar = container ? SmoothScrollbar.get(container) : undefined;
  if (scrollbar && container) {
    // Above the visible part: align its top; below: align its bottom (like block: "nearest").
    const above = element.getBoundingClientRect().top < container.getBoundingClientRect().top;
    scrollbar.scrollIntoView(element as HTMLElement, { onlyScrollIfNeeded: true, alignToTop: above, offsetTop: 4, offsetBottom: 4 });
  }
  else element.scrollIntoView({ block: "nearest" });
}
