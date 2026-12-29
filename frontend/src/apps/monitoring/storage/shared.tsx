import type { ReactNode } from "react";
import { HiOutlineArrowLeft, HiOutlineTrash } from "react-icons/hi2";
import AppToolbar from "../../../ui/AppToolbar";
import Button from "../../../ui/Button";
import ShortcutKey from "../../../ui/ShortcutKey";
import { formatBytes } from "../format";
import { groupFiles } from "./model";
import type { LargeFile } from "../../../api/monitoring";

/**
 * App toolbar of a level-2 storage page. It replaces the Monitoring toolbar in place:
 * the page title, a back button where the section switcher was, and the tool's actions on the right.
 */
export function SubpageHeader({ title, detail, onBack, actions }: {
  title: string;
  detail?: ReactNode;
  onBack: () => void;
  actions?: ReactNode;
}) {
  return (
    <AppToolbar title={title} className="-mx-4 sm:-mx-6">
      <Button variant="secondary" onClick={onBack} aria-keyshortcuts="Escape" title="Back to storage (Esc)">
        <HiOutlineArrowLeft aria-hidden="true" className="h-4 w-4" /> Storage <ShortcutKey>Esc</ShortcutKey>
      </Button>
      {detail ? <span className="text-xs tabular-nums text-gray-400">{detail}</span> : null}
      {actions ? <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div> : null}
    </AppToolbar>
  );
}

export function Breadcrumbs({ path, onNavigate, disabled }: { path: string; onNavigate: (path: string) => void; disabled: boolean }) {
  const parts = path.split("/").filter(Boolean);
  return (
    <nav aria-label="Current folder" className="flex min-w-0 flex-wrap items-center gap-0.5 font-mono text-xs">
      <button type="button" disabled={disabled || parts.length === 0} onClick={() => onNavigate("/")}
        className="rounded px-1 py-0.5 text-gray-400 transition hover:bg-white/10 hover:text-white disabled:cursor-default">/</button>
      {parts.map((part, index) => {
        const target = `/${parts.slice(0, index + 1).join("/")}`;
        const last = index === parts.length - 1;
        return (
          <span key={target} className="flex items-center gap-0.5">
            {index > 0 && <span aria-hidden="true" className="text-gray-600">/</span>}
            <button type="button" disabled={disabled || last} aria-current={last ? "page" : undefined} onClick={() => onNavigate(target)}
              className={`rounded px-1 py-0.5 transition ${last ? "font-semibold text-white" : "text-gray-400 hover:bg-white/10 hover:text-white"} disabled:cursor-default`}>
              {part}
            </button>
          </span>
        );
      })}
    </nav>
  );
}

export function DeleteFileButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={`Delete ${name}`} title="Delete file" onClick={onClick}
      className="rounded p-1 text-gray-500 opacity-0 transition hover:bg-red-500/10 hover:text-red-300 focus-visible:opacity-100 group-hover:opacity-100">
      <HiOutlineTrash aria-hidden="true" className="h-3.5 w-3.5" />
    </button>
  );
}

/** Stacked bar of large files by type; segments dim when another group is filtered. */
export function CategoryBar({ files, activeGroup, className = "h-3" }: { files: LargeFile[]; activeGroup?: string | null; className?: string }) {
  const groups = groupFiles(files);
  const total = groups.reduce((sum, g) => sum + g.size, 0);
  return (
    <div className={`flex w-full gap-0.5 ${className}`} role="img"
      aria-label={`Breakdown by type: ${groups.map((g) => `${g.label} ${formatBytes(g.size)}`).join(", ")}`}>
      {groups.map((group) => (
        <span key={group.id} title={`${group.label} · ${formatBytes(group.size)}`}
          className={`h-full first:rounded-l last:rounded-r transition-opacity ${activeGroup && activeGroup !== group.id ? "opacity-30" : ""}`}
          style={{ width: `${total > 0 ? (group.size / total) * 100 : 0}%`, minWidth: 3, backgroundColor: group.color }} />
      ))}
    </div>
  );
}
