import { useEffect, useState } from "react";
import { HiOutlineArrowDownTray, HiOutlinePaperClip } from "react-icons/hi2";
import { fetchMessageAttachment, type MessageAttachment } from "../../../api/messages";

const previewTypes = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "audio/mpeg", "audio/ogg", "audio/wav", "audio/webm",
  "video/mp4", "video/webm", "video/ogg",
]);

export default function MessageAttachmentView({ attachment, workspaceId, detail }: {
  attachment: MessageAttachment;
  workspaceId: string;
  /** Who sent it and when: shows a compact row, without downloading a preview. */
  detail?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requested = detail === undefined && previewTypes.has(attachment.content_type);

  useEffect(() => {
    if (!requested) return;
    let active = true;
    let objectUrl: string | null = null;
    setLoading(true);
    setError(null);
    fetchMessageAttachment(workspaceId, attachment.attachment_id)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(new Blob([blob], {
          type: previewTypes.has(attachment.content_type) ? attachment.content_type : "application/octet-stream",
        }));
        setUrl(objectUrl);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Unable to load attachment.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [workspaceId, attachment.attachment_id, attachment.content_type, requested]);

  const download = async () => {
    let downloadUrl = url;
    try {
      if (!downloadUrl) {
        setLoading(true);
        setError(null);
        downloadUrl = URL.createObjectURL(await fetchMessageAttachment(workspaceId, attachment.attachment_id));
      }
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = attachment.name;
      link.click();
      if (downloadUrl !== url) {
        const temporaryUrl = downloadUrl;
        window.setTimeout(() => URL.revokeObjectURL(temporaryUrl), 1000);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to download attachment.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`text-gray-100 ${detail === undefined ? "mt-2 max-w-sm rounded-xl border border-white/10 bg-white/5 p-2" : "rounded p-1.5 hover:bg-white/5"}`}>
      {url && attachment.content_type.startsWith("image/") && previewTypes.has(attachment.content_type) && (
        <img src={url} alt={attachment.name} className="mb-2 max-h-60 max-w-full rounded object-contain" />
      )}
      {url && attachment.content_type.startsWith("audio/") && previewTypes.has(attachment.content_type) && (
        <audio controls src={url} className="mb-2 max-w-full">Audio preview unavailable.</audio>
      )}
      {url && attachment.content_type.startsWith("video/") && previewTypes.has(attachment.content_type) && (
        <video controls src={url} className="mb-2 max-h-60 max-w-full rounded">Video preview unavailable.</video>
      )}
      <div className="flex items-center gap-2 text-xs">
        <HiOutlinePaperClip className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 break-all">
          {attachment.name} ({(attachment.size / 1024).toFixed(1)} KB)
          {detail && <span className="block truncate text-gray-400">{detail}</span>}
        </span>
        <button type="button" onClick={() => void download()} disabled={loading} title={`Download ${attachment.name}`}
          aria-label={`Download ${attachment.name}`} className="rounded p-1 hover:bg-white/10 disabled:opacity-50">
          <HiOutlineArrowDownTray className="h-4 w-4" />
        </button>
      </div>
      {loading && <p className="mt-1 text-xs">Loading attachment...</p>}
      {error && <p role="alert" className="mt-1 text-xs text-rose-300">{error} — select download to retry.</p>}
    </div>
  );
}
