import type { MessageAttachment } from "../../api/messages";

export interface Channel {
  id: string;
  name: string;
  description: string;
  color?: string | null;
  visibility?: "public" | "private";
  memberIds?: string[];
  unread?: number;
  createdAt?: string;
}

export interface Proposal {
  title: string;
  items: string[];
  state?: "incoming" | "waiting";
  waitingFor?: string;
}

export interface ChatMessage {
  id: string;
  author: string;
  authorUsername?: string;
  authorUserId?: string;
  role: string;
  time: string;
  /** ISO date; `time` is its short form. */
  createdAt?: string;
  content: string;
  attachments?: MessageAttachment[];
  ownership: "mine" | "their";
  system?: boolean;
  proposal?: Proposal;
}

export interface DirectMessage {
  id: string;
  name: string;
  username?: string;
  userId: string;
  status: "online" | "away" | "offline";
  unread?: number;
  createdAt?: string;
}

export interface GroupConversation {
  id: string;
  name: string;
  description?: string;
  color?: string | null;
  members: number;
  memberIds: string[];
  unread?: number;
  createdAt?: string;
}

export interface WorkspaceMember {
  id: string;
  username: string;
  name: string;
  role: string;
  status: "online" | "away" | "offline";
  lastSeen: string;
}

export interface WorkspaceSample {
  id: string;
  name: string;
  description?: string;
  channels: Channel[];
  directMessages: DirectMessage[];
  channelMessages: Record<string, ChatMessage[] | undefined>;
}

export type ChatMode = "channel" | "direct" | "group";

export type ContextTarget =
  | { kind: "channel"; id: string }
  | { kind: "direct"; id: string }
  | { kind: "group"; id: string };

export type RightPanelTab = "conversation" | "edit" | "profile";

export type ProfilePreview = {
  id: string;
  name: string;
  role: string;
  status: "online" | "away" | "offline";
  lastSeen: string;
};
