import type { ReactNode } from "react";
import { HiOutlineFaceSmile } from "react-icons/hi2";
import { REACTION_OPTIONS } from "../constants";
import { UserAvatar } from "../../../ui/Users";
import type { ChatMessage, Proposal } from "../types";
import MessageAttachmentView from "./MessageAttachment";

const MessageProposal = ({ proposal }: { proposal: Proposal }) => (
  <div className="mt-2 w-fit max-w-full rounded-xl border border-white/10 p-3">
    <p className="text-sm font-semibold text-white">{proposal.title}</p>
    <ul className="mt-2 space-y-2 text-xs text-gray-200">
      {proposal.items.map((item) => (
        <li key={item} className="flex items-start gap-2">
          <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-white/50" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
    {proposal.state === "incoming" ? (
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="rounded-full bg-emerald-200/20 px-3 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-200/30">
          Accept
        </button>
        <button className="rounded-full bg-rose-200/15 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-200/25">
          Decline
        </button>
        <button className="rounded-full bg-sky-200/15 px-3 py-1 text-xs font-semibold text-sky-100 hover:bg-sky-200/25">
          Ask
        </button>
      </div>
    ) : (
      <div className="mt-3 inline-flex rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300">
        Waiting for approval
      </div>
    )}
  </div>
);

/** Highlights "@name" when it is a member; an e-mail address or an unknown name stays plain text. */
function withMentions(content: string, mentionNames: Set<string>): ReactNode[] {
  return content.split(/((?<![\p{L}\p{N}_.-])@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)/u).map((part, index) =>
    index % 2 === 1 && mentionNames.has(part.slice(1).toLowerCase())
      ? <span key={index} className="rounded bg-emerald-400/10 px-1 py-0.5 text-emerald-300">{part}</span>
      : part);
}

export default function MessageBubble({
  message,
  workspaceId,
  mentionNames,
  reactions,
  isPickerOpen,
  onTogglePicker,
  onReact,
  onAuthorClick,
  isGrouped = false,
}: {
  message: ChatMessage;
  workspaceId: string;
  /** Lower-case usernames and display names of the members. */
  mentionNames: Set<string>;
  reactions: Record<string, number>;
  isPickerOpen: boolean;
  onTogglePicker: (id: string) => void;
  onReact: (messageId: string, emoji: string) => void;
  onAuthorClick: (author: string, role: string) => void;
  /** Follows a message of the same author: no avatar nor name. */
  isGrouped?: boolean;
}) {
  const reactionItems = Object.entries(reactions);

  return (
    <article aria-label={`${message.author}, ${message.time}`}
      className={`group relative flex gap-3 rounded-lg px-2 transition-colors hover:bg-white/[0.03] ${isGrouped ? "py-0.5" : "mt-4 py-1"}`}>
      <div className="w-8 shrink-0">
        {isGrouped
          ? <time className="block whitespace-nowrap text-center text-[10px] leading-6 tabular-nums text-gray-500 opacity-0 transition-opacity group-hover:opacity-100">{message.time}</time>
          : <button type="button" onClick={() => onAuthorClick(message.author, message.role)} title={`View ${message.author}`} aria-label={`View ${message.author}`}
              className="rounded-full transition hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50">
              <UserAvatar name={message.author} />
            </button>}
      </div>

      <div className="min-w-0 flex-1">
        {!isGrouped && (
          <div className="flex items-baseline gap-2">
            <span className="truncate text-sm font-semibold text-white">{message.author}</span>
            <time className="shrink-0 text-xs tabular-nums text-gray-500">{message.time}</time>
          </div>
        )}
        {message.content && (
          <p className={`whitespace-pre-wrap break-words text-sm leading-6 ${message.system ? "italic text-amber-200/80" : "text-gray-100"}`}>
            {withMentions(message.content, mentionNames)}
          </p>
        )}
        {message.attachments?.map((attachment) => <MessageAttachmentView key={attachment.attachment_id} attachment={attachment} workspaceId={workspaceId} />)}
        {message.proposal ? <MessageProposal proposal={message.proposal} /> : null}
        {reactionItems.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {reactionItems.map(([emoji, count]) => (
              <span key={emoji} className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px]">
                {emoji} <span className="tabular-nums text-gray-300">{count}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {message.ownership === "their" && (
        <div className={`absolute -top-3 right-2 z-10 transition-opacity ${isPickerOpen ? "" : "opacity-0 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"}`}>
          <button type="button" aria-label="Add a reaction" title="Add a reaction" aria-expanded={isPickerOpen}
            onClick={(event) => { event.stopPropagation(); onTogglePicker(message.id); }}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-neutral-900 text-gray-400 transition hover:text-white">
            <HiOutlineFaceSmile className="h-4 w-4" />
          </button>
          {isPickerOpen && (
            <div className="absolute bottom-full right-0 mb-1 grid w-max grid-cols-5 gap-0.5 rounded-xl border border-white/10 bg-neutral-900 p-1 shadow-xl">
              {REACTION_OPTIONS.map((emoji) => (
                <button key={emoji} type="button" title={`Add ${emoji}`}
                  onClick={(event) => { event.stopPropagation(); onReact(message.id, emoji); }}
                  className="rounded-lg px-1.5 py-1 text-base transition hover:bg-white/10">
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
