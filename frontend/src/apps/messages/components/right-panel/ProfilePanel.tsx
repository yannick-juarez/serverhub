import { HiOutlineChatBubbleLeftRight, HiOutlineUserGroup } from "react-icons/hi2";
import Button from "../../../../ui/Button";
import { UserDetails } from "../../../../ui/Users";
import type { ProfilePreview } from "../../types";

export default function ProfilePanel({ profile, statusColor, onStartDirectMessage, onAddToGroup }: {
  profile: ProfilePreview;
  statusColor: Record<ProfilePreview["status"], string>;
  onStartDirectMessage: () => void;
  /** Absent for oneself: always a member of the groups one creates. */
  onAddToGroup?: () => void;
}) {
  return (
    <UserDetails name={profile.name} subtitle={profile.role}>
      <div className="text-xs text-gray-100">
        <p className="flex items-center gap-2">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: statusColor[profile.status] }} />
          {profile.status}
        </p>
        <p className="mt-1 text-gray-400">Last seen {profile.lastSeen}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={onStartDirectMessage}>
          <HiOutlineChatBubbleLeftRight aria-hidden="true" className="h-3.5 w-3.5" /> Direct message
        </Button>
        {onAddToGroup && <Button size="sm" variant="secondary" onClick={onAddToGroup}>
          <HiOutlineUserGroup aria-hidden="true" className="h-3.5 w-3.5" /> New group with them
        </Button>}
      </div>
    </UserDetails>
  );
}
