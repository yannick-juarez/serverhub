import { useEffect, useId, useState } from "react";
import { HiOutlineCheckCircle, HiOutlineClipboard, HiOutlineLink, HiOutlineXMark } from "react-icons/hi2";
import type { Environment } from "../../api/environments";
import {
  invitationUrl, listInvitationSenders, type AvailableSender, type InvitationRequest, type InvitationSender, type SentInvitation,
} from "../../api/invitations";
import Button from "../../ui/Button";
import Select from "../../ui/Select";
import { copyText } from "../../ui/clipboard";
import { useToaster } from "../../ui/toaster-context";
import AccessSelect, { grantable, type Access, type AccessGroup } from "./AccessSelect";
import { fieldClass, labelClass } from "./EnvironmentFields";
import { addEmails, MAX_INVITATIONS, parseEmails } from "./invitationEmails";

const NO_SENDER = "none";
const senderKey = (sender: InvitationSender) => `${sender.environmentId}:${sender.accountId}`;

/** What invitations leave from: the platform when it sends emails itself, else a mail account. The first one is chosen until the user picks another, or none. */
export function useInvitationSender() {
  const [senders, setSenders] = useState<AvailableSender[] | null>(null);
  const [platform, setPlatform] = useState<string | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Without the list, invitations still work: their links are shown to be passed on.
    listInvitationSenders().catch(() => ({ platform: null, accounts: [] })).then((list) => {
      if (cancelled) return;
      setPlatform(list.platform);
      setSenders(list.accounts);
    });
    return () => { cancelled = true; };
  }, []);
  const current = platform || choice === NO_SENDER ? null : senders?.find((sender) => senderKey(sender) === choice) ?? senders?.[0] ?? null;
  return {
    senders, platform, emails: Boolean(platform ?? current), setChoice, choice: current ? senderKey(current) : NO_SENDER,
    sender: current && { environmentId: current.environmentId, accountId: current.accountId },
  };
}
export type InvitationSenderState = ReturnType<typeof useInvitationSender>;

export function SenderField({ state }: { state: InvitationSenderState }) {
  if (!state.senders) return null;
  if (state.platform) return <p className="text-xs text-gray-400">Each person receives an email with their link.</p>;
  if (!state.senders.length) {
    return <p className="text-xs leading-relaxed text-gray-400">
      Nothing can be emailed yet: you get one link per person to send yourself. To email them from here, add a mail account in Sources.
    </p>;
  }
  return <Select label="Send from" showLabel className="w-full max-w-sm" value={state.choice} onChange={state.setChoice} options={[
    ...state.senders.map((sender) => ({ value: senderKey(sender), label: sender.email, description: `${sender.name} · ${sender.environmentName}` })),
    { value: NO_SENDER, label: "Do not email", description: "Get the links and send them yourself" },
  ]} />;
}

