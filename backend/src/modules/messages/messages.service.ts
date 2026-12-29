import { newId } from '../storage/ids';
import {
  createUser,
  listUsers,
  type PublicUser,
} from '../users/users.service';
import {
  readStorage,
  updateStorage,
  type StoredConversationReadState,
  type StoredDirectConversation,
  type StoredGroupConversation,
  type StoredUser,
  type StoredWorkspaceChannel,
  type StoredWorkspaceMessage,
} from '../storage/storage.service';
import { ensureMembership, getMemberUserIds } from '../environments/environments.service';
import { getDb } from '../storage/db';

export type ConversationType = 'channel' | 'direct' | 'group';

export type MessageAttachment = {
  attachment_id: string;
  name: string;
  content_type: string;
  size: number;
};

export type AttachmentInput = { name: string; content_type: string; data: string };
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

export type WorkspaceChannel = {
  channel_id: string;
  workspace_id: string;
  name: string;
  description: string;
  color: string | null;
  visibility: 'public' | 'private';
  member_user_ids: string[];
  member_usernames: string[];
  unread: number;
  created_at: string;
  updated_at: string;
};

export type WorkspaceDirectConversation = {
  direct_id: string;
  workspace_id: string;
  participant_user_ids: [string, string];
  participant_usernames: [string, string];
  other_user_id: string;
  other_username: string;
  unread: number;
  created_at: string;
  updated_at: string;
};

export type WorkspaceGroupConversation = {
  group_id: string;
  workspace_id: string;
  name: string;
  description: string;
  color: string | null;
  member_user_ids: string[];
  member_usernames: string[];
  unread: number;
  created_at: string;
  updated_at: string;
};

export type WorkspaceMessage = {
  message_id: string;
  workspace_id: string;
  conversation_type: ConversationType;
  conversation_id: string;
  author_user_id: string;
  author_username: string;
  content: string;
  attachments: MessageAttachment[];
  created_at: string;
  updated_at: string;
};

export type WorkspaceMessagingState = {
  workspace_id: string;
  channels: WorkspaceChannel[];
  direct_conversations: WorkspaceDirectConversation[];
  group_conversations: WorkspaceGroupConversation[];
  messages_by_conversation: Record<string, WorkspaceMessage[]>;
  users: PublicUser[];
};

function normalizeChannelName(input: string): string {
  return input.trim().toLowerCase();
}

function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

function conversationKey(type: ConversationType, id: string): string {
  return `${type}:${id}`;
}

function sortUserIds(userIds: string[]): string[] {
  return [...new Set(userIds)].sort((left, right) => left.localeCompare(right));
}

function validateColor(color: unknown): string | null {
  if (color === null) return null;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('invalid color');
  return color.toLowerCase();
}

function assertChannelAccess(channel: StoredWorkspaceChannel, actorUserId: string): void {
  if (channel.visibility === 'private' && !channel.member_user_ids?.includes(actorUserId)) {
    throw new Error('channel not found in workspace');
  }
}

function checkedMembers(userIds: unknown, workspaceId: string): string[] {
  if (!Array.isArray(userIds) || userIds.some((id) => typeof id !== 'string')) {
    throw new Error('invalid member list');
  }
  const allowed = getMemberUserIds(workspaceId);
  if (userIds.some((id) => !allowed.has(id))) throw new Error('one or more members were not found in the workspace');
  return sortUserIds(userIds);
}

function toPublicMessage(item: StoredWorkspaceMessage, author: StoredUser | undefined): WorkspaceMessage {
  return {
    ...item,
    author_username: author?.username ?? 'unknown',
    attachments: getDb().prepare(
      'SELECT attachment_id, name, content_type, size FROM message_attachments WHERE message_id = ? ORDER BY rowid',
    ).all(item.message_id) as MessageAttachment[],
  };
}

/**
 * Users of a workspace (= environment): its members, plus the acting user when they reach it as a platform
 * administrator without being a member (access is validated by the environment middleware).
 */
