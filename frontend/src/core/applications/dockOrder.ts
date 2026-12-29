/** Vertical box of a dock item, measured when a drag starts. */
export type DockSlot = { top: number; height: number };

/** Moves `sourceId` to `targetIndex`, an index in the list without the moved item. */
export function moveById<T extends { id: string }>(items: T[], sourceId: string, targetIndex: number): T[] {
  const sourceIndex = items.findIndex((item) => item.id === sourceId);
  if (sourceIndex === -1 || sourceIndex === targetIndex) return items;
  const next = [...items];
  const [moved] = next.splice(sourceIndex, 1);
  next.splice(Math.max(0, Math.min(targetIndex, next.length)), 0, moved);
  return next;
}

/**
 * Puts `group`, some of `items` in a new order, back in the places those items had: the others do not move. The dock
 * shows its groups apart, but the saved order, whose first app is also where the environment opens, stays one list.
 */
export function reorderWithin<T extends { id: string }>(items: T[], group: T[]): T[] {
  const ids = new Set(group.map((item) => item.id));
  const next = group.values();
  return items.map((item) => (ids.has(item.id) ? next.next().value ?? item : item));
}

/** Keeps the dragged item's centre between the top of the first slot and the bottom of the last one. */
export function clampDragOffset(slots: DockSlot[], draggedIndex: number, dy: number): number {
  const slot = slots[draggedIndex];
  if (!slot || !slots.length) return 0;
  const first = slots[0];
  const last = slots[slots.length - 1];
  const center = slot.top + slot.height / 2;
  return Math.max(first.top - center, Math.min(last.top + last.height - center, dy));
}

/**
 * Where the dragged item lands: the number of other items whose centre sits above the dragged item's centre.
 * The slots are those measured when the drag started, so the result never flickers as items slide aside.
 */
export function dropTargetIndex(slots: DockSlot[], draggedIndex: number, dy: number): number {
  const slot = slots[draggedIndex];
  if (!slot) return draggedIndex;
  const center = slot.top + slot.height / 2 + dy;
  return slots.reduce((count, other, index) => (
    index !== draggedIndex && other.top + other.height / 2 < center ? count + 1 : count
  ), 0);
}

/** How far an item slides aside while another is dragged from `draggedIndex` to `targetIndex`. */
export function slideOffset(slots: DockSlot[], index: number, draggedIndex: number, targetIndex: number): number {
  if (index === draggedIndex) return 0;
  if (draggedIndex < targetIndex && index > draggedIndex && index <= targetIndex) {
    return slots[index - 1].top - slots[index].top;
  }
  if (targetIndex < draggedIndex && index >= targetIndex && index < draggedIndex) {
    return slots[index + 1].top - slots[index].top;
  }
  return 0;
}