/** `draft` is what is typed but not added yet, held by the parent so that it cannot be left behind unnoticed. */
export function EmailListField({ value, onChange, groups, environment, draft, onDraftChange, autoFocus }: {
  value: InvitationRequest[]; onChange: (value: InvitationRequest[]) => void;
  groups: AccessGroup[]; environment?: Pick<Environment, "canManage" | "permissions">;
  draft: string; onDraftChange: (draft: string) => void; autoFocus?: boolean;
}) {
  const id = useId();
  const [chosen, setChosen] = useState<Access | null>(null);
  // The default group, or the first one this person may give.
  const first = groups.find((group) => group.isDefault && (!environment || grantable(environment, group))) ?? groups.find((group) => !environment || grantable(environment, group));
  const access: Access = chosen ?? { role: "member", groupId: first?.id ?? null };
  const [error, setError] = useState("");
  const full = value.length >= MAX_INVITATIONS;

  const add = (text: string, given: Access = access) => {
    const { emails, rest } = parseEmails(text);
    const next = addEmails(value, emails, given);
    if (next.length !== value.length) onChange(next);
    onDraftChange(rest.join(" "));
    setError(rest.length ? `Not a valid address: ${rest.join(", ")}` : "");
  };

  return (
    <div>
      <label htmlFor={id} className={labelClass}>Email addresses</label>
      <div className="flex flex-wrap items-start gap-2" onBlur={(event) => {
        // Leaving the row adds what was typed. Going to choose its access, in the row or its dropdown, does not leave it.
        const { currentTarget: row, relatedTarget: to } = event;
        const layer = to instanceof Element ? to.closest('[role="presentation"], [role="dialog"]') : null;
        if (row.contains(to) || (layer && !layer.contains(row))) return;
        if (draft.trim()) add(draft);
      }}>
        <input id={id} type="text" inputMode="email" autoComplete="off" spellCheck={false} autoFocus={autoFocus} value={draft} disabled={full}
          placeholder="jane@company.com, bob@company.com" aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
          className={`${fieldClass} min-w-48 flex-1`}
          onChange={(event) => { setError(""); onDraftChange(event.target.value); }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text");
            if (!/[\s,;]/.test(text.trim())) return;
            event.preventDefault();
            add(`${draft} ${text}`);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== "," && event.key !== ";") return;
            event.preventDefault();
            if (draft.trim()) add(draft);
          }} />
        <AccessSelect label="Access of the people added" value={access} groups={groups} environment={environment} className="w-40"
          onChange={(next) => { setChosen(next); if (draft.trim()) add(draft, next); }} />
        <Button variant="secondary" disabled={!draft.trim() || full} onClick={() => add(draft)}>Add</Button>
      </div>
      {error ? <p id={`${id}-error`} role="alert" className="mt-2 text-xs text-red-300">{error}</p> : null}
      {full ? <p className="mt-2 text-xs text-amber-200">{MAX_INVITATIONS} people at most at a time. You can invite others afterwards.</p> : null}
      {value.length ? (
        <ul aria-label="People to invite" className="mt-3 divide-y divide-white/5 rounded-lg border border-white/10">
          {value.map((item) => (
            <li key={item.email} className="flex items-center gap-2 py-1.5 pl-3 pr-1.5 text-xs text-gray-100">
              <span className="min-w-0 flex-1 truncate">{item.email}</span>
              <AccessSelect label={`Access of ${item.email}`} size="sm" value={item} groups={groups} environment={environment}
                onChange={(next) => onChange(value.map((other) => other.email === item.email ? { ...other, ...next } : other))} />
              <button type="button" aria-label={`Remove ${item.email}`} onClick={() => onChange(value.filter((other) => other.email !== item.email))}
                className="rounded p-1 text-gray-400 hover:bg-white/10 hover:text-white"><HiOutlineXMark className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** What happened to each invitation, with its link. The links cannot be shown again later. */
export function SentInvitationList({ invitations }: { invitations: SentInvitation[] }) {
  const toaster = useToaster();
  const copy = async (text: string, message: string) => {
    try { await copyText(text); toaster.success(message); }
    catch { toaster.error("The clipboard is not available"); }
  };
  return (
    <div>
      <ul aria-label="Invitations" className="divide-y divide-white/5 rounded-lg border border-white/10">
        {invitations.map((item) => (
          <li key={item.id} className="flex items-center gap-3 py-2 pl-3 pr-2 text-xs">
            {item.emailed
              ? <HiOutlineCheckCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-400" />
              : <HiOutlineLink aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-gray-100">{item.email}</span>
              <span className={`block ${item.emailError ? "text-amber-200" : "text-gray-400"}`}>
                {item.emailed ? "Email sent" : item.emailError ? `Not emailed: ${item.emailError}` : "Send them this link"}
              </span>
            </span>
            <Button size="sm" variant="secondary" onClick={() => void copy(invitationUrl(item.token), `Link for ${item.email} copied`)}>
              <HiOutlineClipboard className="h-3.5 w-3.5" />Copy link
            </Button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-400">Each link works once, for 7 days, and is only shown now.</p>
        {invitations.length > 1 ? <Button size="sm" variant="secondary"
          onClick={() => void copy(invitations.map((item) => `${item.email}\t${invitationUrl(item.token)}`).join("\n"), "All links copied")}>Copy all</Button> : null}
      </div>
    </div>
  );
}
