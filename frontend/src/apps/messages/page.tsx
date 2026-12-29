import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Cookies from "js-cookie";
import { FaUserGroup } from "react-icons/fa6";
import {
  HiOutlineArrowDown,
  HiHashtag,
  HiOutlineCheck,
  HiOutlineUser,
  HiOutlineBell,
  HiOutlineBellSlash,
  HiOutlineBookmark,
  HiOutlineBookmarkSlash,
  HiOutlineChatBubbleLeftRight,
  HiOutlineInformationCircle,
  HiOutlineLockClosed,
  HiOutlinePencilSquare,
  HiOutlinePhone,
  HiOutlinePlus,
  HiOutlineTrash,
  HiOutlineVideoCamera,
} from "react-icons/hi2";
import { LuPanelLeftClose, LuPanelLeftOpen, LuPanelRightClose, LuPanelRightOpen } from "react-icons/lu";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { useMessagesWebSocket } from "../../hooks/useMessagesWebSocket";
import { ToastContainer } from "../../components/ToastContainer";
import { useEnvironments } from "../../core/environments/context";
import { useAppHeader } from "../../components/Header/appHeader";
import { useToast } from "../../hooks/useToast";
import { getPreferences, patchPreferences } from "../../api/settings";
import Alert from "../../ui/Alert";
import AppToolbar from "../../ui/AppToolbar";
import Badge from "../../ui/Badge";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import { ContextMenuArea, ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import Modal from "../../ui/Modal";
import ScrollArea from "../../ui/ScrollArea";
import SearchBar from "../../ui/SearchBar";
import SegmentedControl from "../../ui/SegmentedControl";
import Select from "../../ui/Select";
import ShortcutKey from "../../ui/ShortcutKey";
import Skeleton from "../../ui/Skeleton";
import { UserAvatarShapeContext } from "../../ui/userAvatarContext";
import EmptyState from "../../ui/EmptyState";
import { UserAvatar, UserRow } from "../../ui/Users";
import type { FilePickerItem, FilePickerProps } from "../../ui/FilePicker";
import {
  createWorkspaceConversationMessage,
  createWorkspaceChannel,
  createWorkspaceDirectConversation,
  createWorkspaceGroupConversation,
  deleteWorkspaceChannel,
  deleteWorkspaceDirectConversation,
  deleteWorkspaceGroupConversation,
  fetchWorkspaceMessagingState,
  markWorkspaceConversationRead,
  updateWorkspaceChannel,
  updateWorkspaceGroupConversation,
  type WorkspaceApiMessage,
} from "../../api/messages";
import type { WsNewMessage } from "../../api/websocket";
import Composer from "./components/Composer";
import ConversationFields from "./components/ConversationFields";
import MessageTimeline from "./components/MessageTimeline";
import QuickAccess from "./components/QuickAccess";
import RightPanel from "./components/RightPanel";
import MemberPicker from "./components/MemberPicker";
import ConversationDetailsPanel from "./components/right-panel/ConversationDetailsPanel";
import ProfilePanel from "./components/right-panel/ProfilePanel";
import type {
  Channel,
  ChatMessage,
  ChatMode,
  ContextTarget,
  DirectMessage,
  GroupConversation,
  ProfilePreview,
  RightPanelTab,
  WorkspaceMember,
} from "./types";

const statusColor = { online: "#34d399", away: "#fbbf24", offline: "#6b7280" } as const;
const unreadMeta = (unread?: number) => unread ? `${unread} new` : undefined;

/** Display preference of this browser, shared by all environments. */
const QUICK_ACCESS_KEY = "messages_quick_access";
/** Below this width the quick access covers the conversation instead of sitting beside it. */
const isWideScreen = () => window.matchMedia("(min-width: 1024px)").matches;

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

function readAttachment(file: File): Promise<{ name: string; content_type: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error(`Unable to read ${file.name}.`));
        return;
      }
      resolve({ name: file.name, content_type: file.type || "application/octet-stream", data: reader.result.split(",")[1] });
    };
    reader.readAsDataURL(file);
  });
}

