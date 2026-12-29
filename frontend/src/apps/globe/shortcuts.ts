type ShortcutEvent = Pick<KeyboardEvent,
  "key" | "code" | "defaultPrevented" | "isComposing" | "repeat" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

export function getGlobeShortcut(event: ShortcutEvent): string | null {
  if (event.defaultPrevented || event.isComposing || event.repeat
    || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  if (event.code === "Space") return "Space";
  if (event.key === "Escape") return "Escape";
  const key = event.key.toUpperCase();
  return ["F", "M", "V", "L", "G", "H", "O", "T", "K", "Y", "D", "R", "P", "N", "W"].includes(key) ? key : null;
}
