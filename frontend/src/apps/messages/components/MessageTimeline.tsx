import { Fragment, type ReactNode } from "react";
import type { ChatMessage } from "../types";
import MessageBubble from "./MessageBubble";

/** Consecutive messages of one author closer than this read as one block. */
const GROUP_WINDOW_MS = 5 * 60 * 1000;

const timestampOf = (message: ChatMessage) => Date.parse(message.createdAt ?? "");
const identityOf = (message: ChatMessage) => message.authorUserId || (message.authorUsername ?? message.author).trim().toLowerCase();

function dayLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

export default function MessageTimeline({ messages, intro, workspaceId, mentionNames, reactionsByMessage, reactionPickerFor, onTogglePicker, onReact, onAuthorClick }: {
  messages: ChatMessage[];
  /** Start of the conversation, above its first message. */
  intro: ReactNode;
  workspaceId: string;
  mentionNames: Set<string>;
  reactionsByMessage: Record<string, Record<string, number>>;
  reactionPickerFor: string | null;
  onTogglePicker: (id: string) => void;
  onReact: (messageId: string, emoji: string) => void;
  onAuthorClick: (author: string, role: string) => void;
}) {
  return <>
    {intro}
    {messages.map((message, index) => {
      const previous = messages[index - 1];
      const timestamp = timestampOf(message);
      const isNewDay = !Number.isNaN(timestamp)
        && (!previous || new Date(timestampOf(previous)).toDateString() !== new Date(timestamp).toDateString());
      const isGrouped = !isNewDay && !!previous && !previous.system && !message.system
        && identityOf(previous) === identityOf(message)
        && timestamp - timestampOf(previous) < GROUP_WINDOW_MS;
      return <Fragment key={message.id}>
        {isNewDay && (
          <div role="separator" aria-label={dayLabel(timestamp)} className="mt-6 flex items-center gap-4 px-2 text-xs text-gray-400">
            <span className="h-px flex-1 bg-white/10" />{dayLabel(timestamp)}<span className="h-px flex-1 bg-white/10" />
          </div>
        )}
        <MessageBubble message={message} workspaceId={workspaceId} mentionNames={mentionNames}
          reactions={reactionsByMessage[message.id] ?? {}} isPickerOpen={reactionPickerFor === message.id}
          onTogglePicker={onTogglePicker} onReact={onReact} onAuthorClick={onAuthorClick} isGrouped={isGrouped} />
      </Fragment>;
    })}
  </>;
}
