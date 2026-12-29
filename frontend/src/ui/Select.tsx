import { useId, useRef, useState, type KeyboardEvent } from "react";
import OptionList, { type PickerOption } from "./OptionList";
import PickerTrigger, { type PickerSize } from "./PickerTrigger";
import Popover from "./Popover";

export type { PickerOption } from "./OptionList";

type SelectProps<T extends string> = {
  /** Accessible name; shown above the trigger with showLabel. */
  label: string;
  showLabel?: boolean;
  /** A muted word inside the trigger, before the value ("Channel"). */
  prefix?: string;
  options: PickerOption<T>[];
  value: T | null | undefined;
  onChange: (value: T) => void;
  /** Adds a × to the trigger while a value is chosen. */
  onClear?: () => void;
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  size?: PickerSize;
  align?: "start" | "end";
  monospace?: boolean;
  className?: string;
  /** Highlights the trigger while a value is chosen (filters). */
  highlight?: boolean;
};

/** A dropdown for one choice: colors, icons, descriptions, groups and a filter field for long lists. */
export default function Select<T extends string>({ label, showLabel = false, prefix, options, value, onChange, onClear, placeholder = "Choose…", disabled, searchable, searchPlaceholder, size, align, monospace, className = "", highlight = false }: SelectProps<T>) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  const close = () => { setOpen(false); triggerRef.current?.focus(); };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); }
  };
  const display = current ? current.label : value ? String(value) : "";

  return (
    <div className={`inline-flex min-w-0 flex-col gap-1.5 ${className}`}>
      {showLabel && <span aria-hidden="true" className="text-xs font-medium text-gray-200">{label}</span>}
      <PickerTrigger ref={triggerRef} open={open} disabled={disabled} size={size} active={highlight && !!display}
        label={`${label}: ${display || placeholder}`} prefix={prefix} placeholder={placeholder} popupId={`${id}-popup`}
        icon={current?.icon} onClick={() => setOpen(!open)} onKeyDown={onKeyDown} onClear={onClear} clearLabel={`Clear ${label.toLowerCase()}`}>
        {display && <>
          {current?.color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: current.color }} />}
          <span className={`truncate ${monospace ? "font-mono text-[11px]" : ""}`}>{display}</span>
        </>}
      </PickerTrigger>
      <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} matchWidth align={align} role="presentation" id={`${id}-popup`} className="w-max max-w-80">
        <OptionList label={label} options={options} value={value} autoFocus searchable={searchable} searchPlaceholder={searchPlaceholder} monospace={monospace}
          onChange={onChange} onDone={close} />
      </Popover>
    </div>
  );
}
