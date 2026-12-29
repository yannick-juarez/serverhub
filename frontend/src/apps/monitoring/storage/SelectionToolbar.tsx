import { useEffect, useRef, useState } from "react";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  HiOutlineArchiveBox, HiOutlineCheckCircle, HiOutlineChevronDown, HiOutlineClipboardDocument, HiOutlineDocumentDuplicate, HiOutlinePencilSquare,
  HiOutlineTrash, HiOutlineXMark,
} from "react-icons/hi2";
import Button from "../../../ui/Button";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import Modal from "../../../ui/Modal";
import ShortcutKey from "../../../ui/ShortcutKey";
import Input from "../../../components/Input";
import type { TreeEntry } from "../../../api/monitoring";
import { compressStorageEntries, deleteStorageEntries, duplicateStorageEntries, renameStorageEntry } from "../../../api/monitoring";
import { errorMessage, formatBytes } from "../format";
import { copyText } from "../../../ui/clipboard";

function NameDialog({ open, title, label, initial, submitLabel, busy, onSubmit, onClose }: {
  open: boolean;
  title: string;
  label: string;
  initial: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    setValue(initial);
    // Select the base name so typing replaces it but keeps the extension.
    window.setTimeout(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const dot = initial.indexOf(".", 1);
      input.setSelectionRange(0, dot > 0 ? dot : initial.length);
    }, 0);
  }, [open, initial]);
  const trimmed = value.trim();
  return (
    <Modal open={open} title={title} size="sm" busy={busy} onClose={onClose}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (trimmed) onSubmit(trimmed); }}>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-gray-200">{label}</span>
          <Input ref={inputRef} value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} spellCheck={false} />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!trimmed || trimmed.includes("/")}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

type Dialog = "rename" | "compress" | "delete" | null;

/**
 * Actions on the explorer's selection: copy paths, rename, compress to .tar.gz, delete.
 * Lives in the breadcrumb row; outside selection mode it only offers "Select", which checks nothing by itself.
 */
