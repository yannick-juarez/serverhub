import { useEffect, useId, useRef, type ReactNode } from "react";
import ShortcutKey from "./ShortcutKey";
import Tooltip from "./Tooltip";
import { getSegmentedShortcutIndex } from "./segmented-shortcuts";

type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  /** Shown instead of the label, which stays the accessible name. */
  icon?: ReactNode;
  /** Explains the option on hover and on keyboard focus. */
  tooltip?: string;
  disabled?: boolean;
};

type SegmentedControlProps<T extends string> = {
  label: string;
  hideLabel?: boolean;
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  keyboardShortcuts?: boolean;
};

export default function SegmentedControl<T extends string>({ label, hideLabel = false, value, options, onChange, className = "", keyboardShortcuts = false }: SegmentedControlProps<T>) {
  const name = useId();
  const controlRef = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    if (!keyboardShortcuts) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const index = getSegmentedShortcutIndex(event);
      const control = controlRef.current;
      if (index === null || !control || control.closest('[inert], [aria-hidden="true"]')) return;
      const option = options[index];
      if (!option || option.disabled) return;

      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]'))
        .filter((dialog) => !dialog.closest('[inert], [aria-hidden="true"]'));
      const activeDialog = dialogs[dialogs.length - 1] ?? null;
      if (control.closest('[role="dialog"], [role="alertdialog"]') !== activeDialog
        || (activeDialog && !event.composedPath().includes(activeDialog))) return;

      if (event.composedPath().some((target) => target instanceof HTMLElement
        && (target.isContentEditable
          || target.matches('textarea, select, [role="textbox"], [role="combobox"], [role="menu"], [role="menuitem"]')
          || (target.matches('input') && !(target.matches('input[type="radio"]') && control.contains(target)))))) return;

      event.preventDefault();
      if (option.value !== value) onChange(option.value);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [keyboardShortcuts, options, value, onChange]);

  return (
    <fieldset ref={controlRef} className={className}>
      <legend className={hideLabel ? "sr-only" : "mb-2 text-xs font-medium text-gray-200"}>{label}</legend>
      <div className="inline-flex max-w-full flex-wrap rounded-xl border border-white/15 bg-white/5 p-1">
        {options.map((option, index) => (
          <Tooltip key={option.value} title={option.icon ? option.label : undefined} content={option.tooltip}>
          <label className={option.disabled ? "cursor-not-allowed" : "cursor-pointer"}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={option.disabled}
              aria-label={option.icon ? option.label : undefined}
              aria-description={option.tooltip}
              aria-keyshortcuts={keyboardShortcuts && index < 6 && !option.disabled ? String(index + 1) : undefined}
              onChange={() => onChange(option.value)}
              className="peer sr-only"
            />
            <span className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium text-white/75 transition hover:bg-white/10 peer-checked:bg-white peer-checked:text-black peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-300 peer-disabled:opacity-40 peer-disabled:hover:bg-transparent">
              {option.icon ?? option.label}
              {keyboardShortcuts && index < 6 && <ShortcutKey>{index + 1}</ShortcutKey>}
            </span>
          </label>
          </Tooltip>
        ))}
      </div>
    </fieldset>
  );
}
