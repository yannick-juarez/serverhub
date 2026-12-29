import { useEffect, useState, type RefObject } from 'react';

/** Loaded a little before it shows, so slow scrolling never meets an empty image. */
const MARGIN = '200px';
/** Rows crossed faster than this are skipped. */
const SETTLE_MS = 120;

/**
 * True once the element stayed near the visible part of its ScrollArea (or of the page), then for good.
 * `loading="lazy"` is not enough for lists: browsers load thousands of pixels ahead.
 */
export function useNearView(ref: RefObject<Element | null>, enabled: boolean): boolean {
  const [near, setNear] = useState(false);
  const waiting = enabled && !near;
  useEffect(() => {
    const element = ref.current;
    if (!waiting || !element) return;
    let timer: number | undefined;
    const observer = new IntersectionObserver((entries) => {
      window.clearTimeout(timer);
      if (entries[entries.length - 1].isIntersecting) timer = window.setTimeout(() => setNear(true), SETTLE_MS);
    }, { root: element.closest('.ui-scroll-area'), rootMargin: MARGIN });
    observer.observe(element);
    return () => { window.clearTimeout(timer); observer.disconnect(); };
  }, [ref, waiting]);
  return near;
}
