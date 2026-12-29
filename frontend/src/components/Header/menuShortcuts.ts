import type { MenuConfig } from '../../menus/MenuConfig';

type ShortcutEvent = Pick<KeyboardEvent, 'defaultPrevented' | 'isComposing' | 'altKey' | 'key' | 'ctrlKey'
  | 'metaKey' | 'shiftKey' | 'repeat' | 'composedPath' | 'preventDefault'>;

export function handleMenuShortcut(event: ShortcutEvent, menus: MenuConfig[]): void {
  if (event.defaultPrevented || event.isComposing || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== 'n' && key !== 'r' && key !== 'i' && key !== 'g') return;
  const modified = event.ctrlKey || event.metaKey;
  if ((key === 'i' && (!modified || event.shiftKey)) || (modified && key !== 'n' && key !== 'i')) return;
  if (!modified) {
    if ((event.shiftKey && key !== 'n') || event.composedPath().some((target) => target instanceof HTMLElement
      && (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"], [role="combobox"], [role="menu"], [role="menuitem"]')))) return;
  }
  const shortcut = modified ? (key === 'i' ? 'Ctrl+I' : event.shiftKey ? 'Ctrl+Shift+N' : 'Ctrl+N')
    : event.shiftKey ? 'Shift+N' : key.toUpperCase();
  const item = menus.flatMap((menu) => menu.items).find((candidate) => candidate.shortcut === shortcut);
  if (!item || (item.disabled && (!modified || key === 'i'))) return;
  event.preventDefault();
  if (!event.repeat && !item.disabled) item.action?.();
}