function getWorkspaceUsers(users: StoredUser[], workspaceId: string, actorUsername = ''): StoredUser[] {
  const memberIds = getMemberUserIds(workspaceId);
  const normalizedActor = normalizeUsername(actorUsername);
  return users.filter((user) => memberIds.has(user.user_id)
    || (normalizedActor !== '' && normalizeUsername(user.username) === normalizedActor));
}

function resolveWorkspaceActor(workspaceUsers: StoredUser[], actorUsername: string): StoredUser | undefined {
  const normalizedActor = normalizeUsername(actorUsername);
  if (!normalizedActor) {
    return undefined;
  }

  return workspaceUsers.find((user) => normalizeUsername(user.username) === normalizedActor);
}

function ensureReadState(
  readState: StoredConversationReadState[],
  participantUserIds: string[],
): StoredConversationReadState[] {
  const stateByUser = new Map(readState.map((entry) => [entry.user_id, entry]));
  return [...new Set(participantUserIds)].map((userId) => stateByUser.get(userId) ?? { user_id: userId, last_read_at: null });
}

function setLastReadAt(
  readState: StoredConversationReadState[],
  participantUserIds: string[],
  userId: string,
  lastReadAt: string,
): StoredConversationReadState[] {
  return ensureReadState(readState, participantUserIds).map((entry) => (
    entry.user_id === userId
      ? { ...entry, last_read_at: lastReadAt }
      : entry
  ));
}

function getUnreadCount(
  messages: StoredWorkspaceMessage[],
  actorUserId: string | undefined,
  readState: StoredConversationReadState[],
): number {
  if (!actorUserId) {
    return 0;
  }

  const lastReadAt = readState.find((entry) => entry.user_id === actorUserId)?.last_read_at;
  const lastReadTime = lastReadAt ? Date.parse(lastReadAt) : Number.NEGATIVE_INFINITY;

  return messages.filter((message) => (
    message.author_user_id !== actorUserId
    && Date.parse(message.created_at) > lastReadTime
  )).length;
}

function getWorkspaceConversationMessages(
  messages: StoredWorkspaceMessage[],
  workspaceId: string,
  type: ConversationType,
  id: string,
): StoredWorkspaceMessage[] {
  return messages
    .filter((message) => (
      message.workspace_id === workspaceId
      && message.conversation_type === type
      && message.conversation_id === id
    ))
    .sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at));
}

