import type { KeyboardEvent, ReactNode, Ref } from "react";
import { HiChevronDown, HiXMark } from "react-icons/hi2";

export type PickerSize = "sm" | "md";

const sizeClasses: Record<PickerSize, string> = {
  sm: "min-h-7 py-1 pl-2 text-xs",
  md: "min-h-8 py-1.5 pl-2.5 text-xs",
};

/**
 * The button that opens a dropdown, a date picker or a multi-select: a value (or a muted placeholder),
 * an optional muted prefix ("Status"), a chevron, or a clear button once something is chosen.
 */
export default function PickerTrigger({ ref, open, active = false, disabled = false, size = "md", label, prefix, icon, placeholder, children, popupId, popup = "listbox", onClick, onKeyDown, onClear, clearLabel, className = "", buttonClassName = "" }: {
  ref?: Ref<HTMLButtonElement>;
  open: boolean;
  /** Highlights the trigger, e.g. a filter in use. */
  active?: boolean;
  disabled?: boolean;
  size?: PickerSize;
  /** Accessible name, read before the value. */
  label: string;
  prefix?: string;
  icon?: ReactNode;
  placeholder?: string;
  children?: ReactNode;
  popupId: string;
  popup?: "listbox" | "dialog";
  onClick: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  /** Shown as × while something is chosen. */
  onClear?: () => void;
  clearLabel?: string;
  className?: string;
  buttonClassName?: string;
}) {
  const empty = children === undefined || children === null || children === "";
  const clearable = !!onClear && !empty && !disabled;
  return (
    <span className={`relative inline-flex min-w-0 max-w-full ${className}`}>
      <button ref={ref} type="button" disabled={disabled} aria-haspopup={popup} aria-expanded={open} aria-controls={open ? popupId : undefined}
        aria-label={label} onClick={onClick} onKeyDown={onKeyDown}
        className={`inline-flex w-full min-w-0 items-center gap-2 rounded-lg border pr-8 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50 ${sizeClasses[size]} ${active ? "border-white/30 bg-white/10 text-white" : "border-white/15 bg-white/5 text-gray-200"} ${open ? "border-white/40" : ""} enabled:hover:bg-white/10 ${buttonClassName}`}>
        {icon && <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center text-gray-400 [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>}
        {prefix && <span aria-hidden="true" className="shrink-0 text-gray-500">{prefix}</span>}
        <span aria-hidden="true" className={`flex min-w-0 flex-1 items-center gap-1.5 truncate ${empty ? "text-gray-400" : ""}`}>{empty ? placeholder : children}</span>
      </button>
      {clearable
        ? <button type="button" aria-label={clearLabel ?? `Clear ${label.toLowerCase()}`} title="Clear" onClick={onClear}
          className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-gray-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
          <HiXMark aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
        : <HiChevronDown aria-hidden="true" className={`pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-500 transition ${open ? "rotate-180" : ""}`} />}
    </span>
  );
}
