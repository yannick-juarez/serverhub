import type { Request, Response } from 'express';
import { broadcastMessage, broadcastNewMessage } from '../../middleware/websocket';
import {
  createWorkspaceChannel,
  createWorkspaceConversationMessage,
  createWorkspaceDirectConversation,
  createWorkspaceGroupConversation,
  createWorkspaceMessage,
  createWorkspaceUser,
  deleteWorkspaceChannel,
  deleteWorkspaceDirectConversation,
  deleteWorkspaceGroupConversation,
  getWorkspaceMessagingState,
  getWorkspaceAttachment,
  markWorkspaceConversationRead,
  updateWorkspaceChannel,
  updateWorkspaceGroupConversation,
  type AttachmentInput,
} from './messages.service';

export async function handleGetWorkspaceState(req: Request, res: Response): Promise<void> {
  const workspaceId = req.params.workspaceId;
  const data = await getWorkspaceMessagingState(workspaceId, req.user?.username ?? '');
  res.json({ success: true, data });
}

export async function handleCreateWorkspaceChannel(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const { name, description, visibility, color, member_user_ids } = req.body as {
      name?: string; description?: string; visibility?: 'public' | 'private'; color?: string | null; member_user_ids?: string[];
    };

    if (!name) {
      res.status(400).json({ success: false, error: 'name is required' });
      return;
    }

    if (member_user_ids !== undefined && !Array.isArray(member_user_ids)) throw new Error('invalid member list');
    const data = await createWorkspaceChannel(workspaceId, name, description ?? '', {
      visibility, color, member_user_ids, actorUsername: req.user?.username ?? '',
    });
    broadcastMessage(workspaceId, { type: 'notification', payload: { kind: 'conversations_changed' } },
      data.visibility === 'private' ? data.member_usernames : undefined);
    res.status(201).json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to create channel';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleUpdateWorkspaceChannel(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const channelId = req.params.channelId;
    const { name, description, color, member_user_ids } = req.body as {
      name?: string; description?: string; color?: string | null; member_user_ids?: string[];
    };

    if (!name) {
      res.status(400).json({ success: false, error: 'name is required' });
      return;
    }

    const data = await updateWorkspaceChannel(workspaceId, channelId, name, description ?? '', req.user?.username ?? '', { color, member_user_ids });
    broadcastMessage(workspaceId, { type: 'notification', payload: { kind: 'conversations_changed' } },
      data.visibility === 'private' ? data.member_usernames : undefined);
    res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to update channel';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleDeleteWorkspaceChannel(req: Request, res: Response): Promise<void> {
  try {
    await deleteWorkspaceChannel(req.params.workspaceId, req.params.channelId, req.user?.username ?? '');
    res.json({ success: true, data: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to delete channel';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleCreateWorkspaceMessage(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const channelId = req.params.channelId;
    const { content } = req.body as { content?: string };
    const actorUsername = req.user?.username ?? '';

    if (!content) {
      res.status(400).json({ success: false, error: 'content is required' });
      return;
    }

    const data = await createWorkspaceMessage(workspaceId, channelId, content, actorUsername);
    res.status(201).json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to create message';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleCreateWorkspaceConversationMessage(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const conversationType = req.params.conversationType as 'channel' | 'direct' | 'group';
    const conversationId = req.params.conversationId;
    const { content, attachments } = req.body as { content?: string; attachments?: AttachmentInput[] };
    const actorUsername = req.user?.username ?? '';

    if ((content !== undefined && typeof content !== 'string')
      || (attachments !== undefined && !Array.isArray(attachments))
      || (!content?.trim() && !attachments?.length)) {
      res.status(400).json({ success: false, error: 'content or attachments are required' });
      return;
    }

    if (!['channel', 'direct', 'group'].includes(conversationType)) {
      res.status(400).json({ success: false, error: 'invalid conversation type' });
      return;
    }

    const state = await getWorkspaceMessagingState(workspaceId, actorUsername);
    const channel = conversationType === 'channel' ? state.channels.find((item) => item.channel_id === conversationId) : undefined;
    const recipients = conversationType === 'direct'
      ? state.direct_conversations.find((conversation) => conversation.direct_id === conversationId)?.participant_usernames ?? []
      : conversationType === 'group'
        ? state.group_conversations.find((conversation) => conversation.group_id === conversationId)?.member_usernames ?? []
        : channel?.visibility === 'public' ? undefined : channel?.member_usernames ?? [];
    const data = await createWorkspaceConversationMessage(
      workspaceId,
      conversationType,
      conversationId,
      content ?? '',
      actorUsername,
      attachments,
    );

    // Broadcast new message to WebSocket clients
    broadcastNewMessage(workspaceId, data, recipients);

    res.status(201).json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to create message';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleGetWorkspaceAttachment(req: Request, res: Response): Promise<void> {
  const file = await getWorkspaceAttachment(req.params.workspaceId, req.params.attachmentId, req.user?.username ?? '');
  if (!file) {
    res.status(404).json({ success: false, error: 'attachment not found' });
    return;
  }
  res.attachment(file.name);
  res.type('application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(file.data);
}

export async function handleCreateWorkspaceDirectConversation(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const { participant_user_id: participantUserId } = req.body as { participant_user_id?: string };
    const actorUsername = req.user?.username ?? '';

    if (!participantUserId) {
      res.status(400).json({ success: false, error: 'participant_user_id is required' });
      return;
    }

    const data = await createWorkspaceDirectConversation(workspaceId, participantUserId, actorUsername);
    res.status(201).json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to create direct conversation';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleCreateWorkspaceGroupConversation(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const {
      name,
      description,
      member_user_ids: memberUserIds,
      color,
    } = req.body as { name?: string; description?: string; member_user_ids?: string[]; color?: string | null };
    const actorUsername = req.user?.username ?? '';

    if (!name) {
      res.status(400).json({ success: false, error: 'name is required' });
      return;
    }

    if (memberUserIds !== undefined && !Array.isArray(memberUserIds)) throw new Error('invalid member list');
    const data = await createWorkspaceGroupConversation(
      workspaceId,
      name,
      description ?? '',
      memberUserIds ?? [],
      actorUsername,
      color ?? null,
    );
    broadcastMessage(workspaceId, { type: 'notification', payload: { kind: 'conversations_changed' } }, data.member_usernames);
    res.status(201).json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to create group conversation';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleUpdateWorkspaceGroupConversation(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const groupId = req.params.groupId;
    const { name, description, color, member_user_ids } = req.body as {
      name?: string; description?: string; color?: string | null; member_user_ids?: string[];
    };
    const actorUsername = req.user?.username ?? '';

    if (!name) {
      res.status(400).json({ success: false, error: 'name is required' });
      return;
    }

    const data = await updateWorkspaceGroupConversation(workspaceId, groupId, name, description ?? '', actorUsername, { color, member_user_ids });
    broadcastMessage(workspaceId, { type: 'notification', payload: { kind: 'conversations_changed' } }, data.member_usernames);
    res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to update group conversation';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleDeleteWorkspaceGroupConversation(req: Request, res: Response): Promise<void> {
  try {
    await deleteWorkspaceGroupConversation(req.params.workspaceId, req.params.groupId, req.user?.username ?? '');
    res.json({ success: true, data: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to delete group conversation';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleDeleteWorkspaceDirectConversation(req: Request, res: Response): Promise<void> {
  try {
    await deleteWorkspaceDirectConversation(req.params.workspaceId, req.params.directId, req.user?.username ?? '');
    res.json({ success: true, data: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to delete direct conversation';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleMarkWorkspaceConversationRead(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const conversationType = req.params.conversationType as 'channel' | 'direct' | 'group';
    const conversationId = req.params.conversationId;

    if (!['channel', 'direct', 'group'].includes(conversationType)) {
      res.status(400).json({ success: false, error: 'invalid conversation type' });
      return;
    }

    await markWorkspaceConversationRead(workspaceId, conversationType, conversationId, req.user?.username ?? '');
    res.json({ success: true, data: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to mark conversation as read';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleCreateWorkspaceUser(req: Request, res: Response): Promise<void> {
  try {
    const workspaceId = req.params.workspaceId;
    const { username, password } = req.body as { username?: string; password?: string };

    // An account belongs to the platform: environment administrators invite people instead, who create their own.
    if (!req.user?.is_admin) {
      res.status(403).json({ success: false, error: 'Only platform administrators can create accounts: invite people by email instead.' });
      return;
    }

    if (!username || !password) {
      res.status(400).json({ success: false, error: 'username and password are required' });
      return;
    }

    const data = await createWorkspaceUser(workspaceId, username, password);
    res.status(201).json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to create workspace user';
    res.status(400).json({ success: false, error: message });
  }
}
