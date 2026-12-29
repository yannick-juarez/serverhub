import { useEffect, useRef } from 'react';
import { HiOutlineTrash, HiOutlineArrowsPointingIn, HiOutlineXMark } from 'react-icons/hi2';
import Button from '../../ui/Button';
import ShortcutKey from '../../ui/ShortcutKey';
import useContactShortcut from './useContactShortcut';

export default function ContactSelectionBar({ active, count, visibleCount, checkedVisibleCount, disabled, canMerge = true, onClear, onSelectAll, onDelete, onMerge }: {
  active: boolean; count: number; visibleCount: number; checkedVisibleCount: number; disabled: boolean; canMerge?: boolean;
  onClear: () => void; onSelectAll: (checked: boolean) => void; onDelete: () => void; onMerge: () => void;
}) {
  const checkbox = useRef<HTMLInputElement>(null);
  useContactShortcut('m', count >= 2 && !disabled && canMerge, onMerge, false, true);
  useContactShortcut('delete', count > 0 && !disabled, onDelete, false, true);
  useEffect(() => {
    if (checkbox.current) checkbox.current.indeterminate = checkedVisibleCount > 0 && checkedVisibleCount < visibleCount;
  }, [checkedVisibleCount, visibleCount, active]);
  if (!active) return null;
  return <div className="space-y-2 border-b border-white/10 bg-black py-2 text-xs text-neutral-400">
    <div className="flex items-center gap-2 overflow-x-auto">
      <label className="flex shrink-0 items-center gap-2 whitespace-nowrap"
        title={count > 0 ? `${count} selected${count > checkedVisibleCount ? ` / ${count - checkedVisibleCount} hidden` : ''}` : undefined}>
        <input ref={checkbox} type="checkbox" className="h-3.5 w-3.5 accent-white" disabled={disabled || !visibleCount}
          checked={visibleCount > 0 && checkedVisibleCount === visibleCount} onChange={(event) => onSelectAll(event.target.checked)} />
        Select all ({visibleCount})
      </label>
      <Button className="shrink-0" size="sm" variant="secondary" disabled={disabled} onClick={onClear} title="Clear selection">
        <HiOutlineXMark aria-hidden="true" /> Clear{count > 0 ? ` (${count})` : ''}
      </Button>
      {count > 0 && <div role="group" aria-label="Selection actions" className="flex shrink-0 items-center gap-2">
        <Button size="sm" variant="destructive" disabled={disabled} onClick={onDelete} aria-keyshortcuts="Delete" title="Delete selection (Del)">
          <HiOutlineTrash aria-hidden="true" /> Delete {count} <ShortcutKey>Del</ShortcutKey>
        </Button>
        {count >= 2 && <Button size="sm" disabled={disabled || !canMerge} onClick={onMerge} aria-keyshortcuts="M" title="Merge selection (M)">
          <HiOutlineArrowsPointingIn aria-hidden="true" /> Merge {count} <ShortcutKey>M</ShortcutKey>
        </Button>}
      </div>}
    </div>
    {count >= 2 && !canMerge && <p className="text-amber-300">Repair invalid profiles before merging.</p>}
  </div>;
}