export default function SelectionToolbar({ folderName, entries, selected, selecting, onStart, onSelectAll, onSelectNone, onClear, onMutated, onError }: {
  folderName: string;
  entries: TreeEntry[];
  selected: Set<string>;
  /** Selection mode is on, even with nothing checked yet. */
  selecting: boolean;
  onStart: () => void;
  onSelectAll: () => void;
  onSelectNone: () => void;
  /** Leaves selection mode. */
  onClear: () => void;
  onMutated: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const chosen = entries.filter((entry) => selected.has(entry.path));
  const size = chosen.reduce((sum, entry) => sum + entry.size, 0);
  const folders = chosen.filter((entry) => entry.kind === "directory").length;
  const single = chosen.length === 1 ? chosen[0] : null;

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    try {
      const message = await action();
      setDialog(null);
      onClear();
      onMutated(message);
    } catch (error) {
      onError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const allChosen = entries.length > 0 && chosen.length === entries.length;
  const modKey = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
  const nothing = chosen.length === 0;

  if (!selecting) {
    return (
      <Button size="sm" variant="secondary" disabled={entries.length === 0} onClick={onStart} title={`Choose items of this folder (${modKey}A selects all)`}>
        <HiOutlineCheckCircle aria-hidden="true" className="h-3.5 w-3.5" /> Select
      </Button>
    );
  }

  return (
    <div role="toolbar" aria-label="Selection actions" className="flex flex-wrap items-center gap-1 rounded-lg border border-white/15 bg-white/[0.03] p-0.5 pl-2.5">
      <span className="mr-1 text-xs tabular-nums text-gray-300">
        <span className="font-semibold text-white">{chosen.length}</span> selected · {formatBytes(size)}
      </span>
      <Button size="sm" variant="secondary" className="!border-transparent" disabled={entries.length === 0}
        onClick={allChosen ? onSelectNone : onSelectAll} title={`${allChosen ? "Select none" : "Select all"} (${modKey}A)`}>
        {allChosen ? "None" : "All"} <ShortcutKey>{modKey}A</ShortcutKey>
      </Button>
      <Button size="sm" variant="secondary" className="!border-transparent" disabled={nothing} title="Copy paths"
        onClick={() => void copyText(chosen.map((entry) => entry.path).join("\n"))
          .then(() => onMutated(chosen.length === 1 ? "Path copied." : `${chosen.length} paths copied.`))
          .catch(() => onError("The clipboard is not available."))}>
        <HiOutlineClipboardDocument aria-hidden="true" className="h-3.5 w-3.5" /> Copy path
      </Button>
      <Button size="sm" variant="secondary" className="!border-transparent" disabled={!single} onClick={() => setDialog("rename")}>
        <HiOutlinePencilSquare aria-hidden="true" className="h-3.5 w-3.5" /> Rename
      </Button>
      <Button size="sm" variant="secondary" className="!border-transparent" disabled={busy || nothing} title="Copy next to the original"
        onClick={() => void run(async () => {
          const result = await duplicateStorageEntries(chosen.map((entry) => entry.path));
          result.failed.forEach((failure) => onError(`${failure.path.split("/").pop()}: ${failure.error}`));
          return result.created.length === 1 ? `${result.created[0].split("/").pop()} created.` : `${result.created.length} copies created.`;
        })}>
        <HiOutlineDocumentDuplicate aria-hidden="true" className="h-3.5 w-3.5" /> Duplicate
      </Button>
      <Button size="sm" variant="secondary" className="!border-transparent" disabled={nothing} onClick={() => setDialog("compress")}>
        <HiOutlineArchiveBox aria-hidden="true" className="h-3.5 w-3.5" /> Compress
      </Button>
      <Button size="sm" variant="destructive" disabled={nothing} onClick={() => setDialog("delete")}>
        <HiOutlineTrash aria-hidden="true" className="h-3.5 w-3.5" /> Delete
      </Button>
      <Button size="sm" variant="secondary" className="!border-transparent" onClick={onClear} aria-label="Leave selection" title="Leave selection (Esc)">
        <HiOutlineXMark aria-hidden="true" className="h-3.5 w-3.5" /> <ShortcutKey>Esc</ShortcutKey>
      </Button>

      <NameDialog open={dialog === "rename"} title="Rename" label="New name" initial={single?.name ?? ""} submitLabel="Rename" busy={busy}
        onClose={() => setDialog(null)}
        onSubmit={(name) => single && void run(async () => {
          await renameStorageEntry(single.path, name);
          return `Renamed to ${name}.`;
        })} />

      <NameDialog open={dialog === "compress"} title={`Compress ${chosen.length === 1 ? chosen[0].name : `${chosen.length} items`}`}
        label="Archive name (.tar.gz, created in this folder)" initial={`${single ? single.name : folderName}.tar.gz`} submitLabel="Compress" busy={busy}
        onClose={() => setDialog(null)}
        onSubmit={(name) => void run(async () => {
          const result = await compressStorageEntries(chosen.map((entry) => entry.path), name);
          return `${result.path.split("/").pop()} created (${formatBytes(result.size)}).`;
        })} />

      <ConfirmDialog open={dialog === "delete"} tone="danger" loading={busy}
        title={`Delete ${chosen.length === 1 ? chosen[0].name : `${chosen.length} items`}?`}
        description={`This permanently removes ${formatBytes(size)}${folders ? `, including ${folders} folder${folders > 1 ? "s" : ""} and everything inside` : ""}. Nothing goes to a trash.`}
        confirmLabel="Delete" onCancel={() => setDialog(null)}
        onConfirm={() => void run(async () => {
          const result = await deleteStorageEntries(chosen.map((entry) => entry.path));
          result.failed.forEach((failure) => onError(`${failure.path.split("/").pop()}: ${failure.error}`));
          return `${result.deleted.length} item${result.deleted.length > 1 ? "s" : ""} deleted · ${formatBytes(result.freed)} freed.`;
        })}>
        <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-white/10 bg-white/5 px-3 py-2 font-mono text-[11px] text-gray-300">
          {chosen.map((entry) => <li key={entry.path} className="truncate">{entry.kind === "directory" ? `${entry.name}/` : entry.name}</li>)}
        </ul>
      </ConfirmDialog>
    </div>
  );
}

/** Folder shortcuts folded into one menu, to leave the row to the breadcrumb and the selection tools. */
export function GoToMenu({ shortcuts, current, onNavigate }: {
  shortcuts: Array<{ label: string; path: string }>;
  current: string;
  onNavigate: (path: string) => void;
}) {
  return (
    <Menu as="div" className="relative">
      <MenuButton as={Button} size="sm" variant="secondary">
        Go to <HiOutlineChevronDown aria-hidden="true" className="h-3 w-3" />
      </MenuButton>
      <MenuItems modal={false} anchor="bottom end"
        className="z-50 mt-1 min-w-44 rounded-lg border border-white/10 bg-zinc-950/95 p-1 text-white shadow-xl backdrop-blur-md focus:outline-none">
        {shortcuts.map((shortcut) => (
          <MenuItem key={shortcut.path} disabled={shortcut.path === current}>
            <button type="button" onClick={() => onNavigate(shortcut.path)}
              className="flex w-full items-center gap-4 whitespace-nowrap rounded px-3 py-1.5 text-left text-xs data-[focus]:bg-white/10 data-[disabled]:opacity-40">
              {shortcut.label}
              <span className="ml-auto font-mono text-[11px] text-gray-500">{shortcut.path}</span>
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
}
