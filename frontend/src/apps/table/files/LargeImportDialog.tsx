import { useEffect, useState } from "react";
import { formatFileSize, largeFilesWarning } from "../../../api/upload";
import Button from "../../../ui/Button";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import Modal from "../../../ui/Modal";
import ProgressBar from "../../../ui/ProgressBar";
import type { TableFiles } from "./tableFiles";

/** Quick imports end before the dialog shows. */
const PROGRESS_DELAY_MS = 400;

/** Asks before importing large files, then shows how far the upload is. */
export default function LargeImportDialog({ files: { pending, progress, confirmPending, cancelImport } }: { files: TableFiles }) {
  const warning = pending ? largeFilesWarning(pending) : null;
  const isImporting = progress !== null;
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isImporting) return;
    const timer = window.setTimeout(() => setIsSlow(true), PROGRESS_DELAY_MS);
    return () => { window.clearTimeout(timer); setIsSlow(false); };
  }, [isImporting]);
  return <>
    <ConfirmDialog open={warning !== null} title={warning?.title ?? ""} description={warning?.description ?? ""} confirmLabel="Import anyway"
      onConfirm={confirmPending} onCancel={cancelImport} />
    <Modal open={isImporting && isSlow} title="Importing" size="sm" busy onClose={cancelImport}>
      <ProgressBar label="Uploading..." tone="neutral" value={progress?.sent ?? 0} max={progress?.total ?? 1}
        detail={progress ? `${formatFileSize(progress.sent)} of ${formatFileSize(progress.total)}` : null} />
      <div className="flex justify-end"><Button variant="secondary" onClick={cancelImport}>Cancel upload</Button></div>
    </Modal>
  </>;
}
