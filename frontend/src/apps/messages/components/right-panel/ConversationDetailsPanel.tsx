import type { ReactNode } from "react";
import { HiOutlineArrowDownTray, HiOutlinePencilSquare } from "react-icons/hi2";
import type { MessageAttachment } from "../../../../api/messages";
import Button from "../../../../ui/Button";
import CollapsibleSection from "../../../../ui/CollapsibleSection";
import Toggle from "../../../../ui/Toggle";
import { UserRow } from "../../../../ui/Users";
import type { ChatMessage, ChatMode, ProfilePreview, WorkspaceMember } from "../../types";
import MessageAttachmentView from "../MessageAttachment";

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-4">
    <dt className="shrink-0 text-xs text-gray-400">{label}</dt>
    <dd className="min-w-0 break-words text-right text-xs text-gray-100">{children}</dd>
  </div>
);

const formatDate = (value: string) => new Date(value).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

export default function ConversationDetailsPanel({ mode, title, description, visibility, createdAt, unread, members, attachments, workspaceId, statusColor, pinned, muted, marksDisabled, onPin, onMute, onEdit, onExport, onOpenProfile }: {
  mode: ChatMode;
  title: string;
  description?: string;
  visibility?: "public" | "private";
  createdAt?: string;
  unread: number;
  members: WorkspaceMember[];
  /** Newest first. */
  attachments: { attachment: MessageAttachment; message: ChatMessage }[];
  workspaceId: string;
  statusColor: Record<WorkspaceMember["status"], string>;
  pinned: boolean;
  muted: boolean;
  marksDisabled: boolean;
  onPin: (value: boolean) => void;
  onMute: (value: boolean) => void;
  onEdit?: () => void;
  /** Absent when there is nothing to export. */
  onExport?: () => void;
  onOpenProfile: (profile: ProfilePreview) => void;
}) {
  return (
    <div className="space-y-3">
      <CollapsibleSection title="Details" bodyClassName="space-y-4 border-t border-white/10 p-3">
        <dl className="space-y-2">
          <Row label="Name">{title}</Row>
          {description && <Row label="Description">{description}</Row>}
          {visibility && <Row label="Visibility">{visibility === "private" ? "Private" : "Public"}</Row>}
          {createdAt && <Row label="Created">{formatDate(createdAt)}</Row>}
          <Row label="Unread">{unread}</Row>
        </dl>
        <Toggle label="Pin conversation" checked={pinned} disabled={marksDisabled} onChange={onPin} />
        <Toggle label="Mute notifications" checked={muted} disabled={marksDisabled} onChange={onMute} />
        <div className="flex flex-wrap gap-2">
          {onEdit && <Button size="sm" variant="secondary" onClick={onEdit}><HiOutlinePencilSquare aria-hidden="true" className="h-3.5 w-3.5" /> Edit {mode}</Button>}
          <Button size="sm" variant="secondary" disabled={!onExport} onClick={onExport}><HiOutlineArrowDownTray aria-hidden="true" className="h-3.5 w-3.5" /> Export thread</Button>
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="Participants" headerRight={<span className="pr-1 text-xs tabular-nums">{members.length}</span>} bodyClassName="border-t border-white/10 p-1.5">
        {members.map((member) => (
          <UserRow key={member.id} kind="person" name={member.name} subtitle={`@${member.username}${member.role === "You" ? " · You" : ""}`}
            onClick={() => onOpenProfile({ id: member.id, name: member.name, role: member.role, status: member.status, lastSeen: member.lastSeen })}>
            <span role="img" aria-label={member.status} title={member.status} className="mr-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: statusColor[member.status] }} />
          </UserRow>
        ))}
      </CollapsibleSection>

      <CollapsibleSection title="Attachments" headerRight={<span className="pr-1 text-xs tabular-nums">{attachments.length}</span>} bodyClassName="border-t border-white/10 p-1.5">
        {attachments.length
          ? attachments.map(({ attachment, message }) => (
            <MessageAttachmentView key={attachment.attachment_id} attachment={attachment} workspaceId={workspaceId}
              detail={`${message.author}${message.createdAt ? ` · ${formatDate(message.createdAt)}` : ""}`} />
          ))
          : <p className="p-1.5 text-xs text-gray-400">No attachment yet.</p>}
      </CollapsibleSection>
    </div>
  );
}
