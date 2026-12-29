export const PX_PER_HOUR = 60;
export const DAY_HEIGHT = 24 * PX_PER_HOUR;
const MIN_ITEM_HEIGHT = PX_PER_HOUR / 2;

type TimedItem = { start: string; end: string };

export function timeToY(isoStr: string): number {
  const d = new Date(isoStr);
  return (d.getHours() * 60 + d.getMinutes()) / 60 * PX_PER_HOUR;
}

/**
 * Keeps the part of each item that falls on the given day, so a multi-day item fills its column instead of
 * running past midnight. `from` and `to` hold the item's real bounds, for labels.
 */
export function clipToDay<T extends TimedItem>(items: T[], day: Date): Array<T & { from: string; to: string }> {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  return items.flatMap((item) => {
    const start = new Date(item.start).getTime();
    const end = Math.max(start, new Date(item.end).getTime());
    // An item that ends exactly at midnight belongs to the day before only.
    if (start >= dayEnd || end < dayStart || (end === dayStart && start < dayStart)) return [];
    return [{
      ...item,
      from: item.start,
      to: item.end,
      start: new Date(Math.max(start, dayStart)).toISOString(),
      end: new Date(Math.min(end, dayEnd)).toISOString(),
    }];
  });
}

/** Vertical position of an item already clipped to one day; it never leaves the 24-hour column. */
export function itemBox({ start, end }: TimedItem): { top: number; height: number } {
  const startY = timeToY(start);
  const endsNextDay = new Date(end).toDateString() !== new Date(start).toDateString();
  const endY = endsNextDay ? DAY_HEIGHT : timeToY(end);
  const height = Math.max(MIN_ITEM_HEIGHT, endY - startY);
  return { top: Math.min(startY, DAY_HEIGHT - height), height };
}
