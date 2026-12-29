export function groupByInitial<T>(items: T[], nameOf: (item: T) => string): { initial: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const first = Array.from(nameOf(item).trim().normalize('NFD'))[0] ?? '';
    const initial = /^\p{L}$/u.test(first) ? Array.from(first.toLocaleUpperCase('en'))[0] : '#';
    const group = groups.get(initial) ?? [];
    group.push(item);
    groups.set(initial, group);
  }
  return [...groups].sort(([a], [b]) => a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b, 'en'))
    .map(([initial, sectionItems]) => ({ initial, items: sectionItems }));
}