// ── Main page ──────────────────────────────────────────────────────────────────
export default function MessagesPage() {
  useDocumentTitle("MESSAGES - SERVERHUB");

  const { toasts, showToast, removeToast } = useToast();

  // Conversations belong to the active environment (rendered only once it is resolved).
  const { active: activeEnvironment } = useEnvironments();
  const selectedWorkspaceId = activeEnvironment?.id ?? "";

  const displayNamesRef = useRef<Record<string, string>>({});
  const [displayNames, setDisplayNames] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem("userDisplayNames");
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  displayNamesRef.current = displayNames;

  const resolveDisplayName = (username: string): string => {
    const trimmed = username.trim();
    return displayNamesRef.current[trimmed] || displayNamesRef.current[trimmed.toLowerCase()] || trimmed;
  };

  const workspaceScopeId = selectedWorkspaceId;

  const [channelsState, setChannelsState] = useState<Channel[]>([]);
  const [directMessagesState, setDirectMessagesState] = useState<DirectMessage[]>([]);
  const [groupsState, setGroupsState] = useState<GroupConversation[]>([]);

  const [activeMode, setActiveMode] = useState<ChatMode>("channel");
  const [activeChannelId, setActiveChannelId] = useState("");
  const [activeDirectId, setActiveDirectId] = useState("");
  const [activeGroupId, setActiveGroupId] = useState("");

  const [search, setSearch] = useState("");
  const [listFilter, setListFilter] = useState<"all" | "unread">("all");
  /** `mode:id` of the conversations pinned to the top of the list, and of those without notifications. */
  const [marks, setMarks] = useState<{ pinned: string[]; muted: string[] }>({ pinned: [], muted: [] });
  const [pendingDelete, setPendingDelete] = useState<ContextTarget | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [showNewChannelForm, setShowNewChannelForm] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelDescription, setNewChannelDescription] = useState("");
  const [newChannelVisibility, setNewChannelVisibility] = useState<"public" | "private">("public");
  const [newChannelMemberIds, setNewChannelMemberIds] = useState<string[]>([]);
  const [newChannelColor, setNewChannelColor] = useState<string | null>("#38bdf8");

  const [showNewConversationForm, setShowNewConversationForm] = useState(false);
  const [newConversationUserId, setNewConversationUserId] = useState("");
  const [newConversationQuery, setNewConversationQuery] = useState("");

  const [showNewGroupForm, setShowNewGroupForm] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupDescription, setNewGroupDescription] = useState("");
  const [newGroupColor, setNewGroupColor] = useState<string | null>("#38bdf8");
  const [selectedGroupMemberIds, setSelectedGroupMemberIds] = useState<string[]>([]);
  const [membersState, setMembersState] = useState<WorkspaceMember[]>([]);
  const [channelMessagesState, setChannelMessagesState] = useState<Record<string, ChatMessage[]>>({});
  const [directConversationMessagesState, setDirectConversationMessagesState] = useState<Record<string, ChatMessage[]>>({});
  const [groupConversationMessagesState, setGroupConversationMessagesState] = useState<Record<string, ChatMessage[]>>({});
  const [composerText, setComposerText] = useState("");
  const [composerFiles, setComposerFiles] = useState<File[]>([]);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [returnToSend, setReturnToSend] = useState(false);
  const [preferenceLoading, setPreferenceLoading] = useState(true);
  const [preferenceSaving, setPreferenceSaving] = useState(false);
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  const [preferenceAttempt, setPreferenceAttempt] = useState(0);
  const [loadingWorkspaceState, setLoadingWorkspaceState] = useState(false);
  /** Workspace whose conversations were read: before that, nothing says there is no message. */
  const [readyWorkspaceId, setReadyWorkspaceId] = useState<string | null>(null);
  const [workspaceStateError, setWorkspaceStateError] = useState<string | null>(null);
  const [showQuickAccess, setShowQuickAccess] = useState(() => isWideScreen() && localStorage.getItem(QUICK_ACCESS_KEY) !== "closed");
  const toggleQuickAccess = useCallback(() => {
    // On a small screen it is a temporary overlay: opening or closing it there is not a preference.
    if (isWideScreen()) localStorage.setItem(QUICK_ACCESS_KEY, showQuickAccess ? "closed" : "open");
    setShowQuickAccess(!showQuickAccess);
  }, [showQuickAccess]);
  const [showRightPanel, setShowRightPanel] = useState(isWideScreen);
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>("conversation");
  const [selectedProfile, setSelectedProfile] = useState<ProfilePreview | null>(null);
  const [editingConversation, setEditingConversation] = useState<{ kind: "channel" | "group"; id: string } | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editColor, setEditColor] = useState<string | null>(null);
  const [editMemberIds, setEditMemberIds] = useState<string[]>([]);
  const [formBusy, setFormBusy] = useState(false);
  const formBusyRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reactionPickerFor, setReactionPickerFor] = useState<string | null>(null);
  const [reactionsByMessage, setReactionsByMessage] = useState<Record<string, Record<string, number>>>({});
  const processedWsMessageIdsRef = useRef<Set<string>>(new Set());
  const messageScrollRef = useRef<HTMLDivElement | null>(null);
  const isMessageListAtBottomRef = useRef(true);
  const previousActiveMessagesCountRef = useRef(0);
  const [isMessageListAtBottom, setIsMessageListAtBottom] = useState(true);
  const [pendingNewMessagesCount, setPendingNewMessagesCount] = useState(0);
  const [pendingConversationJump, setPendingConversationJump] = useState<{ type: ChatMode; id: string } | null>(null);

  const appendUniqueMessageById = useCallback((messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] => {
    return messages.some((item) => item.id === incoming.id) ? messages : [...messages, incoming];
  }, []);

  const scrollMessagesToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const node = messageScrollRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior });
  }, []);

  const handleMessageListScroll = useCallback(() => {
    const node = messageScrollRef.current;
    if (!node) return;
    const nearBottom = node.scrollHeight - (node.scrollTop + node.clientHeight) <= 40;
    isMessageListAtBottomRef.current = nearBottom;
    setIsMessageListAtBottom(nearBottom);
    if (nearBottom) {
      setPendingNewMessagesCount(0);
    }
  }, []);

  useEffect(() => {
    setChannelsState([]);
    setDirectMessagesState([]);
    setGroupsState([]);
    setMembersState([]);
    setChannelMessagesState({});
    setDirectConversationMessagesState({});
    setGroupConversationMessagesState({});
    setActiveMode("channel");
    setActiveChannelId("");
    setActiveDirectId("");
    setActiveGroupId("");
    setRightPanelTab("conversation");
    setSelectedProfile(null);
    setEditingConversation(null);
    setNewConversationUserId("");
    setNewGroupDescription("");
    setSelectedGroupMemberIds([]);
  }, [workspaceScopeId]);

  const currentUsername = useMemo(() => {
    const raw = Cookies.get("user") ?? "";
    return raw.trim().toLowerCase();
  }, []);

  const currentMember = useMemo(
    () => membersState.find((member) => member.username.trim().toLowerCase() === currentUsername) ?? null,
    [membersState, currentUsername],
  );

  const preferenceScope = currentMember && workspaceScopeId
    ? `${encodeURIComponent(currentMember.id)}.${encodeURIComponent(workspaceScopeId)}`
    : null;
  const preferenceKey = preferenceScope && `messages.returnToSend.${preferenceScope}`;
  const preferenceKeyRef = useRef(preferenceKey);
  preferenceKeyRef.current = preferenceKey;

  useEffect(() => {
    let active = true;
    setReturnToSend(false);
    setMarks({ pinned: [], muted: [] });
    setPreferenceError(null);
    setPreferenceLoading(true);
    if (!preferenceKey) return () => { active = false; };
    getPreferences().then((preferences) => {
      if (!active) return;
      setReturnToSend(preferences[preferenceKey] === true);
      const readList = (kind: "pinned" | "muted") => {
        const saved: unknown = preferences[`messages.${kind}.${preferenceScope}`];
        return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
      };
      setMarks({ pinned: readList("pinned"), muted: readList("muted") });
    }).catch((error: unknown) => {
      if (active) setPreferenceError(error instanceof Error ? error.message : "Unable to load message settings.");
    }).finally(() => {
      if (active) setPreferenceLoading(false);
    });
    return () => { active = false; };
  }, [preferenceKey, preferenceScope, preferenceAttempt]);

  const saveReturnToSend = async (value: boolean) => {
    if (!preferenceKey || preferenceSaving) return;
    setPreferenceSaving(true);
    setPreferenceError(null);
    try {
      await patchPreferences({ [preferenceKey]: value });
      if (preferenceKeyRef.current === preferenceKey) setReturnToSend(value);
    } catch (error) {
      if (preferenceKeyRef.current === preferenceKey) {
        setPreferenceError(error instanceof Error ? error.message : "Unable to save message settings.");
      }
    } finally {
      setPreferenceSaving(false);
    }
  };

  const marksDisabled = !preferenceKey || preferenceLoading || preferenceSaving || !!preferenceError;
  const toggleMark = async (kind: "pinned" | "muted", conversationKey: string) => {
    if (marksDisabled) return;
    const list = marks[kind];
    const next = list.includes(conversationKey) ? list.filter((item) => item !== conversationKey) : [...list, conversationKey];
    setPreferenceSaving(true);
    try {
      await patchPreferences({ [`messages.${kind}.${preferenceScope}`]: next });
      if (preferenceKeyRef.current === preferenceKey) setMarks((prev) => ({ ...prev, [kind]: next }));
    } catch (error) {
      showToast({ title: error instanceof Error ? error.message : "Unable to save the conversation settings.", type: "error" });
    } finally {
      setPreferenceSaving(false);
    }
  };

  const selectableMembers = useMemo(
    () => membersState.filter((member) => member.username.trim().toLowerCase() !== currentUsername),
    [membersState, currentUsername],
  );

  const mapApiMessageToUi = useCallback((item: WorkspaceApiMessage): ChatMessage => {
    const ts = new Date(item.created_at);
    const author = item.author_username.trim().toLowerCase();
    return {
      id: item.message_id,
      author: resolveDisplayName(item.author_username),
      authorUsername: item.author_username,
      authorUserId: item.author_user_id,
      role: item.conversation_type === "channel" ? "Member" : item.conversation_type === "direct" ? "Direct" : "Group",
      time: Number.isNaN(ts.getTime()) ? "Now" : ts.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      createdAt: item.created_at,
      content: item.content,
      attachments: item.attachments,
      ownership: author && author === currentUsername ? "mine" : "their",
    };
  }, [currentUsername]);

  const loadWorkspaceState = useCallback(async () => {
    setLoadingWorkspaceState(true);
    setWorkspaceStateError(null);
    try {
      const data = await fetchWorkspaceMessagingState(workspaceScopeId);

      const mappedChannels: Channel[] = data.channels.map((channel) => ({
        id: channel.channel_id,
        name: channel.name,
        description: channel.description,
        color: channel.color,
        visibility: channel.visibility,
        memberIds: channel.member_user_ids,
        unread: channel.unread,
        createdAt: channel.created_at,
      }));

      const mappedDirectMessages: DirectMessage[] = data.direct_conversations.map((conversation) => {
        const otherUser = data.users.find((user) => user.user_id === conversation.other_user_id);
        return {
          id: conversation.direct_id,
          userId: conversation.other_user_id,
          username: conversation.other_username,
          name: resolveDisplayName(conversation.other_username),
          status: otherUser?.is_active ? "online" : "offline",
          unread: conversation.unread,
          createdAt: conversation.created_at,
        };
      });

      const mappedGroups: GroupConversation[] = data.group_conversations.map((conversation) => ({
        id: conversation.group_id,
        name: conversation.name,
        description: conversation.description,
        color: conversation.color,
        members: conversation.member_user_ids.length,
        memberIds: conversation.member_user_ids,
        unread: conversation.unread,
        createdAt: conversation.created_at,
      }));

      const mappedChannelMessages: Record<string, ChatMessage[]> = {};
      const mappedDirectConversationMessages: Record<string, ChatMessage[]> = {};
      const mappedGroupConversationMessages: Record<string, ChatMessage[]> = {};

      Object.entries(data.messages_by_conversation).forEach(([conversationKey, items]) => {
        const [conversationType, ...idParts] = conversationKey.split(":");
        const conversationId = idParts.join(":");
        const mappedItems = items.map(mapApiMessageToUi);

        if (conversationType === "channel") {
          mappedChannelMessages[conversationId] = mappedItems;
          return;
        }

        if (conversationType === "direct") {
          mappedDirectConversationMessages[conversationId] = mappedItems;
          return;
        }

        if (conversationType === "group") {
          mappedGroupConversationMessages[conversationId] = mappedItems;
        }
      });

      const mappedMembers: WorkspaceMember[] = data.users.map((user) => ({
        id: user.user_id,
        username: user.username,
        name: resolveDisplayName(user.username),
        role: user.username.trim().toLowerCase() === currentUsername ? "You" : "Workspace user",
        status: user.is_active ? "online" : "offline",
        lastSeen: user.is_active
          ? "active now"
          : new Date(user.updated_at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
      }));

      setChannelsState(mappedChannels);
      setDirectMessagesState(mappedDirectMessages);
      setGroupsState(mappedGroups);
      setChannelMessagesState(mappedChannelMessages);
      setDirectConversationMessagesState(mappedDirectConversationMessages);
      setGroupConversationMessagesState(mappedGroupConversationMessages);
      setMembersState(mappedMembers);
      setReadyWorkspaceId(workspaceScopeId);

      if (mappedChannels.length > 0) {
        setActiveChannelId((prev) => (mappedChannels.some((channel) => channel.id === prev) ? prev : mappedChannels[0].id));
      }

      if (mappedDirectMessages.length > 0) {
        setActiveDirectId((prev) => (mappedDirectMessages.some((item) => item.id === prev) ? prev : mappedDirectMessages[0].id));
      }

      if (mappedGroups.length > 0) {
        setActiveGroupId((prev) => (mappedGroups.some((item) => item.id === prev) ? prev : mappedGroups[0].id));
      }
    } catch (error) {
      setWorkspaceStateError(error instanceof Error ? error.message : "Unable to load workspace messages.");
    } finally {
      setLoadingWorkspaceState(false);
    }
  }, [workspaceScopeId, mapApiMessageToUi, currentUsername]);

  useEffect(() => {
    void loadWorkspaceState();
  }, [loadWorkspaceState]);

  useEffect(() => {
    const onUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<Record<string, string>>;
      setDisplayNames(customEvent.detail ?? {});
    };
    window.addEventListener("user-display-names-updated", onUpdate as EventListener);
    return () => window.removeEventListener("user-display-names-updated", onUpdate as EventListener);
  }, []);

  useEffect(() => {
    const resolveFromMap = (username: string): string => {
      const trimmed = username.trim();
      return displayNames[trimmed] || displayNames[trimmed.toLowerCase()] || trimmed;
    };

    const remapMessages = (messagesByConversation: Record<string, ChatMessage[]>) => {
      return Object.fromEntries(
        Object.entries(messagesByConversation).map(([conversationId, items]) => [
          conversationId,
          items.map((item) => ({
            ...item,
            author: item.authorUsername ? resolveFromMap(item.authorUsername) : item.author,
          })),
        ]),
      ) as Record<string, ChatMessage[]>;
    };

    setMembersState((prev) => prev.map((m) => ({ ...m, name: resolveFromMap(m.username) })));
    setDirectMessagesState((prev) =>
      prev.map((dm) => ({ ...dm, name: dm.username ? resolveFromMap(dm.username) : dm.name })),
    );
    setChannelMessagesState((prev) => remapMessages(prev));
    setDirectConversationMessagesState((prev) => remapMessages(prev));
    setGroupConversationMessagesState((prev) => remapMessages(prev));
  }, [displayNames]);

  useMessagesWebSocket(workspaceScopeId, {
    onConversationsChanged: () => { void loadWorkspaceState(); },
    getCurrentConversation: () => {
      if (activeMode === "channel") return { type: "channel", id: activeChannelId };
      if (activeMode === "direct") return { type: "direct", id: activeDirectId };
      if (activeMode === "group") return { type: "group", id: activeGroupId };
      return null;
    },
    getCurrentUsername: () => currentUsername,
    isMuted: (message) => marks.muted.includes(`${message.conversation_type}:${message.conversation_id}`),
    getDisplayName: resolveDisplayName,
    onToastClickMessage: (message) => {
      setPendingConversationJump({ type: message.conversation_type, id: message.conversation_id });
    },
    onNewMessage: (message: WsNewMessage) => {
      if (processedWsMessageIdsRef.current.has(message.message_id)) {
        return;
      }
      processedWsMessageIdsRef.current.add(message.message_id);
      if (processedWsMessageIdsRef.current.size > 2000) {
        const iterator = processedWsMessageIdsRef.current.values().next();
        if (!iterator.done) {
          processedWsMessageIdsRef.current.delete(iterator.value);
        }
      }

      const chatMessage: ChatMessage = {
        id: message.message_id,
        author: resolveDisplayName(message.author_username),
        authorUsername: message.author_username,
        authorUserId: message.author_user_id,
        content: message.content,
        attachments: message.attachments,
        time: new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        createdAt: message.created_at,
        ownership: message.author_username.trim().toLowerCase() === currentUsername ? "mine" : "their",
        role: "Workspace user",
        system: false,
      };

      // Update appropriate conversation state and unread counts
      if (message.conversation_type === "channel") {
        setChannelMessagesState((prev) => ({
          ...prev,
          [message.conversation_id]: appendUniqueMessageById(prev[message.conversation_id] ?? [], chatMessage),
        }));
        // Increment unread count if not in active conversation
        if (activeMode !== "channel" || activeChannelId !== message.conversation_id) {
          setChannelsState((prev) =>
            prev.map((ch) =>
              ch.id === message.conversation_id ? { ...ch, unread: (ch.unread ?? 0) + 1 } : ch,
            ),
          );
        }
      } else if (message.conversation_type === "direct") {
        setDirectConversationMessagesState((prev) => ({
          ...prev,
          [message.conversation_id]: appendUniqueMessageById(prev[message.conversation_id] ?? [], chatMessage),
        }));
        if (activeMode !== "direct" || activeDirectId !== message.conversation_id) {
          setDirectMessagesState((prev) =>
            prev.map((dm) =>
              dm.id === message.conversation_id ? { ...dm, unread: (dm.unread ?? 0) + 1 } : dm,
            ),
          );
        }
      } else if (message.conversation_type === "group") {
        setGroupConversationMessagesState((prev) => ({
          ...prev,
          [message.conversation_id]: appendUniqueMessageById(prev[message.conversation_id] ?? [], chatMessage),
        }));
        if (activeMode !== "group" || activeGroupId !== message.conversation_id) {
          setGroupsState((prev) =>
            prev.map((grp) =>
              grp.id === message.conversation_id ? { ...grp, unread: (grp.unread ?? 0) + 1 } : grp,
            ),
          );
        }
      }
    },
    onShowToast: showToast,
  });

  useEffect(() => {
    if (!channelsState.length) {
      setActiveChannelId("");
      return;
    }
    if (!channelsState.some((c) => c.id === activeChannelId)) {
      setActiveChannelId(channelsState[0].id);
    }
  }, [channelsState, activeChannelId]);

  useEffect(() => {
    if (!directMessagesState.length) {
      setActiveDirectId("");
      return;
    }
    if (!directMessagesState.some((conversation) => conversation.id === activeDirectId)) {
      setActiveDirectId(directMessagesState[0].id);
    }
  }, [directMessagesState, activeDirectId]);

  useEffect(() => {
    if (!groupsState.length) {
      setActiveGroupId("");
      return;
    }
    if (!groupsState.some((conversation) => conversation.id === activeGroupId)) {
      setActiveGroupId(groupsState[0].id);
    }
  }, [groupsState, activeGroupId]);

  useEffect(() => {
    const close = () => {
      setReactionPickerFor(null);
    };
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const activeChannel = useMemo(
    () => channelsState.find((c) => c.id === activeChannelId) ?? channelsState[0] ?? null,
    [channelsState, activeChannelId],
  );

  const activeDirect = useMemo(
    () => directMessagesState.find((d) => d.id === activeDirectId) ?? null,
    [directMessagesState, activeDirectId],
  );

  const activeGroup = useMemo(
    () => groupsState.find((g) => g.id === activeGroupId) ?? null,
    [groupsState, activeGroupId],
  );

  const directConversationByUserId = useMemo(() => {
    const map = new Map<string, DirectMessage>();
    directMessagesState.forEach((conversation) => {
      map.set(conversation.userId, conversation);
    });
    return map;
  }, [directMessagesState]);

  const activeMessages = useMemo(() => {
    if (activeMode === "channel") {
      return activeChannel ? (channelMessagesState[activeChannel.id] ?? []) : [];
    }
    if (activeMode === "direct") {
      return activeDirect ? (directConversationMessagesState[activeDirect.id] ?? []) : [];
    }
    return activeGroup ? (groupConversationMessagesState[activeGroup.id] ?? []) : [];
  }, [
    activeMode,
    activeChannel,
    activeDirect,
    activeGroup,
    channelMessagesState,
    directConversationMessagesState,
    groupConversationMessagesState,
  ]);

  const activeConversationKey = useMemo(() => {
    if (activeMode === "channel") {
      return `channel:${activeChannel?.id ?? ""}`;
    }
    if (activeMode === "direct") {
      return `direct:${activeDirect?.id ?? ""}`;
    }
    return `group:${activeGroup?.id ?? ""}`;
  }, [activeMode, activeChannel?.id, activeDirect?.id, activeGroup?.id]);
  const activeConversationKeyRef = useRef(activeConversationKey);
  activeConversationKeyRef.current = activeConversationKey;
  useEffect(() => {
    setComposerFiles([]);
  }, [activeConversationKey, workspaceScopeId]);

  const activeMembers = useMemo(() => {
    if (activeMode === "direct") {
      return membersState.filter((member) => activeDirect && (member.id === activeDirect.userId || member.id === currentMember?.id));
    }
    const memberIds = activeMode === "channel" ? activeChannel?.memberIds : activeGroup?.memberIds;
    return membersState.filter((member) => memberIds?.includes(member.id));
  }, [activeMode, activeChannel, activeDirect, activeGroup, membersState, currentMember]);
  const activeAttachments = useMemo(
    () => activeMessages.flatMap((message) => (message.attachments ?? []).map((attachment) => ({ attachment, message }))).reverse(),
    [activeMessages],
  );
  const mentionNames = useMemo(
    () => new Set(membersState.flatMap((member) => [member.username.trim().toLowerCase(), member.name.trim().toLowerCase()])),
    [membersState],
  );

  const workspacePending = readyWorkspaceId !== workspaceScopeId && !workspaceStateError;
  const activeTitle =
    activeMode === "channel"
      ? activeChannel?.name ?? "channel"
      : activeMode === "direct"
        ? activeDirect?.name ?? "Conversation"
        : activeGroup?.name ?? "Group";

  const activeUnread =
    activeMode === "channel"
      ? activeChannel?.unread ?? 0
      : activeMode === "direct"
        ? activeDirect?.unread ?? 0
        : activeGroup?.unread ?? 0;

  const addReaction = (messageId: string, emoji: string) => {
    const targetMessage = activeMessages.find((item) => item.id === messageId);
    if (
      targetMessage?.ownership === "mine"
      || targetMessage?.author.trim().toLowerCase() === "you"
      || targetMessage?.author.trim().toLowerCase() === currentUsername
    ) {
      return;
    }

    setReactionsByMessage((prev) => {
      const current = prev[messageId] ?? {};
      return {
        ...prev,
        [messageId]: {
          ...current,
          [emoji]: (current[emoji] ?? 0) + 1,
        },
      };
    });
    setReactionPickerFor(null);
  };

  const openProfile = (profile: ProfilePreview) => {
    setSelectedProfile(profile);
    setRightPanelTab("profile");
    setShowRightPanel(true);
  };

  const openProfileByName = (name: string, role = "Member") => {
    const normalized = name.trim().toLowerCase();
    const member = membersState.find((m) => (
      m.name.trim().toLowerCase() === normalized || m.username.trim().toLowerCase() === normalized
    ));
    if (member) {
      openProfile({
        id: member.id,
        name: member.name,
        role: member.role,
        status: member.status,
        lastSeen: member.lastSeen,
      });
      return;
    }
    openProfile({
      id: `profile-${name.toLowerCase().replace(/\s+/g, "-")}`,
      name,
      role,
      status: "offline",
      lastSeen: "recently",
    });
  };

  const openConversationEdit = useCallback((kind: "channel" | "group", id: string) => {
    if (formBusyRef.current) return;
    const conversation = kind === "channel"
      ? channelsState.find((item) => item.id === id)
      : groupsState.find((item) => item.id === id);
    if (!conversation) return;
    setEditingConversation({ kind, id });
    setEditName(conversation.name);
    setEditDescription(conversation.description ?? "");
    setEditColor(conversation.color ?? null);
    setEditMemberIds([]);
    setFormError(null);
    setActiveMode(kind);
    if (kind === "channel") setActiveChannelId(id);
    else setActiveGroupId(id);
    setRightPanelTab("edit");
    setShowRightPanel(true);
  }, [channelsState, groupsState]);

  useEffect(() => {
    const conversation = activeMode === "channel" ? activeChannel : activeMode === "group" ? activeGroup : null;
    if (editingConversation && (editingConversation.kind !== activeMode || editingConversation.id !== conversation?.id)) {
      setEditingConversation(null);
      if (rightPanelTab === "edit") setRightPanelTab("conversation");
    }
  }, [activeMode, activeChannel, activeGroup, editingConversation, rightPanelTab]);

  const markConversationRead = useCallback(async (mode: ChatMode, conversationId: string) => {
    try {
      await markWorkspaceConversationRead(workspaceScopeId, mode, conversationId);

      if (mode === "channel") {
        setChannelsState((prev) => prev.map((item) => (item.id === conversationId ? { ...item, unread: 0 } : item)));
      }

      if (mode === "direct") {
        setDirectMessagesState((prev) => prev.map((item) => (item.id === conversationId ? { ...item, unread: 0 } : item)));
      }

      if (mode === "group") {
        setGroupsState((prev) => prev.map((item) => (item.id === conversationId ? { ...item, unread: 0 } : item)));
      }
    } catch (error) {
      setWorkspaceStateError(error instanceof Error ? error.message : "Unable to mark conversation as read.");
    }
  }, [workspaceScopeId]);

  const openConversation = useCallback((mode: ChatMode, conversationId: string) => {
    setActiveMode(mode);
    if (mode === "channel") {
      setActiveChannelId(conversationId);
    }
    if (mode === "direct") {
      setActiveDirectId(conversationId);
    }
    if (mode === "group") {
      setActiveGroupId(conversationId);
    }

    void markConversationRead(mode, conversationId);
  }, [markConversationRead]);

  // The last conversation opened in a workspace is opened again when coming back to Messages.
  const lastConversationKey = `messages_last_conversation_${workspaceScopeId}`;
  const restoredConversationFor = useRef<string | null>(null);
  // Before paint: the first channel is not shown for a moment instead.
  useLayoutEffect(() => {
    if (loadingWorkspaceState || restoredConversationFor.current === lastConversationKey) return;
    if (!channelsState.length && !directMessagesState.length && !groupsState.length) return;
    restoredConversationFor.current = lastConversationKey;
    try {
      const saved = JSON.parse(localStorage.getItem(lastConversationKey) ?? "null") as { mode?: ChatMode; id?: string } | null;
      if (!saved?.mode || !saved.id) return;
      const exists = saved.mode === "channel" ? channelsState.some((item) => item.id === saved.id)
        : saved.mode === "direct" ? directMessagesState.some((item) => item.id === saved.id)
          : groupsState.some((item) => item.id === saved.id);
      if (exists) openConversation(saved.mode, saved.id);
    } catch { /* unreadable: keep the default conversation */ }
  }, [loadingWorkspaceState, lastConversationKey, channelsState, directMessagesState, groupsState, openConversation]);
  useEffect(() => {
    if (restoredConversationFor.current !== lastConversationKey) return;
    const id = activeMode === "channel" ? activeChannel?.id : activeMode === "direct" ? activeDirect?.id : activeGroup?.id;
    if (id) localStorage.setItem(lastConversationKey, JSON.stringify({ mode: activeMode, id }));
  }, [lastConversationKey, activeMode, activeChannel?.id, activeDirect?.id, activeGroup?.id]);

  useEffect(() => {
    if (!pendingConversationJump) return;
    openConversation(pendingConversationJump.type, pendingConversationJump.id);
    setPendingConversationJump(null);
  }, [pendingConversationJump, openConversation]);

  useEffect(() => {
    previousActiveMessagesCountRef.current = activeMessages.length;
    setPendingNewMessagesCount(0);
    requestAnimationFrame(() => {
      scrollMessagesToBottom("auto");
      isMessageListAtBottomRef.current = true;
      setIsMessageListAtBottom(true);
    });
  }, [activeConversationKey, scrollMessagesToBottom]);

  useEffect(() => {
    const previousCount = previousActiveMessagesCountRef.current;
    if (activeMessages.length <= previousCount) {
      previousActiveMessagesCountRef.current = activeMessages.length;
      return;
    }

    const addedCount = activeMessages.length - previousCount;
    previousActiveMessagesCountRef.current = activeMessages.length;

    if (isMessageListAtBottomRef.current) {
      // Instant: halfway through an eased scroll, the next message would find the list away from the bottom and stop following.
      requestAnimationFrame(() => {
        scrollMessagesToBottom("auto");
      });
      setPendingNewMessagesCount(0);
      return;
    }

    setPendingNewMessagesCount((prev) => prev + addedCount);
  }, [activeMessages, scrollMessagesToBottom]);

  const openOrCreateDirectConversation = useCallback(async (member: WorkspaceMember) => {
    const existing = directConversationByUserId.get(member.id);
    if (existing) {
      openConversation("direct", existing.id);
      return;
    }

    try {
      const created = await createWorkspaceDirectConversation(workspaceScopeId, {
        participant_user_id: member.id,
      });

      const directMessage: DirectMessage = {
        id: created.direct_id,
        userId: created.other_user_id,
        username: created.other_username,
        name: resolveDisplayName(created.other_username),
        status: member.status,
        unread: created.unread,
        createdAt: created.created_at,
      };

      setDirectMessagesState((prev) => [directMessage, ...prev.filter((item) => item.id !== directMessage.id)]);
      setDirectConversationMessagesState((prev) => ({
        ...prev,
        [directMessage.id]: prev[directMessage.id] ?? [],
      }));
      openConversation("direct", directMessage.id);
    } catch (error) {
      setWorkspaceStateError(error instanceof Error ? error.message : "Unable to create conversation.");
    }
  }, [directConversationByUserId, openConversation, workspaceScopeId]);

  const startDirectMessageFromProfile = useCallback(() => {
    if (!selectedProfile) {
      return;
    }

    const member = membersState.find((item) => item.id === selectedProfile.id);
    if (!member) {
      setWorkspaceStateError("This profile is not a workspace member.");
      return;
    }

    void openOrCreateDirectConversation(member);
  }, [selectedProfile, membersState, openOrCreateDirectConversation]);

  const runFormAction = async (action: () => Promise<void>, fallback: string) => {
    if (formBusyRef.current) return;
    formBusyRef.current = true;
    setFormBusy(true);
    setFormError(null);
    try {
      await action();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : fallback);
    } finally {
      formBusyRef.current = false;
      setFormBusy(false);
    }
  };

  const saveEditedConversation = async () => {
    if (!editingConversation) return;
    const { kind, id } = editingConversation;
    const name = editName.trim();
    if (!name) return;
    await runFormAction(async () => {
      if (kind === "channel") {
        const updated = await updateWorkspaceChannel(workspaceScopeId, id, {
          name, description: editDescription.trim(), color: editColor,
          ...(editMemberIds.length ? { member_user_ids: editMemberIds } : {}),
        });
        setChannelsState((prev) => prev.map((channel) => channel.id === id
          ? { ...channel, name: updated.name, description: updated.description, color: updated.color, memberIds: updated.member_user_ids }
          : channel));
      } else {
        const updated = await updateWorkspaceGroupConversation(workspaceScopeId, id, {
          name, description: editDescription.trim(), color: editColor,
          ...(editMemberIds.length ? { member_user_ids: editMemberIds } : {}),
        });
        setGroupsState((prev) => prev.map((group) => group.id === id
          ? { ...group, name: updated.name, description: updated.description, color: updated.color,
            memberIds: updated.member_user_ids, members: updated.member_user_ids.length }
          : group));
      }
      if (activeConversationKeyRef.current === `${kind}:${id}`) {
        setEditMemberIds([]);
        setEditingConversation(null);
        setRightPanelTab("conversation");
      }
      showToast({ title: "Conversation updated.", type: "success" });
    }, "Unable to update conversation.");
  };

  const closeForms = useCallback(() => {
    if (formBusyRef.current) return;
    setShowNewChannelForm(false);
    setShowNewConversationForm(false);
    setShowNewGroupForm(false);
    setFormError(null);
  }, []);

  const handleCreateFormKeyDown = (event: React.KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
      || event.nativeEvent.isComposing || event.target instanceof HTMLButtonElement) return;
    if (event.target instanceof HTMLSelectElement
      || (event.target instanceof HTMLInputElement && ["checkbox", "color"].includes(event.target.type))) return;
    if (event.target instanceof HTMLInputElement && event.target.type === "search") {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    if (!event.repeat && !formBusyRef.current) event.currentTarget.requestSubmit();
  };

  const createChannel = async () => {
    const name = newChannelName.trim();
    if (!name) return;
    await runFormAction(async () => {
      const created = await createWorkspaceChannel(workspaceScopeId, {
        name,
        description: newChannelDescription.trim() || "New channel",
        visibility: newChannelVisibility,
        member_user_ids: newChannelVisibility === "private" ? newChannelMemberIds : [],
        color: newChannelColor,
      });
      const channel: Channel = {
        id: created.channel_id,
        name: created.name,
        description: created.description,
        color: created.color,
        visibility: created.visibility,
        memberIds: created.member_user_ids,
        unread: created.unread,
        createdAt: created.created_at,
      };
      setChannelsState((prev) => [channel, ...prev.filter((item) => item.id !== channel.id)]);
      setChannelMessagesState((prev) => ({ ...prev, [channel.id]: prev[channel.id] ?? [] }));
      openConversation("channel", channel.id);
      setNewChannelName("");
      setNewChannelDescription("");
      setNewChannelVisibility("public");
      setNewChannelMemberIds([]);
      setNewChannelColor("#38bdf8");
      setShowNewChannelForm(false);
    }, "Unable to create channel.");
  };

  const sendMessage = async () => {
    const content = composerText.trim();
    if ((!content && !composerFiles.length) || sendingMessage) return;

    const targetConversationId = activeMode === "channel"
      ? activeChannel?.id
      : activeMode === "direct"
        ? activeDirect?.id
        : activeGroup?.id;

    if (!targetConversationId) {
      showToast({ title: "Select a conversation before sending.", type: "error" });
      return;
    }

    const conversationKey = activeConversationKey;
    setSendingMessage(true);
    try {
      const attachments = await Promise.all(composerFiles.map(readAttachment));
      const created = await createWorkspaceConversationMessage(workspaceScopeId, activeMode, targetConversationId, { content, attachments });
      const mineMessage: ChatMessage = {
        id: created.message_id,
        author: resolveDisplayName(created.author_username),
        authorUsername: created.author_username,
        authorUserId: created.author_user_id,
        role: activeMode === "channel" ? "Member" : activeMode === "direct" ? "Direct" : "Group",
        time: new Date(created.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        createdAt: created.created_at,
        content: created.content,
        attachments: created.attachments,
        ownership: "mine",
      };

      if (activeMode === "channel") {
        setChannelMessagesState((prev) => ({
          ...prev,
          [targetConversationId]: appendUniqueMessageById(prev[targetConversationId] ?? [], mineMessage),
        }));
      }

      if (activeMode === "direct") {
        setDirectConversationMessagesState((prev) => ({
          ...prev,
          [targetConversationId]: appendUniqueMessageById(prev[targetConversationId] ?? [], mineMessage),
        }));
      }

      if (activeMode === "group") {
        setGroupConversationMessagesState((prev) => ({
          ...prev,
          [targetConversationId]: appendUniqueMessageById(prev[targetConversationId] ?? [], mineMessage),
        }));
      }

      if (activeConversationKeyRef.current === conversationKey) {
        setComposerText("");
        setComposerFiles([]);
      }
    } catch (error) {
      setWorkspaceStateError(error instanceof Error ? error.message : "Unable to send message.");
    } finally {
      setSendingMessage(false);
    }
  };

  const createConversation = async () => {
    if (!newConversationUserId) return;

    await runFormAction(async () => {
      const created = await createWorkspaceDirectConversation(workspaceScopeId, {
        participant_user_id: newConversationUserId,
      });
      const participant = membersState.find((member) => member.id === created.other_user_id);
      const directMessage: DirectMessage = {
        id: created.direct_id,
        userId: created.other_user_id,
        username: created.other_username,
        name: resolveDisplayName(created.other_username),
        status: participant?.status ?? "offline",
        unread: created.unread,
        createdAt: created.created_at,
      };

      setDirectMessagesState((prev) => [directMessage, ...prev.filter((item) => item.id !== directMessage.id)]);
      setDirectConversationMessagesState((prev) => ({
        ...prev,
        [directMessage.id]: prev[directMessage.id] ?? [],
      }));
      openConversation("direct", directMessage.id);
      setNewConversationUserId("");
      setNewConversationQuery("");
      setShowNewConversationForm(false);
    }, "Unable to create conversation.");
  };

  const createGroup = async () => {
    const name = newGroupName.trim();
    if (!name) return;

    await runFormAction(async () => {
      const created = await createWorkspaceGroupConversation(workspaceScopeId, {
        name,
        description: newGroupDescription.trim(),
        member_user_ids: selectedGroupMemberIds,
        color: newGroupColor,
      });

      const group: GroupConversation = {
        id: created.group_id,
        name: created.name,
        description: created.description,
        color: created.color,
        members: created.member_user_ids.length,
        memberIds: created.member_user_ids,
        unread: created.unread,
        createdAt: created.created_at,
      };

      setGroupsState((prev) => [group, ...prev.filter((item) => item.id !== group.id)]);
      setGroupConversationMessagesState((prev) => ({
        ...prev,
        [group.id]: prev[group.id] ?? [],
      }));
      openConversation("group", group.id);
      setNewGroupName("");
      setNewGroupDescription("");
      setNewGroupColor("#38bdf8");
      setSelectedGroupMemberIds([]);
      setShowNewGroupForm(false);
    }, "Unable to create group.");
  };

  const handleContextAction = async (action: "markRead" | "delete", target: ContextTarget) => {
    try {
      if (target.kind === "channel") {
        if (action === "markRead") {
          await markConversationRead("channel", target.id);
        }
        if (action === "delete") {
          await deleteWorkspaceChannel(workspaceScopeId, target.id);
          setChannelsState((prev) => prev.filter((item) => item.id !== target.id));
          setChannelMessagesState((prev) => {
            const next = { ...prev };
            delete next[target.id];
            return next;
          });
          if (activeMode === "channel" && activeChannelId === target.id) {
            const nextChannel = channelsState.find((item) => item.id !== target.id);
            if (nextChannel) {
              openConversation("channel", nextChannel.id);
            } else {
              setActiveChannelId("");
            }
          }
        }
      }

      if (target.kind === "direct") {
        if (action === "markRead") {
          await markConversationRead("direct", target.id);
        }
        if (action === "delete") {
          await deleteWorkspaceDirectConversation(workspaceScopeId, target.id);
          setDirectMessagesState((prev) => prev.filter((item) => item.id !== target.id));
          setDirectConversationMessagesState((prev) => {
            const next = { ...prev };
            delete next[target.id];
            return next;
          });
          if (activeMode === "direct" && activeDirectId === target.id) {
            const nextDirect = directMessagesState.find((item) => item.id !== target.id);
            if (nextDirect) {
              openConversation("direct", nextDirect.id);
            } else {
              setActiveDirectId("");
            }
          }
        }
      }

      if (target.kind === "group") {
        if (action === "markRead") {
          await markConversationRead("group", target.id);
        }
        if (action === "delete") {
          await deleteWorkspaceGroupConversation(workspaceScopeId, target.id);
          setGroupsState((prev) => prev.filter((item) => item.id !== target.id));
          setGroupConversationMessagesState((prev) => {
            const next = { ...prev };
            delete next[target.id];
            return next;
          });
          if (activeMode === "group" && activeGroupId === target.id) {
            const nextGroup = groupsState.find((item) => item.id !== target.id);
            if (nextGroup) {
              openConversation("group", nextGroup.id);
            } else {
              setActiveGroupId("");
            }
          }
        }
      }
    } catch (error) {
      setWorkspaceStateError(error instanceof Error ? error.message : "Unable to complete conversation action.");
    }
  };

  const openCreateForm = useCallback((kind: "channel" | "conversation" | "group") => {
    if (formBusyRef.current) return;
    closeForms();
    setNewConversationQuery("");
    setNewConversationUserId("");
    if (kind === "channel") setShowNewChannelForm(true);
    if (kind === "conversation") setShowNewConversationForm(true);
    if (kind === "group") setShowNewGroupForm(true);
  }, [closeForms]);

  const editActiveConversation = useCallback(() => {
    if (activeMode === "channel" && activeChannel) openConversationEdit("channel", activeChannel.id);
    if (activeMode === "group" && activeGroup) openConversationEdit("group", activeGroup.id);
  }, [activeMode, activeChannel, activeGroup, openConversationEdit]);
  const canEditConversation = activeMode === "channel" ? !!activeChannel : activeMode === "group" && !!activeGroup;
  // Channel browser: every channel, direct chat and group, in the file picker of the top bar.
  const contextActionRef = useRef(handleContextAction);
  contextActionRef.current = handleContextAction;
  const picker = useMemo((): FilePickerProps => {
    const markRead = (target: ContextTarget, unread?: number) => ({ label: "Mark as read", icon: <HiOutlineCheck />, disabled: !unread,
      onSelect: () => { void contextActionRef.current("markRead", target); } });
    const items: FilePickerItem[] = [
      ...channelsState.map((channel): FilePickerItem => ({
        id: `channel:${channel.id}`, name: channel.name, section: "channels", color: channel.color ?? undefined,
        icon: channel.visibility === "private" ? <HiOutlineLockClosed /> : <HiHashtag />,
        detail: channel.description || (channel.visibility === "private" ? "Private channel" : "Public channel"), meta: unreadMeta(channel.unread),
        actions: [markRead({ kind: "channel", id: channel.id }, channel.unread),
          { label: "Edit channel", icon: <HiOutlinePencilSquare />, onSelect: () => openConversationEdit("channel", channel.id) }],
      })),
      ...membersState.map((member): FilePickerItem => {
        const conversation = directConversationByUserId.get(member.id);
        return {
          id: `member:${member.id}`, name: `${member.name}${member.role === "You" ? " (You)" : ""}`, section: "direct",
          icon: <HiOutlineUser />, color: statusColor[member.status], keywords: member.username,
          detail: `${member.role} · ${member.status}`, meta: unreadMeta(conversation?.unread),
          actions: [
            ...(conversation ? [markRead({ kind: "direct", id: conversation.id }, conversation.unread)] : []),
            { label: "View profile", icon: <HiOutlineUser />, onSelect: () => openProfile({ id: member.id, name: member.name, role: member.role, status: member.status, lastSeen: member.lastSeen }) },
          ],
        };
      }),
      ...groupsState.map((group): FilePickerItem => ({
        id: `group:${group.id}`, name: group.name, section: "groups", icon: <FaUserGroup />, color: group.color ?? undefined,
        detail: group.description || `${group.members} members`, meta: unreadMeta(group.unread),
        actions: [markRead({ kind: "group", id: group.id }, group.unread),
          { label: "Edit group", icon: <HiOutlinePencilSquare />, onSelect: () => openConversationEdit("group", group.id) }],
      })),
    ];
    const selected = activeMode === "channel" && activeChannel ? `channel:${activeChannel.id}`
      : activeMode === "direct" && activeDirect ? `member:${activeDirect.userId}`
        : activeMode === "group" && activeGroup ? `group:${activeGroup.id}` : null;
    return {
      label: "Conversations", items, selected: selected ? [selected] : [], recentKey: `messages_recent_${workspaceScopeId}`,
      loading: loadingWorkspaceState, error: workspaceStateError ?? undefined, emptyText: "No channel yet.",
      sections: [
        { id: "channels", label: "Channels", icon: <HiHashtag /> },
        { id: "direct", label: "Direct chats", icon: <HiOutlineUser /> },
        { id: "groups", label: "Groups", icon: <FaUserGroup /> },
      ],
      onSelect: (id) => {
        const [kind, ...rest] = id.split(":");
        const target = rest.join(":");
        if (kind === "channel") openConversation("channel", target);
        else if (kind === "group") openConversation("group", target);
        else { const member = membersState.find((item) => item.id === target); if (member) void openOrCreateDirectConversation(member); }
      },
      actions: [
        { label: "New channel", icon: <HiHashtag />, onSelect: () => openCreateForm("channel") },
        { label: "New conversation", icon: <HiOutlinePencilSquare />, onSelect: () => openCreateForm("conversation") },
        { label: "New group", icon: <FaUserGroup />, onSelect: () => openCreateForm("group") },
      ],
    };
  }, [channelsState, membersState, groupsState, directConversationByUserId, activeMode, activeChannel, activeDirect, activeGroup, workspaceScopeId,
    loadingWorkspaceState, workspaceStateError, openConversation, openConversationEdit, openOrCreateDirectConversation, openCreateForm]);
  useAppHeader(useMemo(() => ({
    picker,
    menus: [
      { label: "File", items: [
        { name: "New channel", action: () => openCreateForm("channel") },
        { name: "New conversation", action: () => openCreateForm("conversation") },
        { name: "New group", action: () => openCreateForm("group") },
      ] },
      { label: "Edit", items: [
        { name: activeMode === "group" ? "Edit group" : "Edit channel", disabled: !canEditConversation, action: editActiveConversation },
        { name: "Conversation details", action: () => { setShowRightPanel(true); setRightPanelTab("conversation"); } },
      ] },
      { label: "View", items: [
        { name: showQuickAccess ? "Hide quick access" : "Show quick access", action: toggleQuickAccess },
      ] },
    ],
  }), [picker, activeMode, canEditConversation, editActiveConversation, openCreateForm, showQuickAccess, toggleQuickAccess]));

  const activeConversation = activeMode === "channel" ? activeChannel : activeMode === "direct" ? activeDirect : activeGroup;
  const activeTarget: ContextTarget | null = activeConversation ? { kind: activeMode, id: activeConversation.id } : null;
  const activeIcon = activeMode === "channel"
    ? activeChannel?.visibility === "private"
      ? <HiOutlineLockClosed aria-label="Private channel" className="h-4 w-4 shrink-0 text-gray-400" style={{ color: activeChannel.color ?? undefined }} />
      : <HiHashtag aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400" style={{ color: activeChannel?.color ?? undefined }} />
    : activeMode === "direct"
      ? <span title={activeDirect?.status} className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: statusColor[activeDirect?.status ?? "offline"] }} />
      : <FaUserGroup aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400" style={{ color: activeGroup?.color ?? undefined }} />;
  const activeDescription = activeMode === "channel" ? activeChannel?.description
    : activeMode === "group" ? activeGroup?.description || `${activeGroup?.members ?? 0} members`
      : activeDirect?.status === "online" ? "Active now" : "Offline";
  const isPinned = marks.pinned.includes(activeConversationKey);
  const isMuted = marks.muted.includes(activeConversationKey);
  const conversationMenu: ContextMenuItems = [
    activeTarget && { label: "Conversation details", icon: <HiOutlineInformationCircle />, onSelect: () => { setShowRightPanel(true); setRightPanelTab("conversation"); } },
    activeTarget && { label: "Mark as read", icon: <HiOutlineCheck />, disabled: !activeUnread, onSelect: () => { void handleContextAction("markRead", activeTarget); } },
    canEditConversation && { label: `Edit ${activeMode}`, icon: <HiOutlinePencilSquare />, onSelect: editActiveConversation },
    activeMode === "direct" && activeDirect && { label: "View profile", icon: <HiOutlineUser />, onSelect: () => openProfileByName(activeDirect.username ?? activeDirect.name, "Direct contact") },
    activeTarget && { label: isPinned ? "Unpin" : "Pin", icon: isPinned ? <HiOutlineBookmarkSlash /> : <HiOutlineBookmark />, disabled: marksDisabled, onSelect: () => { void toggleMark("pinned", activeConversationKey); } },
    activeTarget && { label: isMuted ? "Unmute" : "Mute", icon: isMuted ? <HiOutlineBell /> : <HiOutlineBellSlash />, disabled: marksDisabled, onSelect: () => { void toggleMark("muted", activeConversationKey); } },
    { type: "separator" },
    activeTarget && { label: "Remove", icon: <HiOutlineTrash />, tone: "danger", onSelect: () => setPendingDelete(activeTarget) },
  ];
  const composerPlaceholder = activeConversation ? `Message ${activeMode === "channel" ? "#" : ""}${activeTitle}` : "Select a conversation";
  const createdAt = activeConversation?.createdAt ? new Date(activeConversation.createdAt) : null;

  const addComposerFiles = (selected: File[]) => {
    const files = [...composerFiles, ...selected];
    if (files.length > MAX_ATTACHMENTS || files.reduce((total, file) => total + file.size, 0) > MAX_ATTACHMENT_BYTES) {
      showToast({ title: "Maximum 5 attachments, 5 MiB total.", type: "error" });
      return;
    }
    setComposerFiles(files);
  };

  const needle = search.trim().toLowerCase();
  const findMessage = (mode: ChatMode, id: string) => {
    const messages = (mode === "channel" ? channelMessagesState : mode === "direct" ? directConversationMessagesState : groupConversationMessagesState)[id];
    return [...(messages ?? [])].reverse().find((message) => message.content.toLowerCase().includes(needle))?.content;
  };
  const unreadCount = [...channelsState, ...directMessagesState, ...groupsState].filter((item) => item.unread).length;

  const exportThread = () => {
    const text = activeMessages.map((message) => [
      `[${message.createdAt ? new Date(message.createdAt).toLocaleString() : message.time}] ${message.author}: ${message.content}`,
      ...(message.attachments ?? []).map((attachment) => `  (attachment: ${attachment.name})`),
    ].join("\n")).join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeTitle.replace(/[^\p{L}\p{N}._-]+/gu, "-")}.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "n" || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches("input, textarea, select"))) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      event.preventDefault();
      openCreateForm("conversation");
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [openCreateForm]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    await handleContextAction("delete", pendingDelete);
    setDeleting(false);
    setPendingDelete(null);
  };

  const memberNeedle = newConversationQuery.trim().toLowerCase();
  const matchingMembers = membersState.filter((member) => `${member.name} ${member.username}`.toLowerCase().includes(memberNeedle));

  const intro = activeConversation && (
    <div className="flex items-center gap-3 px-2">
      {activeMode === "direct" && activeDirect
        ? <UserAvatar name={activeDirect.name} />
        : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/5">{activeIcon}</span>}
      <div className="min-w-0">
        <p className="break-words text-sm text-gray-200">
          {activeMode === "direct"
            ? <>Conversation with <strong className="font-semibold text-white">{activeTitle}</strong> started</>
            : <>{activeMode === "channel" ? "Channel" : "Group"} <strong className="font-semibold text-white">{activeTitle}</strong> created</>}
        </p>
        {createdAt && !Number.isNaN(createdAt.getTime()) && (
          <p className="text-xs text-gray-500">{createdAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}</p>
        )}
      </div>
    </div>
  );

  return (
    <UserAvatarShapeContext.Provider value="round"><div className="h-full w-full overflow-hidden bg-black text-white">
      <div className="flex h-full flex-col">
        <AppToolbar title="Messages" className="pt-1.5">
          <Button variant="secondary" onClick={toggleQuickAccess} aria-pressed={showQuickAccess}
            aria-label={showQuickAccess ? "Hide quick access" : "Show quick access"} title={showQuickAccess ? "Hide quick access" : "Show quick access"}>
            {showQuickAccess ? <LuPanelLeftClose className="h-4 w-4" /> : <LuPanelLeftOpen className="h-4 w-4" />}
          </Button>
          <SearchBar label="Search conversations" className="min-w-[160px] flex-1" placeholder="Search conversations and messages..."
            value={search} onChange={(event) => { setSearch(event.target.value); if (event.target.value) setShowQuickAccess(true); }} />
          <SegmentedControl label="Filter conversations" hideLabel value={listFilter} onChange={(value) => { setListFilter(value); if (value === "unread") setShowQuickAccess(true); }}
            options={[{ value: "all", label: "All" }, { value: "unread", label: unreadCount ? `Unread · ${unreadCount}` : "Unread" }]} />
          <Button onClick={() => openCreateForm("conversation")} aria-keyshortcuts="N" title="New conversation (N)">
            <HiOutlinePlus aria-hidden="true" /> New conversation <ShortcutKey>N</ShortcutKey>
          </Button>
        </AppToolbar>

        {workspaceStateError && <div className="p-2"><Alert tone="danger" title={workspaceStateError}
          action={<Button size="sm" variant="secondary" onClick={() => { void loadWorkspaceState(); }}>Retry</Button>} /></div>}

        <div className="relative flex min-h-0 flex-1">

          {showQuickAccess && <QuickAccess
            directs={directMessagesState} channels={channelsState} groups={groupsState}
            activeKey={activeConversationKey} pinned={marks.pinned} muted={marks.muted} loading={workspacePending} statusColor={statusColor}
            query={search} unreadOnly={listFilter === "unread"} findMessage={findMessage}
            onOpen={(mode, id) => { openConversation(mode, id); if (!isWideScreen()) setShowQuickAccess(false); }}
            onMarkRead={(mode, id) => { void markConversationRead(mode, id); }}
            onEdit={openConversationEdit}
            onViewProfile={(direct) => openProfileByName(direct.username ?? direct.name, "Direct contact")}
            onPin={(key) => { void toggleMark("pinned", key); }}
            onMute={(key) => { void toggleMark("muted", key); }}
            onCreate={openCreateForm}
          />}

          {/* ── Main message panel ── */}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <ContextMenuArea items={conversationMenu} label="Conversation" className="flex h-11 shrink-0 items-center gap-2 border-b border-white/10 px-3">
              {workspacePending ? <Skeleton className="h-5 w-52" /> : activeConversation ? <>
                {activeIcon}
                <h2 className="shrink-0 max-w-[60%] truncate text-sm font-semibold" title={activeTitle}>{activeTitle}</h2>
                <p className="hidden min-w-0 truncate text-xs text-gray-400 sm:block" title={activeDescription}>{activeDescription}</p>
                {isMuted && <HiOutlineBellSlash aria-label="Muted" className="h-4 w-4 shrink-0 text-gray-500" />}
                {!!activeUnread && <Badge className="shrink-0 !py-0.5">{activeUnread} unread</Badge>}
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  <Button size="sm" variant="secondary" aria-label="Voice call" title="Voice call" onClick={() => showToast({ title: "Voice calls are coming soon.", type: "info" })}>
                    <HiOutlinePhone className="h-4 w-4" />
                  </Button>
                  <Button size="sm" variant="secondary" aria-label="Video call" title="Video call" onClick={() => showToast({ title: "Video calls are coming soon.", type: "info" })}>
                    <HiOutlineVideoCamera className="h-4 w-4" />
                  </Button>
                  <Button size="sm" variant="secondary" aria-pressed={showRightPanel} aria-label={showRightPanel ? "Hide details" : "Show details"} title={showRightPanel ? "Hide details" : "Show details"}
                    onClick={() => { setShowRightPanel(!showRightPanel); setRightPanelTab("conversation"); }}>
                    {showRightPanel ? <LuPanelRightClose className="h-4 w-4" /> : <LuPanelRightOpen className="h-4 w-4" />}
                  </Button>
                  <ContextMenuButton items={conversationMenu} label="Conversation menu" />
                </div>
              </> : <h2 className="text-sm font-semibold">No conversation</h2>}
            </ContextMenuArea>

              <div className="relative min-h-0 flex-1">
                <ScrollArea label="Messages" inertia={false} scrollRef={messageScrollRef} onScroll={handleMessageListScroll}
                  className="absolute inset-0" contentClassName="flex min-h-full w-full flex-col justify-end px-3 pb-3 pt-12">
                  {workspacePending ? (
                    <div role="status" aria-label="Loading messages" className="space-y-5 px-2">
                      {["w-1/2", "w-1/3", "w-3/5", "w-2/5"].map((width, index) => <div key={index} className="flex gap-3">
                        <Skeleton className="h-8 w-8 shrink-0" />
                        <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-3 w-28" /><Skeleton className={`h-4 ${width}`} /></div>
                      </div>)}
                    </div>
                  ) : !activeConversation ? (
                    <EmptyState icon={<HiOutlineChatBubbleLeftRight />} className="m-auto" title="No conversation yet"
                      description="Write to a member of the environment, or create a channel."
                      action={<Button onClick={() => openCreateForm("conversation")}><HiOutlinePlus aria-hidden="true" /> New conversation</Button>} />
                  ) : (
                    <MessageTimeline messages={activeMessages} intro={intro} workspaceId={workspaceScopeId} mentionNames={mentionNames}
                      reactionsByMessage={reactionsByMessage} reactionPickerFor={reactionPickerFor}
                      onTogglePicker={(id) => setReactionPickerFor((prev) => (prev === id ? null : id))}
                      onReact={addReaction} onAuthorClick={openProfileByName} />
                  )}
                </ScrollArea>

                {!isMessageListAtBottom && pendingNewMessagesCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      scrollMessagesToBottom("smooth");
                      setPendingNewMessagesCount(0);
                    }}
                    className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white shadow-lg transition hover:bg-neutral-800"
                  >
                    <HiOutlineArrowDown className="h-3.5 w-3.5" />
                    {pendingNewMessagesCount} new message{pendingNewMessagesCount > 1 ? "s" : ""}
                  </button>
                ) : null}
              </div>

              <Composer value={composerText} onChange={setComposerText} files={composerFiles} onAddFiles={addComposerFiles}
                onRemoveFile={(index) => setComposerFiles((files) => files.filter((_, fileIndex) => fileIndex !== index))}
                onSend={() => { void sendMessage(); }} sending={sendingMessage} disabled={!activeConversation} placeholder={composerPlaceholder}
                returnToSend={returnToSend} onReturnToSendChange={(value) => { void saveReturnToSend(value); }}
                returnToSendDisabled={!preferenceKey || preferenceLoading || preferenceSaving}>
                {preferenceError && <Alert tone="danger" className="mt-2" title={preferenceError}
                  action={<Button size="sm" variant="secondary" onClick={() => setPreferenceAttempt((value) => value + 1)}>Retry</Button>} />}
              </Composer>
          </main>

          {showRightPanel && (
            <RightPanel onClose={() => setShowRightPanel(false)}
              title={rightPanelTab === "profile" ? "Profile" : rightPanelTab === "edit" ? `Edit ${activeMode}` : "Conversation"}
              headerRight={rightPanelTab !== "conversation" && <Button size="sm" variant="secondary" className="mr-1"
                onClick={() => { setEditingConversation(null); setFormError(null); setRightPanelTab("conversation"); }}>Back</Button>}>
              {rightPanelTab === "conversation" && activeConversation && (
                <ConversationDetailsPanel key={activeConversationKey} mode={activeMode} title={activeTitle}
                  description={activeMode === "channel" ? activeChannel?.description : activeMode === "group" ? activeGroup?.description : undefined}
                  visibility={activeMode === "channel" ? activeChannel?.visibility : undefined}
                  createdAt={activeConversation.createdAt} unread={activeUnread}
                  members={activeMembers} attachments={activeAttachments} workspaceId={workspaceScopeId} statusColor={statusColor}
                  pinned={isPinned} muted={isMuted} marksDisabled={marksDisabled}
                  onPin={() => { void toggleMark("pinned", activeConversationKey); }} onMute={() => { void toggleMark("muted", activeConversationKey); }}
                  onEdit={canEditConversation ? editActiveConversation : undefined}
                  onExport={activeMessages.length ? exportThread : undefined} onOpenProfile={openProfile} />
              )}
              {rightPanelTab === "profile" && selectedProfile && (
                <ProfilePanel profile={selectedProfile} statusColor={statusColor} onStartDirectMessage={startDirectMessageFromProfile}
                  onAddToGroup={selectableMembers.some((member) => member.id === selectedProfile.id)
                    ? () => { openCreateForm("group"); setSelectedGroupMemberIds([selectedProfile.id]); } : undefined} />
              )}
              {rightPanelTab === "edit" && canEditConversation && editingConversation && editingConversation.kind === activeMode
              && editingConversation.id === (activeMode === "channel" ? activeChannel?.id : activeGroup?.id) && (
              <form aria-label={`Edit ${editingConversation.kind}`} onKeyDown={handleCreateFormKeyDown}
                onSubmit={(event) => { event.preventDefault(); void saveEditedConversation(); }}>
                <fieldset disabled={formBusy} className="space-y-3 disabled:opacity-60">
                  <ConversationFields noun={editingConversation.kind === "channel" ? "Channel" : "Group"} name={editName} onNameChange={setEditName}
                    description={editDescription} onDescriptionChange={setEditDescription} color={editColor} onColorChange={setEditColor}>
                    {editingConversation.kind === "channel" && activeChannel?.visibility !== "private"
                      ? <p className="text-xs text-gray-400">Public channels include everyone in the environment.</p>
                      : <MemberPicker
                          members={selectableMembers.filter((member) => !(editingConversation.kind === "channel"
                            ? activeChannel?.memberIds : activeGroup?.memberIds)?.includes(member.id))}
                          selected={editMemberIds} onChange={setEditMemberIds} />}
                  </ConversationFields>
                  {formError && <Alert tone="danger" title={formError} />}
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" onClick={editActiveConversation}>Reset</Button>
                    <Button type="submit" loading={formBusy} disabled={!editName.trim()}>Save</Button>
                  </div>
                </fieldset>
              </form>
              )}
            </RightPanel>
          )}
        </div>
      </div>

      <ConfirmDialog open={!!pendingDelete} tone="danger" title={`Remove this ${pendingDelete?.kind === "direct" ? "conversation" : pendingDelete?.kind ?? "conversation"}?`}
        description="The conversation and its messages are deleted. This cannot be undone."
        confirmLabel="Remove" loading={deleting} onConfirm={() => { void confirmDelete(); }} onCancel={() => setPendingDelete(null)} />

      {showNewChannelForm && (
        <Modal open title="New channel" size="sm" busy={formBusy} onClose={closeForms}>
          <form className="space-y-4" onKeyDown={handleCreateFormKeyDown} onSubmit={(event) => { event.preventDefault(); void createChannel(); }}>
            <ConversationFields noun="Channel" autoFocus name={newChannelName} onNameChange={setNewChannelName}
              description={newChannelDescription} onDescriptionChange={setNewChannelDescription} color={newChannelColor} onColorChange={setNewChannelColor}>
              <Select label="Visibility" showLabel className="w-full" value={newChannelVisibility} onChange={setNewChannelVisibility} options={[
                { value: "public", label: "Public", description: "All environment members", icon: <HiHashtag /> },
                { value: "private", label: "Private", description: "Selected members only", icon: <HiOutlineLockClosed /> },
              ]} />
              {newChannelVisibility === "private" && <MemberPicker label="Members" members={selectableMembers} selected={newChannelMemberIds} onChange={setNewChannelMemberIds} />}
            </ConversationFields>
            {formError && <Alert tone="danger" title={formError} />}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={formBusy} onClick={closeForms} aria-keyshortcuts="Escape">Cancel <ShortcutKey>Esc</ShortcutKey></Button>
              <Button type="submit" loading={formBusy} disabled={!newChannelName.trim()} aria-keyshortcuts="Enter">Create <ShortcutKey>↵</ShortcutKey></Button>
            </div>
          </form>
        </Modal>
      )}

      {showNewConversationForm && (
        <Modal open title="New conversation" size="sm" busy={formBusy} onClose={closeForms}>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void createConversation(); }}>
            <SearchBar label="Search workspace users" autoFocus placeholder="Search users..." value={newConversationQuery}
              onChange={(event) => setNewConversationQuery(event.target.value)} />
            <ScrollArea label="Workspace users" className="max-h-64" contentClassName="space-y-1">
              {matchingMembers.map((member) => (
                <UserRow key={member.id} kind="person" name={member.name} subtitle={`@${member.username} · ${member.role === "You" ? "You" : member.status}`}
                  selected={newConversationUserId === member.id} onClick={() => setNewConversationUserId(member.id)} />
              ))}
              {!matchingMembers.length && <p className="px-2 py-2 text-xs text-gray-400">No matching users.</p>}
            </ScrollArea>
            {formError && <Alert tone="danger" title={formError} />}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={formBusy} onClick={closeForms} aria-keyshortcuts="Escape">Cancel <ShortcutKey>Esc</ShortcutKey></Button>
              <Button type="submit" loading={formBusy} disabled={!newConversationUserId} aria-keyshortcuts="Enter">Create <ShortcutKey>↵</ShortcutKey></Button>
            </div>
          </form>
        </Modal>
      )}

      {showNewGroupForm && (
        <Modal open title="New group" size="sm" busy={formBusy} onClose={closeForms}>
          <form className="space-y-4" onKeyDown={handleCreateFormKeyDown} onSubmit={(event) => { event.preventDefault(); void createGroup(); }}>
            <ConversationFields noun="Group" autoFocus name={newGroupName} onNameChange={setNewGroupName}
              description={newGroupDescription} onDescriptionChange={setNewGroupDescription} color={newGroupColor} onColorChange={setNewGroupColor}>
              <MemberPicker label="Members, besides you" members={selectableMembers} selected={selectedGroupMemberIds} onChange={setSelectedGroupMemberIds} />
            </ConversationFields>
            {formError && <Alert tone="danger" title={formError} />}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={formBusy} onClick={closeForms} aria-keyshortcuts="Escape">Cancel <ShortcutKey>Esc</ShortcutKey></Button>
              <Button type="submit" loading={formBusy} disabled={!newGroupName.trim()} aria-keyshortcuts="Enter">Create <ShortcutKey>↵</ShortcutKey></Button>
            </div>
          </form>
        </Modal>
      )}

      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </div></UserAvatarShapeContext.Provider>
  );
}
