import { useId, useRef, useState, type KeyboardEvent } from "react";
import OptionList, { type PickerOption } from "./OptionList";
import PickerTrigger, { type PickerSize } from "./PickerTrigger";
import Popover from "./Popover";

type MultiSelectProps<T extends string> = {
  label: string;
  showLabel?: boolean;
  prefix?: string;
  options: PickerOption<T>[];
  value: T[];
  onChange: (value: T[]) => void;
  /** Shown while nothing is chosen ("All statuses"). */
  placeholder?: string;
  /** Shown when every option is chosen; the labels are listed otherwise. */
  allLabel?: string;
  /** Adds a × that empties the selection; on by default. */
  clearable?: boolean;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  bulkActions?: boolean;
  size?: PickerSize;
  align?: "start" | "end";
  monospace?: boolean;
  className?: string;
};

/**
 * A dropdown for several choices: checkbox rows, a filter field for long lists, All / None, "Only" on hover,
 * Shift+click for a span. The trigger sums the choice up: colors, then "Pending, Shipped +2".
 */
export default function MultiSelect<T extends string>({ label, showLabel = false, prefix, options, value, onChange, placeholder = "Any", allLabel, clearable = true, disabled, searchable, searchPlaceholder, bulkActions, size, align, monospace, className = "" }: MultiSelectProps<T>) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const chosen = value.map((item) => options.find((option) => option.value === item) ?? { value: item, label: String(item) } as PickerOption<T>);
  const every = options.length > 0 && options.every((option) => value.includes(option.value));
  const summary = !chosen.length ? "" : every && allLabel ? allLabel
    : chosen.length <= 2 ? chosen.map((option) => option.label).join(", ") : `${chosen[0].label}, ${chosen[1].label} +${chosen.length - 2}`;
  const colors = chosen.map((option) => option.color).filter(Boolean).slice(0, 4) as string[];
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); }
  };

  return (
    <div className={`inline-flex min-w-0 flex-col gap-1.5 ${className}`}>
      {showLabel && <span aria-hidden="true" className="text-xs font-medium text-gray-200">{label}</span>}
      <PickerTrigger ref={triggerRef} open={open} disabled={disabled} size={size} active={chosen.length > 0}
        label={`${label}: ${summary || placeholder}`} prefix={prefix} placeholder={placeholder} popupId={`${id}-popup`}
        onClick={() => setOpen(!open)} onKeyDown={onKeyDown} onClear={clearable ? () => onChange([]) : undefined} clearLabel={`Clear ${label.toLowerCase()}`}>
        {summary && <>
          {colors.length > 0 && <span className="flex shrink-0 -space-x-0.5">
            {colors.map((color, index) => <span key={index} className="h-2 w-2 rounded-full ring-1 ring-black" style={{ backgroundColor: color }} />)}
          </span>}
          <span className={`truncate ${monospace ? "font-mono text-[11px]" : ""}`}>{summary}</span>
        </>}
      </PickerTrigger>
      <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} matchWidth align={align} role="presentation" id={`${id}-popup`} className="w-max min-w-56 max-w-80">
        <OptionList multiple label={label} options={options} value={value} autoFocus searchable={searchable} searchPlaceholder={searchPlaceholder}
          bulkActions={bulkActions} monospace={monospace} onChange={onChange} onDone={() => { setOpen(false); triggerRef.current?.focus(); }} />
      </Popover>
    </div>
  );
}
