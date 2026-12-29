import type { ComponentPropsWithoutRef } from "react";
import { useDisplaySettings } from "../core/displaySettingsContext";

export default function ShortcutKey({ children, className = "", ...props }: ComponentPropsWithoutRef<"kbd">) {
  const { settings, altPressed } = useDisplaySettings();
  if (settings.shortcutVisibility === "never"
    || (settings.shortcutVisibility === "alt" && !altPressed)) return null;

  return <kbd {...props} aria-hidden="true" className={`font-sans text-[10px] font-medium opacity-60 ${className}`}>{children}</kbd>;
}
