type ShortcutEvent = Pick<KeyboardEvent,
  'code' | 'defaultPrevented' | 'isComposing' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

export function getSegmentedShortcutIndex(event: ShortcutEvent): number | null {
  if (event.defaultPrevented || event.isComposing || event.repeat
    || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  const match = /^(?:Digit|Numpad)([1-6])$/.exec(event.code);
  return match ? Number(match[1]) - 1 : null;
}
