import type { ReactNode } from "react";
import ShortcutKey from "../../../ui/ShortcutKey";

/** A row of the Layers panel turning one thing of the map on or off. Its shortcut also works with the panel closed. */
export default function DisplaySwitch({ icon, label, shortcut, checked, onToggle }: {
  icon: ReactNode; label: string; shortcut: string; checked: boolean; onToggle: () => void;
}) {
  return <button type="button" role="switch" aria-checked={checked} aria-keyshortcuts={shortcut} title={`${label} (${shortcut})`} onClick={onToggle}
    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-gray-200 transition hover:bg-white/5">
    <span aria-hidden="true" className="flex w-4 justify-center text-gray-400">{icon}</span>
    <span className="mr-auto">{label}</span>
    <ShortcutKey>{shortcut}</ShortcutKey>
    <span aria-hidden="true" className={`inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition ${checked ? "border-emerald-500/50 bg-emerald-600/40" : "border-white/15 bg-white/10"}`}>
      <span className={`h-2.5 w-2.5 rounded-full bg-white transition-transform motion-reduce:transition-none ${checked ? "translate-x-3.5" : "translate-x-0.5"}`} />
    </span>
  </button>;
}
