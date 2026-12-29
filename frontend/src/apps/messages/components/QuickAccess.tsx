import { useState, type ReactNode } from "react";
import { FaUserGroup } from "react-icons/fa6";
import { HiHashtag, HiOutlineBellSlash, HiOutlineBookmark, HiOutlineBookmarkSlash, HiOutlineBell, HiOutlineCheck, HiOutlineLockClosed, HiOutlinePencilSquare, HiOutlinePlus, HiOutlineUser } from "react-icons/hi2";
import { ContextMenuArea, type ContextMenuItems } from "../../../ui/ContextMenu";
import ScrollArea from "../../../ui/ScrollArea";
import Skeleton from "../../../ui/Skeleton";
import type { Channel, ChatMode, DirectMessage, GroupConversation } from "../types";

/** Conversations listed per section before "more": the complete list is in the picker of the top bar. */
const SHORT_LIST = 6;

type Entry = { mode: ChatMode; id: string; name: string; unread?: number; icon: ReactNode; menu: ContextMenuItems };

type QuickAccessProps = {
  directs: DirectMessage[];
  channels: Channel[];
  groups: GroupConversation[];
  /** `mode:id` of the open conversation. */
  activeKey: string;
  /** `mode:id` of the conversations pinned to the top, and of those without notifications. */
  pinned: string[];
  muted: string[];
  loading: boolean;
  query: string;
  unreadOnly: boolean;
  /** Text of the last message matching the query. */
  findMessage: (mode: ChatMode, id: string) => string | undefined;
  statusColor: Record<DirectMessage["status"], string>;
  onOpen: (mode: ChatMode, id: string) => void;
  onMarkRead: (mode: ChatMode, id: string) => void;
  onEdit: (kind: "channel" | "group", id: string) => void;
  onViewProfile: (direct: DirectMessage) => void;
  onPin: (key: string) => void;
  onMute: (key: string) => void;
  onCreate: (kind: "channel" | "conversation" | "group") => void;
};

