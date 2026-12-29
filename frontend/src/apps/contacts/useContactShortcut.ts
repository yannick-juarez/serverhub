import { useEffect } from 'react';

type ShortcutEvent = Pick<KeyboardEvent, 'defaultPrevented' | 'isComposing' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key' | 'composedPath'>;

export function isPlainContactShortcut(event: ShortcutEvent, keys: string[], allowFileInput = false, allowRepeat = false, allowRadioInput = false, allowCheckboxInput = false): boolean {
  return !event.defaultPrevented && !event.isComposing && (allowRepeat || !event.repeat)
    && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
    && keys.includes(event.key.toLowerCase())
    && !event.composedPath().some((target) => target instanceof HTMLElement
      && (target.isContentEditable
        || (target.matches('input') && !(allowFileInput && target.matches('input[type="file"]'))
          && !(allowRadioInput && target.matches('input[type="radio"]'))
          && !(allowCheckboxInput && target.matches('input[type="checkbox"]')))
        || target.matches('textarea, select, [role="textbox"], [role="combobox"], [role="menu"], [role="menuitem"]')));
}

export default function useContactShortcut(key: string, enabled: boolean, action: () => void, allowRadioInput = false, allowCheckboxInput = false) {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isPlainContactShortcut(event, [key], false, false, allowRadioInput, allowCheckboxInput) || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      action();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [key, enabled, action, allowRadioInput, allowCheckboxInput]);
}
