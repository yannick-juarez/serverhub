import { useCallback, useState } from "react";
import { HiOutlineArrowDownTray, HiOutlinePencil, HiOutlineTrash } from "react-icons/hi2";
import { deleteInterfaceFile, renameInterfaceFile, saveInterfaceFileToDisk, type InterfaceFile } from "../../../api/upload";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import type { ContextMenuItems } from "../../../ui/ContextMenu";
import RenameDialog from "../../../ui/RenameDialog";
import { useToaster } from "../../../ui/toaster-context";
import { drafts } from "./tableFiles";

const message = (error: unknown) => (error instanceof Error ? error.message : undefined);

/** Context menu of the files in the source picker, with its dialogs. The callbacks let the page showing the file follow. */
export function useTableFileMenu({ reload, onRenamed, onDeleted }: {
  reload: () => void; onRenamed?: (id: string, name: string) => void; onDeleted?: (id: string) => void;
}) {
  const toaster = useToaster();
  const [renaming, setRenaming] = useState<InterfaceFile | null>(null);
  const [deleting, setDeleting] = useState<InterfaceFile | null>(null);
  const [busy, setBusy] = useState(false);

  const menuFor = useCallback((file: InterfaceFile): ContextMenuItems => [
    { label: "Rename…", icon: <HiOutlinePencil />, onSelect: () => setRenaming(file) },
    { label: "Download", icon: <HiOutlineArrowDownTray />, title: "The last saved version",
      onSelect: () => { saveInterfaceFileToDisk(file).catch((reason) => toaster.error("Unable to download", { description: message(reason) })); } },
    { type: "separator" },
    { label: "Delete…", icon: <HiOutlineTrash />, tone: "danger", onSelect: () => setDeleting(file) },
  ], [toaster]);

  const rename = async (next: string) => {
    if (!renaming) return false;
    try {
      const { name } = await renameInterfaceFile(renaming.id, next);
      const draft = drafts.get(renaming.id);
      if (draft) drafts.set(renaming.id, { ...draft, file: { ...draft.file, name } });
      onRenamed?.(renaming.id, name);
      reload();
      return true;
    } catch (reason) { toaster.error("Unable to rename", { description: message(reason) }); return false; }
  };
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteInterfaceFile(deleting.id);
      drafts.delete(deleting.id);
      toaster.success("File deleted");
      reload();
      onDeleted?.(deleting.id);
    } catch (reason) { toaster.error("Unable to delete", { description: message(reason) }); }
    finally { setBusy(false); setDeleting(null); }
  };

  const dialogs = <>
    <RenameDialog open={!!renaming} title="Rename file" name={renaming?.name ?? ""} onRename={rename} onClose={() => setRenaming(null)} />
    <ConfirmDialog open={!!deleting} tone="danger" title={`Delete ${deleting?.name ?? ""}?`} confirmLabel="Delete" loading={busy}
      description="The file is deleted from Assets and from Sources, for everyone. Graphs that read it will stop working."
      onConfirm={() => { void remove(); }} onCancel={() => setDeleting(null)} />
  </>;
  return { menuFor, dialogs, rename: setRenaming, remove: setDeleting };
}