/** Left column of Messages: pinned conversations, direct chats, channels and groups. */
export default function QuickAccess({ directs, channels, groups, activeKey, pinned, muted, loading, query, unreadOnly, findMessage, statusColor, onOpen, onMarkRead, onEdit, onViewProfile, onPin, onMute, onCreate }: QuickAccessProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const needle = query.trim().toLowerCase();
  const filtering = !!needle || unreadOnly;

  const commonMenu = (mode: ChatMode, id: string, unread?: number): ContextMenuItems => {
    const key = `${mode}:${id}`;
    return [
      { label: "Mark as read", icon: <HiOutlineCheck />, disabled: !unread, onSelect: () => onMarkRead(mode, id) },
      pinned.includes(key) ? { label: "Unpin", icon: <HiOutlineBookmarkSlash />, onSelect: () => onPin(key) } : { label: "Pin", icon: <HiOutlineBookmark />, onSelect: () => onPin(key) },
      muted.includes(key) ? { label: "Unmute", icon: <HiOutlineBell />, onSelect: () => onMute(key) } : { label: "Mute", icon: <HiOutlineBellSlash />, onSelect: () => onMute(key) },
    ];
  };

  const directEntries = directs.map((direct): Entry => ({
    mode: "direct", id: direct.id, name: direct.name, unread: direct.unread,
    icon: <span className="h-2 w-2 rounded-full" style={{ backgroundColor: statusColor[direct.status] }} />,
    menu: [...commonMenu("direct", direct.id, direct.unread), { label: "View profile", icon: <HiOutlineUser />, onSelect: () => onViewProfile(direct) }],
  }));
  const channelEntries = channels.map((channel): Entry => {
    const Icon = channel.visibility === "private" ? HiOutlineLockClosed : HiHashtag;
    return {
      mode: "channel", id: channel.id, name: channel.name, unread: channel.unread,
      icon: <Icon className="h-4 w-4" style={{ color: channel.color ?? undefined }} />,
      menu: [...commonMenu("channel", channel.id, channel.unread), { label: "Edit channel", icon: <HiOutlinePencilSquare />, onSelect: () => onEdit("channel", channel.id) }],
    };
  });
  const groupEntries = groups.map((group): Entry => ({
    mode: "group", id: group.id, name: group.name, unread: group.unread,
    icon: <FaUserGroup className="h-3.5 w-3.5" style={{ color: group.color ?? undefined }} />,
    menu: [...commonMenu("group", group.id, group.unread), { label: "Edit group", icon: <HiOutlinePencilSquare />, onSelect: () => onEdit("group", group.id) }],
  }));

  const keyOf = (entry: Entry) => `${entry.mode}:${entry.id}`;
  const isPinned = (entry: Entry) => pinned.includes(keyOf(entry));
  const matches = (entry: Entry) => (!unreadOnly || !!entry.unread || activeKey === keyOf(entry))
    && (!needle || entry.name.toLowerCase().includes(needle) || findMessage(entry.mode, entry.id) !== undefined);
  const allEntries = [...directEntries, ...channelEntries, ...groupEntries];

  const section = (title: string, all: Entry[], emptyText?: string, addLabel?: string, onAdd?: () => void) => {
    const entries = all.filter(matches);
    if (!entries.length && (filtering || !emptyText)) return null;
    // Unread and open conversations always show, even past the short list.
    const short = filtering ? entries : entries.filter((entry, index) => index < SHORT_LIST || !!entry.unread || activeKey === keyOf(entry));
    const shown = expanded[title] ? entries : short;
    return <section aria-label={title}>
      <div className="flex min-h-6 items-center justify-between px-2 pb-1">
        <h2 className="text-xs font-medium text-gray-400">{title}</h2>
        {onAdd && <button type="button" aria-label={addLabel} title={addLabel} onClick={onAdd}
          className="rounded p-0.5 text-gray-400 transition hover:bg-white/10 hover:text-white">
          <HiOutlinePlus className="h-4 w-4" />
        </button>}
      </div>
      {loading ? <div className="space-y-2 px-2 py-1"><Skeleton className="h-4 w-32" /><Skeleton className="h-4 w-24" /></div>
        : !entries.length ? <p className="px-2 py-1 text-xs text-gray-500">{emptyText}</p>
          : <div className="space-y-0.5">{shown.map((entry) => {
            const key = keyOf(entry);
            const active = activeKey === key;
            const found = needle ? findMessage(entry.mode, entry.id) : undefined;
            return <ContextMenuArea key={key} label={entry.name} items={entry.menu}>
              <button type="button" aria-current={active ? "true" : undefined} title={entry.name} onClick={() => onOpen(entry.mode, entry.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition ${active ? "bg-white/10 text-white" : entry.unread ? "font-semibold text-white hover:bg-white/5" : "text-gray-300 hover:bg-white/5 hover:text-white"}`}>
                <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center text-gray-400">{entry.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{entry.name}</span>
                  {found && <span className="block truncate text-xs font-normal text-gray-500">{found}</span>}
                </span>
                {muted.includes(key) && <HiOutlineBellSlash aria-label="Muted" className="h-3.5 w-3.5 shrink-0 text-gray-500" />}
                {!!entry.unread && <span aria-label={`${entry.unread} unread`}
                  className="shrink-0 rounded-full bg-white/90 px-1.5 text-[10px] font-semibold leading-4 tabular-nums text-black">{entry.unread > 99 ? "99+" : entry.unread}</span>}
              </button>
            </ContextMenuArea>;
          })}</div>}
      {!loading && entries.length > short.length && (
        <button type="button" aria-expanded={!!expanded[title]} onClick={() => setExpanded((prev) => ({ ...prev, [title]: !prev[title] }))}
          className="w-full rounded-lg px-2 py-1 text-left text-xs text-gray-500 transition hover:bg-white/5 hover:text-white">
          {expanded[title] ? "Show less" : `${entries.length - short.length} more…`}
        </button>
      )}
    </section>;
  };
  const unpinned = (entry: Entry) => !isPinned(entry);

  return (
    <aside aria-label="Quick access" className="absolute inset-y-0 left-0 z-30 flex w-64 flex-col border-r border-white/10 bg-black lg:static lg:shrink-0">
      <ScrollArea label="Conversations" className="flex-1" contentClassName="space-y-4 px-2 py-3">
        {filtering && !loading && !allEntries.some(matches) && <p className="px-2 text-xs text-gray-400">{needle ? "No matching conversation." : "Nothing unread."}</p>}
        {section("Pinned", allEntries.filter(isPinned))}
        {section("Direct messages", directEntries.filter(unpinned), directs.length ? undefined : "No direct chat yet.", "New conversation", () => onCreate("conversation"))}
        {section("Channels", channelEntries.filter(unpinned), channels.length ? undefined : "No channel yet.", "New channel", () => onCreate("channel"))}
        {section("Groups", groupEntries.filter(unpinned), groups.length ? undefined : "No group yet.", "New group", () => onCreate("group"))}
      </ScrollArea>
    </aside>
  );
}
