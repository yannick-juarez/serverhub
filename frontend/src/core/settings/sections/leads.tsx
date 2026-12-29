import { useEffect, useState } from "react";
import { HiOutlineInboxArrowDown } from "react-icons/hi2";
import { createLeadAccount, deleteLead, fetchLeads, setLeadHandled, type Lead, type LeadKind } from "../../../api/leads";
import Button from "../../../ui/Button";
import EmptyState from "../../../ui/EmptyState";
import InlineConfirm from "../../../ui/InlineConfirm";
import SegmentedControl from "../../../ui/SegmentedControl";
import { useToaster } from "../../../ui/toaster-context";
import type { SettingsSectionDefinition } from "../types";

const KINDS: Record<LeadKind, string> = { demo: "Demo", access: "Sign-up", career: "Application" };
const FILTERS = [{ value: "all" as const, label: "All" }, ...(Object.keys(KINDS) as LeadKind[]).map((value) => ({ value, label: KINDS[value] }))];

/** "Zoé Martin" → "zoe.martin", within what usernames accept. */
const suggestUsername = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, ".").slice(0, 32).replace(/^\.+|\.+$/g, "");

function AccountForm({ lead, onCreate }: { lead: Lead; onCreate: (username: string) => Promise<void> }) {
  const [username, setUsername] = useState(() => suggestUsername(lead.name));
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-wrap items-center gap-2 pt-2" onSubmit={(event) => { event.preventDefault(); setBusy(true); void onCreate(username).finally(() => setBusy(false)); }}>
      <input aria-label="Username" value={username} onChange={(event) => setUsername(event.target.value)} required maxLength={32} autoComplete="off"
        className="w-48 rounded-md border border-gray-500/10 bg-white/5 px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-white/30" />
      <Button type="submit" size="sm" disabled={busy}>Create account</Button>
      <span className="text-xs text-gray-400">Opens with the password they chose. They sign in with their email or this username.</span>
    </form>
  );
}

const LeadsSettingsSection = () => {
  const toaster = useToaster();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<LeadKind | "all">("all");

  useEffect(() => {
    fetchLeads().then(setLeads, (err) => setError(err instanceof Error ? err.message : "Unable to load requests"));
  }, []);

  const change = async (action: Promise<void>) => {
    try {
      await action;
      setLeads(await fetchLeads());
    } catch (err) {
      toaster.error(err instanceof Error ? err.message : "Unable to update the request");
    }
  };

  if (error) return <p className="text-sm text-red-300">{error}</p>;
  if (!leads) return <p className="text-sm text-gray-400">Loading requests…</p>;
  const shown = leads.filter((lead) => filter === "all" || lead.kind === filter);

  return (
    <div className="space-y-4">
      <SegmentedControl label="Kind of request" hideLabel value={filter} options={FILTERS} onChange={setFilter} />
      {shown.length === 0 ? (
        <EmptyState icon={<HiOutlineInboxArrowDown />} title="No requests" description="What visitors send from the landing page appears here." />
      ) : (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {shown.map((lead) => (
            <li key={lead.id} className={`flex flex-wrap items-start justify-between gap-3 p-4 ${lead.handled ? "opacity-60" : ""}`}>
              <div className="min-w-0 flex-1 space-y-1 text-sm text-gray-300">
                <p className="font-semibold text-white">{lead.name}{lead.company ? `, ${lead.company}` : ""}</p>
                <p className="text-xs text-gray-400">{KINDS[lead.kind]}{lead.role ? `: ${lead.role}` : ""}, {new Date(lead.createdAt).toLocaleString()}</p>
                <p className="break-words"><a className="underline underline-offset-2 hover:text-white" href={`mailto:${lead.email}`}>{lead.email}</a></p>
                {lead.link && <p className="break-all"><a className="underline underline-offset-2 hover:text-white" href={lead.link} target="_blank" rel="noopener noreferrer nofollow">{lead.link}</a></p>}
                {lead.message && <p className="whitespace-pre-wrap break-words pt-1">{lead.message}</p>}
                {lead.kind === "access" && !lead.handled && lead.hasPassword && (
                  <AccountForm lead={lead} onCreate={(username) => change(createLeadAccount(lead.id, username).then((account) => { toaster.success(`Account ${account.username} created`); }))} />
                )}
                {lead.kind === "access" && !lead.handled && !lead.hasPassword && <p className="pt-1 text-xs text-gray-400">This request has no password any more: ask the person to sign up again.</p>}
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => void change(setLeadHandled(lead.id, !lead.handled))}>{lead.handled ? "Reopen" : "Mark as handled"}</Button>
                <InlineConfirm label="Delete" size="sm" onConfirm={() => change(deleteLead(lead.id))} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const settingsSection: SettingsSectionDefinition = {
  available: ({ isPlatformAdmin }) => isPlatformAdmin,
  parameters: [{ label: "Landing page requests", find: "Kind of request", keywords: "demo sign-up registration careers application contact" }],
  key: "leads",
  label: "Requests",
  description: "Demos, sign-ups and applications sent from the landing page",
  component: LeadsSettingsSection,
  icon: HiOutlineInboxArrowDown,
  color: {
    border: "border-sky-500/70",
    background: "bg-sky-500/40",
    hover: { border: "hover:border-sky-400/30", background: "hover:bg-sky-400/30" },
    idle: { border: "border-sky-500/20", background: "bg-sky-500/10" },
  },
  order: 11,
};
