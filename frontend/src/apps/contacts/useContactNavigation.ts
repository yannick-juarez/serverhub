import { useEffect, type RefObject } from 'react';
import SmoothScrollbar from 'smooth-scrollbar';
import { isPlainContactShortcut } from './useContactShortcut';

export function nextContactIndex(length: number, current: number, direction: 'up' | 'down'): number {
  const next = current < 0 ? (direction === 'down' ? 0 : length - 1) : current + (direction === 'down' ? 1 : -1);
  return next >= 0 && next < length ? next : -1;
}

export default function useContactNavigation<T extends string | number>(
  enabled: boolean, items: T[], selected: T | null, listRef: RefObject<HTMLElement | null>, onSelect: (item: T) => void,
) {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isPlainContactShortcut(event, ['arrowup', 'arrowdown'], false, true) || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const current = selected === null ? -1 : items.indexOf(selected);
      const next = nextContactIndex(items.length, current, event.key === 'ArrowDown' ? 'down' : 'up');
      if (next < 0) {
        if (current >= 0 && event.target instanceof Node && listRef.current?.contains(event.target)) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      const row = listRef.current?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')[next];
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      onSelect(items[next]);
      row.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        if (!row.isConnected) return;
        const container = row.closest<HTMLElement>('.ui-scroll-area');
        const scrollbar = container && SmoothScrollbar.get(container);
        if (scrollbar) scrollbar.scrollIntoView(row, { onlyScrollIfNeeded: true });
        else row.scrollIntoView({ block: 'nearest' });
      });
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [enabled, items, selected, listRef, onSelect]);
}
