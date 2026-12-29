import { useCallback, useEffect, useState } from "react";
import {
  listInvitations, renewInvitation, revokeInvitation, sendInvitations, type Invitation, type InvitationRequest, type SentInvitation,
} from "../../api/invitations";
import type { Environment } from "../../api/environments";
import Button from "../../ui/Button";
import { useToaster } from "../../ui/toaster-context";
import type { AccessGroup } from "./AccessSelect";
import { EmailListField, SenderField, SentInvitationList, useInvitationSender } from "./InvitePeople";

const reason = (cause: unknown) => ({ description: cause instanceof Error ? cause.message : undefined });

/** Invitations by email of an existing environment, for whoever manages its people (Settings → Users). */
export default function EnvironmentInvitations({ environment, groups }: { environment: Environment; groups: AccessGroup[] }) {
  const environmentId = environment.id;
  const toaster = useToaster();
  const senderState = useInvitationSender();
  const [people, setPeople] = useState<InvitationRequest[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Invitation[]>([]);
  const [sent, setSent] = useState<SentInvitation[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setPending(await listInvitations(environmentId)); }
    catch (cause) { toaster.error("Unable to load the invitations", reason(cause)); }
  }, [environmentId, toaster]);
  useEffect(() => { void load(); }, [load]);

  const run = async (failure: string, action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); await load(); }
    catch (cause) { toaster.error(failure, reason(cause)); }
    finally { setBusy(false); }
  };

  const listed = new Set(sent.map((item) => item.id));
  const waiting = pending.filter((item) => !listed.has(item.id));

  return (
    <section aria-label="Invitations by email" className="space-y-3 rounded-xl border border-white/10 bg-black/30 p-3">
      <EmailListField groups={groups} environment={environment} value={people} onChange={setPeople} draft={draft} onDraftChange={setDraft} />
      {people.length ? <>
        <SenderField state={senderState} />
        <Button loading={busy} disabled={Boolean(draft.trim())} onClick={() => void run("Unable to send the invitations", async () => {
          setSent(await sendInvitations(environmentId, people, senderState.sender));
          setPeople([]);
        })}>{senderState.emails ? "Send" : "Create"} {people.length === 1 ? "invitation" : `${people.length} invitations`}</Button>
      </> : null}
      {sent.length ? <SentInvitationList invitations={sent} /> : null}
      {waiting.length ? (
        <div>
          <h4 className="mb-2 text-xs font-medium text-gray-200">Waiting for an answer</h4>
          <ul className="divide-y divide-white/5 rounded-lg border border-white/10">
            {waiting.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-gray-100">{item.email}</span>
                  <span className={item.expired ? "text-amber-200" : "text-gray-400"}>
                    {item.role === "admin" ? "Administrator" : item.group ?? "Member"} · {item.expired ? "expired" : `until ${new Date(item.expiresAt).toLocaleDateString()}`}
                  </span>
                </span>
                <Button size="sm" variant="secondary" disabled={busy} title="Creates a new link; the previous one stops working"
                  onClick={() => void run("Unable to renew the invitation", async () => {
                    const renewed = await renewInvitation(environmentId, item.id, senderState.sender);
                    setSent((current) => [...current, renewed]);
                  })}>{senderState.emails ? "Send again" : "New link"}</Button>
                <Button size="sm" variant="destructive" disabled={busy}
                  onClick={() => void run("Unable to cancel the invitation", () => revokeInvitation(environmentId, item.id))}>Cancel</Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
