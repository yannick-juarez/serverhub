import type { ReactNode } from "react";
import { LuX } from "react-icons/lu";
import { dismissWarnings, useDismissedWarnings, warningKey } from "../dismissed";

function Dismiss({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick}
    className="shrink-0 rounded p-0.5 opacity-70 transition hover:bg-white/10 hover:opacity-100 focus-visible:opacity-100"><LuX className="h-3 w-3" /></button>;
}

/** The warnings of a Locations or Orbits source, folded; each can be dismissed, or all at once. */
export function SourceWarnings({ source, warnings = [], className = "" }: { source: string; warnings?: string[]; className?: string }) {
  const dismissed = useDismissedWarnings();
  const shown = [...new Set(warnings)].filter((warning) => !dismissed.has(warningKey(source, warning)));
  if (!shown.length) return null;
  return <div className={`flex items-start gap-1 text-[11px] text-amber-300 ${className}`}>
    <details className="min-w-0 flex-1">
      <summary className="cursor-pointer">{shown.length} warning{shown.length > 1 ? "s" : ""}</summary>
      {shown.map((warning) => <div key={warning} className="mt-1 flex items-start gap-1">
        <p className="min-w-0 flex-1 break-words">{warning}</p>
        {shown.length > 1 && <Dismiss label="Dismiss this warning" onClick={() => dismissWarnings([warningKey(source, warning)])} />}
      </div>)}
    </details>
    <Dismiss label={shown.length > 1 ? "Dismiss all warnings" : "Dismiss warning"} onClick={() => dismissWarnings(shown.map((warning) => warningKey(source, warning)))} />
  </div>;
}

/** A boxed notice about the whole panel. */
export function Notice({ children, onDismiss }: { children: ReactNode; onDismiss: () => void }) {
  return <div role="status" className="flex shrink-0 items-start gap-1.5 rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-100">
    <p className="min-w-0 flex-1 break-words">{children}</p>
    <Dismiss label="Dismiss" onClick={onDismiss} />
  </div>;
}