function toPublicChannel(
  item: StoredWorkspaceChannel,
  actorUserId: string | undefined,
  conversationMessages: StoredWorkspaceMessage[],
  workspaceUsers: StoredUser[],
): WorkspaceChannel {
  const workspaceUserIds = workspaceUsers.map((user) => user.user_id);
  const memberIds = item.visibility === 'private' ? item.member_user_ids ?? [] : workspaceUserIds;
  const readState = ensureReadState(item.read_state, workspaceUserIds);
  return {
    channel_id: item.channel_id,
    workspace_id: item.workspace_id,
    name: item.name,
    description: item.description,
    color: item.color ?? null,
    visibility: item.visibility ?? 'public',
    member_user_ids: memberIds,
    member_usernames: memberIds.map((id) => workspaceUsers.find((user) => user.user_id === id)?.username ?? 'unknown'),
    unread: getUnreadCount(conversationMessages, actorUserId, readState),
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

function toPublicDirectConversation(
  item: StoredDirectConversation,
  workspaceUsers: StoredUser[],
  actor: StoredUser | undefined,
  conversationMessages: StoredWorkspaceMessage[],
): WorkspaceDirectConversation | null {
  const participants = item.participant_user_ids
    .map((userId) => workspaceUsers.find((user) => user.user_id === userId))
    .filter((user): user is StoredUser => Boolean(user));

  if (participants.length !== 2) {
    return null;
  }

  const actorUser = actor && participants.some((user) => user.user_id === actor.user_id)
    ? actor
    : participants[0];
  const otherUser = participants.find((user) => user.user_id !== actorUser.user_id) ?? participants[0];
  const readState = ensureReadState(item.read_state, item.participant_user_ids);

  return {
    direct_id: item.direct_id,
    workspace_id: item.workspace_id,
    participant_user_ids: [participants[0].user_id, participants[1].user_id],
    participant_usernames: [participants[0].username, participants[1].username],
    other_user_id: otherUser.user_id,
    other_username: otherUser.username,
    unread: getUnreadCount(conversationMessages, actorUser.user_id, readState),
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

function toPublicGroupConversation(
  item: StoredGroupConversation,
  workspaceUsers: StoredUser[],
  actorUserId: string | undefined,
  conversationMessages: StoredWorkspaceMessage[],
): WorkspaceGroupConversation {
  const memberUsernames = item.member_user_ids.map((userId) => {
    const member = workspaceUsers.find((user) => user.user_id === userId);
    return member?.username ?? 'unknown';
  });
  const readState = ensureReadState(item.read_state, item.member_user_ids);

  return {
    group_id: item.group_id,
    workspace_id: item.workspace_id,
    name: item.name,
    description: item.description,
    color: item.color ?? null,
    member_user_ids: item.member_user_ids,
    member_usernames: memberUsernames,
    unread: getUnreadCount(conversationMessages, actorUserId, readState),
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

function assertActor(actor: StoredUser | undefined): StoredUser {
  if (!actor) {
    throw new Error('actor user not found');
  }

  return actor;
}

export async function getWorkspaceMessagingState(
  workspaceId: string,
  actorUsername = '',
): Promise<WorkspaceMessagingState> {
  const storage = await readStorage();
  const workspaceUsers = getWorkspaceUsers(storage.users, workspaceId, actorUsername);
  const actor = resolveWorkspaceActor(workspaceUsers, actorUsername);
  const workspaceUserIds = workspaceUsers.map((user) => user.user_id);

  const channels = storage.messages.channels
    .filter((channel) => channel.workspace_id === workspaceId)
    .filter((channel) => channel.visibility !== 'private' || Boolean(actor && channel.member_user_ids?.includes(actor.user_id)))
    .map((channel) => toPublicChannel(
      channel,
      actor?.user_id,
      getWorkspaceConversationMessages(storage.messages.items, workspaceId, 'channel', channel.channel_id),
      workspaceUsers,
    ));

  const directs = storage.messages.directs
    .filter((direct) => direct.workspace_id === workspaceId)
    .filter((direct) => Boolean(actor) && direct.participant_user_ids.includes(actor?.user_id ?? ''))
    .map((direct) => toPublicDirectConversation(
      direct,
      workspaceUsers,
      actor,
      getWorkspaceConversationMessages(storage.messages.items, workspaceId, 'direct', direct.direct_id),
    ))
    .filter((direct): direct is WorkspaceDirectConversation => Boolean(direct));

  const groups = storage.messages.groups
    .filter((group) => group.workspace_id === workspaceId)
    .filter((group) => Boolean(actor) && group.member_user_ids.includes(actor?.user_id ?? ''))
    .map((group) => toPublicGroupConversation(
      group,
      workspaceUsers,
      actor?.user_id,
      getWorkspaceConversationMessages(storage.messages.items, workspaceId, 'group', group.group_id),
    ));

  const visibleConversationIds = new Set<string>([
    ...channels.map((channel) => conversationKey('channel', channel.channel_id)),
    ...directs.map((direct) => conversationKey('direct', direct.direct_id)),
    ...groups.map((group) => conversationKey('group', group.group_id)),
  ]);

  const messages = storage.messages.items.filter((item) => (
    item.workspace_id === workspaceId
    && visibleConversationIds.has(conversationKey(item.conversation_type, item.conversation_id))
  ));
  const messagesByConversation: Record<string, WorkspaceMessage[]> = {};

  visibleConversationIds.forEach((key) => {
    messagesByConversation[key] = [];
  });

  messages
    .sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at))
    .forEach((message) => {
      const author = workspaceUsers.find((user) => user.user_id === message.author_user_id);
      const key = conversationKey(message.conversation_type, message.conversation_id);
      if (!messagesByConversation[key]) {
        messagesByConversation[key] = [];
      }
      messagesByConversation[key].push(toPublicMessage(message, author));
    });

  return {
    workspace_id: workspaceId,
    channels,
    direct_conversations: directs,
    group_conversations: groups,
    messages_by_conversation: messagesByConversation,
    users: (await listUsers()).filter((user) => workspaceUserIds.includes(user.user_id)),
  };
}

export async function createWorkspaceChannel(
  workspaceId: string,
  name: string,
  description: string,
  options: { visibility?: 'public' | 'private'; member_user_ids?: string[]; color?: string | null; actorUsername?: string } = {},
): Promise<WorkspaceChannel> {
  const channelName = name.trim();
  if (!channelName) {
    throw new Error('channel name is required');
  }
  if (options.visibility !== undefined && options.visibility !== 'public' && options.visibility !== 'private') throw new Error('invalid visibility');
  const color = options.color === undefined ? null : validateColor(options.color);

  let created: StoredWorkspaceChannel | null = null;
  let workspaceUsers: StoredUser[] = [];

  await updateStorage((current) => {
    workspaceUsers = getWorkspaceUsers(current.users, workspaceId, options.actorUsername);
    const visibility = options.visibility ?? 'public';
    const actor = visibility === 'private' ? assertActor(resolveWorkspaceActor(workspaceUsers, options.actorUsername ?? '')) : undefined;
    const memberIds = actor
      ? checkedMembers([...checkedMembers(options.member_user_ids ?? [], workspaceId), actor.user_id], workspaceId)
      : [];
    const exists = current.messages.channels.some(
      (channel) => channel.workspace_id === workspaceId && normalizeChannelName(channel.name) === normalizeChannelName(channelName),
    );

    if (exists) {
      throw new Error('channel already exists in workspace');
    }

    const now = new Date().toISOString();
    created = {
      channel_id: newId(),
      workspace_id: workspaceId,
      name: channelName,
      description: description.trim(),
      color,
      visibility,
      member_user_ids: memberIds,
      read_state: workspaceUsers.map((user) => ({ user_id: user.user_id, last_read_at: null })),
      created_at: now,
      updated_at: now,
    };

    return {
      ...current,
      messages: {
        ...current.messages,
        channels: [created, ...current.messages.channels],
      },
    };
  });

  if (!created) {
    throw new Error('unable to create channel');
  }

  return toPublicChannel(created, undefined, [], workspaceUsers);
}

export async function updateWorkspaceChannel(
  workspaceId: string,
  channelId: string,
  name: string,
  description: string,
  actorUsername = '',
  options: { color?: string | null; member_user_ids?: string[] } = {},
): Promise<WorkspaceChannel> {
  const channelName = name.trim();
  if (!channelName) {
    throw new Error('channel name is required');
  }

  let updated: StoredWorkspaceChannel | null = null;
  let workspaceUsers: StoredUser[] = [];

  await updateStorage((current) => {
    workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    const actor = assertActor(resolveWorkspaceActor(workspaceUsers, actorUsername));
    const duplicate = current.messages.channels.some((channel) => (
      channel.workspace_id === workspaceId
      && channel.channel_id !== channelId
      && normalizeChannelName(channel.name) === normalizeChannelName(channelName)
    ));

    if (duplicate) {
      throw new Error('channel already exists in workspace');
    }

    const nextChannels = current.messages.channels.map((channel) => {
      if (channel.workspace_id !== workspaceId || channel.channel_id !== channelId) {
        return channel;
      }

      assertChannelAccess(channel, actor.user_id);
      if (options.member_user_ids !== undefined && channel.visibility !== 'private') throw new Error('public channels include all workspace members');
      const newMembers = options.member_user_ids === undefined ? [] : checkedMembers(options.member_user_ids, workspaceId);
      updated = {
        ...channel,
        name: channelName,
        description: description.trim(),
        color: options.color === undefined ? channel.color ?? null : validateColor(options.color),
        member_user_ids: sortUserIds([...(channel.member_user_ids ?? []), ...newMembers]),
        updated_at: new Date().toISOString(),
      };
      return updated;
    });

    if (!updated) {
      throw new Error('channel not found in workspace');
    }

    return {
      ...current,
      messages: {
        ...current.messages,
        channels: nextChannels,
      },
    };
  });

  if (!updated) {
    throw new Error('channel not found in workspace');
  }

  return toPublicChannel(
    updated,
    undefined,
    [],
    workspaceUsers,
  );
}

export async function deleteWorkspaceChannel(workspaceId: string, channelId: string, actorUsername: string): Promise<void> {
  await updateStorage((current) => {
    const actor = assertActor(resolveWorkspaceActor(getWorkspaceUsers(current.users, workspaceId, actorUsername), actorUsername));
    const channel = current.messages.channels.find(
      (channel) => channel.workspace_id === workspaceId && channel.channel_id === channelId,
    );

    if (!channel) {
      throw new Error('channel not found in workspace');
    }
    assertChannelAccess(channel, actor.user_id);

    return {
      ...current,
      messages: {
        ...current.messages,
        channels: current.messages.channels.filter(
          (channel) => !(channel.workspace_id === workspaceId && channel.channel_id === channelId),
        ),
        items: current.messages.items.filter(
          (message) => !(message.workspace_id === workspaceId && message.conversation_type === 'channel' && message.conversation_id === channelId),
        ),
      },
    };
  });
}

export async function createWorkspaceDirectConversation(
  workspaceId: string,
  participantUserId: string,
  actorUsername: string,
): Promise<WorkspaceDirectConversation> {
  let created: StoredDirectConversation | null = null;
  let workspaceUsers: StoredUser[] = [];
  let actor: StoredUser | undefined;

  await updateStorage((current) => {
    workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    actor = resolveWorkspaceActor(workspaceUsers, actorUsername);
    const safeActor = assertActor(actor);

    const participant = workspaceUsers.find((user) => user.user_id === participantUserId);
    if (!participant) {
      throw new Error('participant user not found');
    }

    const pair = sortUserIds([safeActor.user_id, participant.user_id]);
    const exists = current.messages.directs.find((direct) => {
      if (direct.workspace_id !== workspaceId) {
        return false;
      }

      const existingPair = sortUserIds(direct.participant_user_ids);
      return existingPair[0] === pair[0] && existingPair[1] === pair[1];
    });

    if (exists) {
      created = exists;
      return current;
    }

    const now = new Date().toISOString();
    created = {
      direct_id: newId(),
      workspace_id: workspaceId,
      participant_user_ids: [safeActor.user_id, participant.user_id],
      read_state: sortUserIds([safeActor.user_id, participant.user_id]).map((userId) => ({
        user_id: userId, last_read_at: userId === safeActor.user_id ? now : null,
      })),
      created_at: now,
      updated_at: now,
    };

    return {
      ...current,
      messages: {
        ...current.messages,
        directs: [created, ...current.messages.directs],
      },
    };
  });

  if (!created) {
    throw new Error('unable to create direct conversation');
  }

  const publicConversation = toPublicDirectConversation(created, workspaceUsers, actor, []);
  if (!publicConversation) {
    throw new Error('unable to load direct conversation');
  }

  return publicConversation;
}

export async function deleteWorkspaceDirectConversation(
  workspaceId: string,
  directId: string,
  actorUsername: string,
): Promise<void> {
  await updateStorage((current) => {
    const workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    const actor = assertActor(resolveWorkspaceActor(workspaceUsers, actorUsername));
    const direct = current.messages.directs.find(
      (item) => item.workspace_id === workspaceId && item.direct_id === directId,
    );

    if (!direct) {
      throw new Error('direct conversation not found in workspace');
    }

    if (!direct.participant_user_ids.includes(actor.user_id)) {
      throw new Error('you are not a participant in this direct conversation');
    }

    return {
      ...current,
      messages: {
        ...current.messages,
        directs: current.messages.directs.filter(
          (item) => !(item.workspace_id === workspaceId && item.direct_id === directId),
        ),
        items: current.messages.items.filter(
          (message) => !(message.workspace_id === workspaceId && message.conversation_type === 'direct' && message.conversation_id === directId),
        ),
      },
    };
  });
}

export async function createWorkspaceGroupConversation(
  workspaceId: string,
  name: string,
  description: string,
  memberUserIds: string[],
  actorUsername: string,
  color: string | null = null,
): Promise<WorkspaceGroupConversation> {
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error('group name is required');
  }
  const validColor = validateColor(color);

  let created: StoredGroupConversation | null = null;
  let workspaceUsers: StoredUser[] = [];

  await updateStorage((current) => {
    workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    const actor = assertActor(resolveWorkspaceActor(workspaceUsers, actorUsername));

    const nextMemberIds = sortUserIds([...checkedMembers(memberUserIds, workspaceId), actor.user_id]);
    const resolvedMembers = nextMemberIds.map((userId) => workspaceUsers.find((user) => user.user_id === userId));
    if (resolvedMembers.some((user) => !user)) {
      throw new Error('one or more group members were not found in the workspace');
    }

    const now = new Date().toISOString();
    created = {
      group_id: newId(),
      workspace_id: workspaceId,
      name: trimmedName,
      description: description.trim(),
      color: validColor,
      member_user_ids: nextMemberIds,
      created_by_user_id: actor.user_id,
      read_state: nextMemberIds.map((userId) => ({
        user_id: userId,
        last_read_at: userId === actor.user_id ? now : null,
      })),
      created_at: now,
      updated_at: now,
    };

    return {
      ...current,
      messages: {
        ...current.messages,
        groups: [created, ...current.messages.groups],
      },
    };
  });

  if (!created) {
    throw new Error('unable to create group conversation');
  }

  return toPublicGroupConversation(created, workspaceUsers, undefined, []);
}

export async function updateWorkspaceGroupConversation(
  workspaceId: string,
  groupId: string,
  name: string,
  description: string,
  actorUsername: string,
  options: { color?: string | null; member_user_ids?: string[] } = {},
): Promise<WorkspaceGroupConversation> {
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error('group name is required');
  }

  let updated: StoredGroupConversation | null = null;
  let workspaceUsers: StoredUser[] = [];
  let actor: StoredUser | undefined;

  await updateStorage((current) => {
    workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    const safeActor = assertActor(resolveWorkspaceActor(workspaceUsers, actorUsername));
    actor = safeActor;

    const nextGroups = current.messages.groups.map((group) => {
      if (group.workspace_id !== workspaceId || group.group_id !== groupId) {
        return group;
      }

      if (!group.member_user_ids.includes(safeActor.user_id)) {
        throw new Error('you are not a member of this group');
      }

      const newMembers = options.member_user_ids === undefined ? [] : checkedMembers(options.member_user_ids, workspaceId);
      updated = {
        ...group,
        name: trimmedName,
        description: description.trim(),
        color: options.color === undefined ? group.color ?? null : validateColor(options.color),
        member_user_ids: sortUserIds([...group.member_user_ids, ...newMembers]),
        updated_at: new Date().toISOString(),
      };
      return updated;
    });

    if (!updated) {
      throw new Error('group conversation not found in workspace');
    }

    return {
      ...current,
      messages: {
        ...current.messages,
        groups: nextGroups,
      },
    };
  });

  if (!updated) {
    throw new Error('group conversation not found in workspace');
  }

  return toPublicGroupConversation(updated, workspaceUsers, actor?.user_id, []);
}

export async function deleteWorkspaceGroupConversation(
  workspaceId: string,
  groupId: string,
  actorUsername: string,
): Promise<void> {
  await updateStorage((current) => {
    const workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    const actor = assertActor(resolveWorkspaceActor(workspaceUsers, actorUsername));
    const group = current.messages.groups.find(
      (item) => item.workspace_id === workspaceId && item.group_id === groupId,
    );

    if (!group) {
      throw new Error('group conversation not found in workspace');
    }

    if (!group.member_user_ids.includes(actor.user_id)) {
      throw new Error('you are not a member of this group');
    }

    return {
      ...current,
      messages: {
        ...current.messages,
        groups: current.messages.groups.filter(
          (item) => !(item.workspace_id === workspaceId && item.group_id === groupId),
        ),
        items: current.messages.items.filter(
          (message) => !(message.workspace_id === workspaceId && message.conversation_type === 'group' && message.conversation_id === groupId),
        ),
      },
    };
  });
}

export async function markWorkspaceConversationRead(
  workspaceId: string,
  conversationType: ConversationType,
  conversationId: string,
  actorUsername: string,
): Promise<void> {
  await updateStorage((current) => {
    const workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    const actor = assertActor(resolveWorkspaceActor(workspaceUsers, actorUsername));
    const now = new Date().toISOString();

    if (conversationType === 'channel') {
      let found = false;
      const nextChannels = current.messages.channels.map((channel) => {
        if (channel.workspace_id !== workspaceId || channel.channel_id !== conversationId) {
          return channel;
        }

        assertChannelAccess(channel, actor.user_id);
        found = true;
        return {
          ...channel,
          read_state: setLastReadAt(channel.read_state, workspaceUsers.map((user) => user.user_id), actor.user_id, now),
        };
      });

      if (!found) {
        throw new Error('channel not found in workspace');
      }

      return {
        ...current,
        messages: {
          ...current.messages,
          channels: nextChannels,
        },
      };
    }

    if (conversationType === 'direct') {
      let found = false;
      const nextDirects = current.messages.directs.map((direct) => {
        if (direct.workspace_id !== workspaceId || direct.direct_id !== conversationId) {
          return direct;
        }

        if (!direct.participant_user_ids.includes(actor.user_id)) {
          throw new Error('you are not a participant in this direct conversation');
        }

        found = true;
        return {
          ...direct,
          read_state: setLastReadAt(direct.read_state, direct.participant_user_ids, actor.user_id, now),
        };
      });

      if (!found) {
        throw new Error('direct conversation not found in workspace');
      }

      return {
        ...current,
        messages: {
          ...current.messages,
          directs: nextDirects,
        },
      };
    }

    let found = false;
    const nextGroups = current.messages.groups.map((group) => {
      if (group.workspace_id !== workspaceId || group.group_id !== conversationId) {
        return group;
      }

      if (!group.member_user_ids.includes(actor.user_id)) {
        throw new Error('you are not a member of this group');
      }

      found = true;
      return {
        ...group,
        read_state: setLastReadAt(group.read_state, group.member_user_ids, actor.user_id, now),
      };
    });

    if (!found) {
      throw new Error('group conversation not found in workspace');
    }

    return {
      ...current,
      messages: {
        ...current.messages,
        groups: nextGroups,
      },
    };
  });
}

export async function createWorkspaceConversationMessage(
  workspaceId: string,
  conversationType: ConversationType,
  conversationId: string,
  content: string,
  actorUsername: string,
  attachments: AttachmentInput[] = [],
): Promise<WorkspaceMessage> {
  const trimmed = content.trim();
  if (!trimmed && attachments.length === 0) {
    throw new Error('message content is required');
  }
  if (attachments.length > MAX_ATTACHMENTS) throw new Error('at most 5 attachments are allowed');
  let totalSize = 0;
  const files = attachments.map((attachment) => {
    if (!attachment || typeof attachment.name !== 'string' || typeof attachment.content_type !== 'string'
      || typeof attachment.data !== 'string' || !attachment.name.trim() || attachment.name.length > 255
      || attachment.content_type.length > 255 || !/^[A-Za-z0-9+/]*={0,2}$/.test(attachment.data)
      || attachment.data.length % 4 !== 0) {
      throw new Error('invalid attachment');
    }
    const data = Buffer.from(attachment.data, 'base64');
    if (data.toString('base64') !== attachment.data) throw new Error('invalid attachment data');
    totalSize += data.length;
    if (totalSize > MAX_ATTACHMENT_BYTES) throw new Error('attachments exceed the 5 MB limit');
    return {
      attachment_id: newId(),
      name: attachment.name.trim(),
      content_type: attachment.content_type || 'application/octet-stream',
      size: data.length,
      data,
    };
  });

  let created: StoredWorkspaceMessage | null = null;
  let author: StoredUser | undefined;

  await updateStorage((current) => {
    const workspaceUsers = getWorkspaceUsers(current.users, workspaceId, actorUsername);
    const safeAuthor = assertActor(resolveWorkspaceActor(workspaceUsers, actorUsername));
    author = safeAuthor;
    const now = new Date().toISOString();

    const nextMessages = [...current.messages.items];
    created = {
      message_id: newId(),
      workspace_id: workspaceId,
      conversation_type: conversationType,
      conversation_id: conversationId,
      author_user_id: safeAuthor.user_id,
      content: trimmed,
      created_at: now,
      updated_at: now,
    };
    nextMessages.push(created);

    if (conversationType === 'channel') {
      let found = false;
      const nextChannels = current.messages.channels.map((channel) => {
        if (channel.workspace_id !== workspaceId || channel.channel_id !== conversationId) {
          return channel;
        }

        assertChannelAccess(channel, safeAuthor.user_id);
        found = true;
        return {
          ...channel,
          updated_at: now,
          read_state: setLastReadAt(channel.read_state, workspaceUsers.map((user) => user.user_id), safeAuthor.user_id, now),
        };
      });

      if (!found) {
        throw new Error('channel not found in workspace');
      }

      return {
        ...current,
        messages: {
          ...current.messages,
          channels: nextChannels,
          items: nextMessages,
        },
      };
    }

    if (conversationType === 'direct') {
      let found = false;
      const nextDirects = current.messages.directs.map((direct) => {
        if (direct.workspace_id !== workspaceId || direct.direct_id !== conversationId) {
          return direct;
        }

        if (!direct.participant_user_ids.includes(safeAuthor.user_id)) {
          throw new Error('you are not a participant in this direct conversation');
        }

        found = true;
        return {
          ...direct,
          updated_at: now,
          read_state: setLastReadAt(direct.read_state, direct.participant_user_ids, safeAuthor.user_id, now),
        };
      });

      if (!found) {
        throw new Error('direct conversation not found in workspace');
      }

      return {
        ...current,
        messages: {
          ...current.messages,
          directs: nextDirects,
          items: nextMessages,
        },
      };
    }

    let found = false;
    const nextGroups = current.messages.groups.map((group) => {
      if (group.workspace_id !== workspaceId || group.group_id !== conversationId) {
        return group;
      }

      if (!group.member_user_ids.includes(safeAuthor.user_id)) {
        throw new Error('you are not a member of this group');
      }

      found = true;
      return {
        ...group,
        updated_at: now,
        read_state: setLastReadAt(group.read_state, group.member_user_ids, safeAuthor.user_id, now),
      };
    });

    if (!found) {
      throw new Error('group conversation not found in workspace');
    }

    return {
      ...current,
      messages: {
        ...current.messages,
        groups: nextGroups,
        items: nextMessages,
      },
    };
  }, (db) => {
    if (!created) throw new Error('unable to create message');
    const insert = db.prepare(`INSERT INTO message_attachments
      (attachment_id, message_id, name, content_type, size, data)
      VALUES (@attachment_id, @message_id, @name, @content_type, @size, @data)`);
    for (const file of files) insert.run({ ...file, message_id: created.message_id });
  });

  if (!created) {
    throw new Error('unable to create message');
  }

  return toPublicMessage(created, author);
}

export async function getWorkspaceAttachment(
  workspaceId: string,
  attachmentId: string,
  actorUsername: string,
): Promise<{ name: string; data: Buffer; content_type: string } | null> {
  const state = await getWorkspaceMessagingState(workspaceId, actorUsername);
  const visible = Object.values(state.messages_by_conversation).some((messages) =>
    messages.some((message) => message.attachments.some((attachment) => attachment.attachment_id === attachmentId)),
  );
  if (!visible) return null;
  return (getDb().prepare('SELECT name, content_type, data FROM message_attachments WHERE attachment_id = ?')
    .get(attachmentId) as { name: string; data: Buffer; content_type: string } | undefined) ?? null;
}

export async function createWorkspaceMessage(
  workspaceId: string,
  channelId: string,
  content: string,
  actorUsername: string,
): Promise<WorkspaceMessage> {
  return createWorkspaceConversationMessage(workspaceId, 'channel', channelId, content, actorUsername);
}

export async function createWorkspaceUser(
  workspaceId: string,
  username: string,
  password: string,
): Promise<PublicUser> {
  const created = await createUser(username, password, workspaceId);
  ensureMembership(workspaceId, created.user_id);
  return created;
}
