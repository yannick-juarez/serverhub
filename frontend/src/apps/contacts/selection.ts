export function toggleContactSelection<T>(selected: ReadonlySet<T>, id: T, checked: boolean): Set<T> {
  const next = new Set(selected);
  if (checked) next.add(id); else next.delete(id);
  return next;
}

export function selectVisibleContacts<T>(selected: ReadonlySet<T>, visible: readonly T[], checked: boolean): Set<T> {
  const next = new Set(selected);
  for (const id of visible) {
    if (checked) next.add(id); else next.delete(id);
  }
  return next;
}

export function isSelectionClick(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return event.ctrlKey || event.metaKey;
}
