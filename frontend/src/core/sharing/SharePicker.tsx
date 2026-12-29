import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import {
  HiOutlineBuildingOffice2, HiOutlineCheck, HiOutlineClipboard, HiOutlineKey, HiOutlineChevronDown, HiOutlineEnvelope, HiOutlineEye, HiOutlineGlobeAlt, HiOutlineLink, HiOutlineLockClosed,
  HiOutlineMagnifyingGlass, HiOutlinePencil, HiOutlinePlus, HiOutlineSquares2X2, HiOutlineUserGroup, HiOutlineUserPlus, HiOutlineUsers, HiOutlineXMark,
} from "react-icons/hi2";
import type { SentInvitation } from "../../api/invitations";
import { avatarSrc } from "../../api/account";
import {
  fetchSharing, inviteToFile, removeShareGrant, setGeneralAccess, setShareGrant, transferFile,
  type FileOrigin, type FileRole, type FileSharing, type GeneralAccess, type GrantType, type ShareCandidate, type ShareGroupCandidate, type ShareKind, type ShareRole,
} from "../../api/shares";
import { fetchPublication, type PublicationState } from "../../api/publications";
import Button from "../../ui/Button";
import { copyText } from "../../ui/clipboard";
import ConfirmDialog from "../../ui/ConfirmDialog";
import Popover from "../../ui/Popover";
import ScrollArea from "../../ui/ScrollArea";
import Select, { type PickerOption } from "../../ui/Select";
import ShortcutKey from "../../ui/ShortcutKey";
import Skeleton from "../../ui/Skeleton";
import { useToaster } from "../../ui/toaster-context";
import { UserAvatar } from "../../ui/Users";
import { useEnvironments } from "../environments/context";
import { SenderField, SentInvitationList, useInvitationSender } from "../environments/InvitePeople";
import { useContextMenu, type ContextMenuItems } from "../../ui/useContextMenu";
import { usesText } from "../publishing/model";
import PublishDialog from "../publishing/PublishDialog";
import { onShareRequest } from "./shareRequest";
import { describeReach, inView, isEmail, matches, ROLE_LABELS, rowMatches, shareLink, shareRows, type ShareRow, type ShareView } from "./model";

export type SharePickerProps = {
  kind: ShareKind;
  /** The open file. */
  id: string;
  name: string;
  /** After a change that may alter what the user can do with the file; `null` when they lost it. */
  onChanged?: (sharing: FileSharing | null) => void;
};

const ROLE_OPTIONS: PickerOption<ShareRole>[] = [
  { value: "viewer", label: ROLE_LABELS.viewer, description: "Opens it, changes nothing", icon: <HiOutlineEye /> },
  { value: "editor", label: ROLE_LABELS.editor, description: "Opens and changes it", icon: <HiOutlinePencil /> },
];
const REACH_ICONS = { private: <HiOutlineLockClosed />, people: <HiOutlineUsers />, everyone: <HiOutlineBuildingOffice2 /> };
const messageOf = (error: unknown): string => error instanceof Error ? error.message : "The change could not be saved.";

/**
 * Who has access to the open file, at the right of the file picker in the status bar: a button telling how far it is
 * shared, and a panel laid out like the file picker to search, filter, add people and change what they can do.
 */
export default function SharePicker({ kind, id, name, onChanged, centerOn }: SharePickerProps & {
  /** Where the panel is centred: the file picker beside it, so that both panels open at the same place. */
  centerOn?: RefObject<HTMLElement | null>;
}) {
  const toaster = useToaster();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupId = useId();
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState<FileSharing | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [newOwner, setNewOwner] = useState<ShareCandidate | null>(null);
  /** The last request made: an older answer, or one about another file, is dropped. */
  const request = useRef(0);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const loaded = await fetchSharing(kind, id);
      if (current === request.current) { setSharing(loaded); setError(""); }
    } catch (reason) {
      if (current === request.current) setError(messageOf(reason));
    }
  }, [kind, id]);
  useEffect(() => { const requests = request; void load(); return () => { requests.current++; }; }, [load]);

  useEffect(() => onShareRequest(kind, id, (part) => { if (part === "publish") setPublishing(true); else { void load(); setOpen(true); } }), [kind, id, load]);

  const change = useCallback(async <T extends FileSharing | null>(work: () => Promise<T>): Promise<T | undefined> => {
    const current = ++request.current;
    setBusy(true);
    try {
      const next = await work();
      if (current === request.current) {
        if (next) setSharing(next); else setOpen(false);
      }
      onChangedRef.current?.(next);
      return next;
    } catch (reason) {
      toaster.error("Access not changed", { description: messageOf(reason) });
      return undefined;
    } finally { setBusy(false); }
  }, [toaster]);

  const reach = sharing && describeReach(sharing);
  const text = reach?.text ?? (error ? "Share" : "Loading…");
  return <>
    <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined}
      aria-label={`Share and permissions: ${reach?.detail ?? text}`} title={reach ? `${reach.detail} · Share “${name}”` : `Share “${name}”`}
      onClick={() => { if (!open) void load(); setOpen(!open); }}
      className={`flex min-w-0 max-w-56 items-center gap-1.5 rounded-md px-2 py-1 text-gray-200 outline-none hover:bg-white/10 focus-visible:ring-1 focus-visible:ring-white/40 ${open ? "bg-white/10" : ""}`}>
      <span aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400 [&>svg]:h-full [&>svg]:w-full">{reach ? REACH_ICONS[reach.kind] : <HiOutlineUserPlus />}</span>
      {!sharing && !error ? <Skeleton className="h-3.5 w-16" /> : <span className="truncate">{text}</span>}
      <HiOutlineChevronDown aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-gray-400 transition ${open ? "rotate-180" : ""}`} />
    </button>
    <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} align="end" centerOn={centerOn} gap={6} id={popupId} label={`Share ${name}`}
      className="w-[min(46rem,calc(100vw-1rem))] !rounded-xl">
      {sharing
        ? <SharePanel sharing={sharing} name={name} busy={busy} change={change} onTransfer={(person) => { setOpen(false); setNewOwner(person); }}
          onPublish={() => { setOpen(false); setPublishing(true); }} />
        : <div className="p-6 text-center text-xs text-gray-400" role={error ? "alert" : "status"}>
          {error || "Loading…"}{error && <Button size="sm" variant="secondary" className="ml-3" onClick={() => void load()}>Retry</Button>}
        </div>}
    </Popover>
    {publishing && <PublishDialog kind={kind} id={id} name={name} onClose={() => setPublishing(false)} />}
    <ConfirmDialog open={!!newOwner} title={`Make ${newOwner?.displayName ?? ""} the owner?`} loading={busy} confirmLabel="Make owner"
      description={`They will decide who has access to “${name}”, and can delete it. You will still be able to edit it, but not to take it back.`}
      onCancel={() => setNewOwner(null)}
      onConfirm={() => { void change(() => transferFile(kind, id, newOwner!.userId!)).then(() => setNewOwner(null)); }} />
  </>;
}

type MenuProps = { onContextMenu: (event: MouseEvent<HTMLElement>) => void; onKeyDown: (event: KeyboardEvent<HTMLElement>) => void };
type Change = <T extends FileSharing | null>(work: () => Promise<T>) => Promise<T | undefined>;

function SharePanel({ sharing, name, busy, change, onTransfer, onPublish }: {
  sharing: FileSharing; name: string; busy: boolean; change: Change; onTransfer: (person: ShareCandidate) => void; onPublish: () => void;
}) {
  const { kind, id, canManage, canInvite, general, candidates, from } = sharing;
  const outsideRole = (next: ShareRole): ShareRole => sharing.outsideRole === "viewer" ? "viewer" : next;
  const toaster = useToaster();
  const { active } = useEnvironments();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ShareView>("all");
  const [role, setRole] = useState<ShareRole>("viewer");
  const [sent, setSent] = useState<SentInvitation[]>([]);
  const needle = query.trim();

  const rows = useMemo(() => shareRows(sharing), [sharing]);
  // A search looks through everyone, whatever the filter: those who have access, then those who can be added.
  const shown = needle ? rows.filter((row) => rowMatches(row, needle)) : rows.filter((row) => inView(row, view));
  const adding = needle ? true : view === "add";
  const people = adding ? candidates.people.filter((person) => matches(needle, person.displayName, person.username, person.title)
    // Already listed above through the environment or a group: added by name from "Add people" only.
    && !(needle && shown.some((row) => row.type === "person" && row.person.userId === person.userId && row.person.role))) : [];
  const groups = adding ? candidates.groups.filter((group) => matches(needle, group.name)) : [];
  const environments = adding || view === "environments" ? candidates.environments.filter((item) => matches(needle, item.name)) : [];
  const invitable = canManage && isEmail(needle) && !sharing.invitations.some((item) => item.email === needle.toLowerCase());
  const count = (target: ShareView) => rows.filter((row) => inView(row, target)).length;

  const grant = (type: GrantType, principalId: string, next: ShareRole) => change(() => setShareGrant(kind, id, type, principalId, next));
  const add = async (type: GrantType, principalId: string) => { if (await grant(type, principalId, role)) setQuery(""); };
  /** Given to the reader by name: theirs to give up. */
  const mine = sharing.role !== "owner" && sharing.people.some((person) => person.userId === sharing.me && person.grant);
  const remove = (type: GrantType, principalId: string) => void change(() => removeShareGrant(kind, id, type, principalId));
  const { openAt, openFrom, menu } = useContextMenu("Access actions");
  /** Right click, or the context-menu key from the row's own button. */
  const menuProps = (items: () => ContextMenuItems): MenuProps => ({
    onContextMenu: (event) => openAt(event, items()),
    onKeyDown: (event) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      openFrom(event.currentTarget, items(), true);
    },
  });
  const copy = (label: string, value: string) => ({ label, icon: <HiOutlineClipboard />, onSelect: () => {
    copyText(value).then(() => toaster.success("Copied", { description: value })).catch(() => toaster.error("The clipboard is not available"));
  } });
  const roleItems = (current: ShareRole | null, pick: (next: ShareRole) => void): ContextMenuItems => ROLE_OPTIONS.map((option) => ({
    id: option.value, label: ROLE_LABELS[option.value], icon: option.icon, hint: current === option.value ? "✓" : undefined, disabled: busy || current === option.value, onSelect: () => pick(option.value),
  }));
  const withdraw = (label: string, type: GrantType, principalId: string) => ({ label, icon: <HiOutlineXMark />, tone: "danger" as const, disabled: busy, onSelect: () => remove(type, principalId) });
  const menuOf = (row: ShareRow): ContextMenuItems => {
    if (row.type === "group") {
      const { group } = row;
      return [
        ...(canManage ? roleItems(group.role, (next) => void grant("group", group.id, next)) : []),
        { type: "separator" }, { label: "Show its members", icon: <HiOutlineUserGroup />, onSelect: () => setQuery(group.name) }, copy("Copy name", group.name),
        { type: "separator" }, canManage && withdraw("Remove access", "group", group.id),
      ];
    }
    if (row.type === "environment") {
      const { environment } = row;
      const removable = canManage || (!!from && active?.canManage);
      return [
        ...(canManage && sharing.outsideRole === "editor" ? roleItems(environment.role, (next) => void grant("environment", environment.id, next)) : []),
        { type: "separator" }, copy("Copy name", environment.name), { type: "separator" },
        removable && withdraw(from ? `Remove from ${environment.name}` : "Stop sharing", "environment", environment.id),
      ];
    }
    if (row.type === "invitation") return [
      ...(canManage ? roleItems(row.role, (next) => void grant("email", row.email, next)) : []),
      { type: "separator" }, copy("Copy email address", row.email), { type: "separator" }, canManage && withdraw("Withdraw access", "email", row.email),
    ];
    const { person } = row;
    const { userId } = person;
    const settable = canManage && !!userId && person.via !== "owner" && person.via !== "admin";
    return [
      ...(settable ? roleItems(person.grant, (next) => void grant("user", userId, next)) : []),
      settable && person.appLevel === "write" && { label: "Make owner…", icon: <HiOutlineKey />, disabled: busy, onSelect: () => onTransfer(person) },
      { type: "separator" }, copy("Copy username", person.username), { type: "separator" },
      settable && !!person.grant && withdraw("Remove access", "user", userId),
      !settable && mine && userId === sharing.me && withdraw("Remove my access", "user", userId!),
    ];
  };
  const candidateMenu = (type: GrantType, principalId: string, copied: ReturnType<typeof copy>): ContextMenuItems => [
    ...ROLE_OPTIONS.map((option) => ({ id: option.value, label: option.value === "viewer" ? "Add, can view" : "Add, can edit", icon: option.icon, disabled: busy,
      onSelect: () => { void grant(type, principalId, option.value).then((done) => { if (done) setQuery(""); }); } })),
    { type: "separator" }, copied,
  ].filter((item) => !(type === "environment" && sharing.outsideRole === "viewer" && "id" in item && item.id === "editor")) as ContextMenuItems;
  const copyLink = async () => {
    try { await copyText(shareLink(kind, id, active?.id)); toaster.success("Link copied", { description: "It opens for the people who have access." }); }
    catch { toaster.error("The clipboard is not available"); }
  };

  const nav = (target: ShareView, text: string, icon: ReactNode, total?: number) => <button key={target} type="button" aria-pressed={!needle && view === target}
    onClick={() => { setView(target); setQuery(""); }}
    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${!needle && view === target ? "bg-white/10 text-white" : "text-gray-400 hover:bg-white/5 hover:text-white"}`}>
    <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 [&>svg]:h-full [&>svg]:w-full">{icon}</span>
    <span className="min-w-0 flex-1 truncate">{text}</span>
    {total !== undefined && <span className="shrink-0 text-[10px] tabular-nums text-gray-500">{total}</span>}
  </button>;
  const views = <>
    {nav("all", "All", <HiOutlineSquares2X2 />, rows.length)}
    {nav("editor", "Can edit", <HiOutlinePencil />, count("editor"))}
    {nav("viewer", "Can view", <HiOutlineEye />, count("viewer"))}
    {sharing.groups.length > 0 && nav("groups", "Groups", <HiOutlineUserGroup />, count("groups"))}
    {sharing.environments.length + candidates.environments.length > 0 && !from && nav("environments", "Environments", <HiOutlineBuildingOffice2 />, count("environments"))}
    {sharing.invitations.length > 0 && nav("invited", "Invited", <HiOutlineEnvelope />, count("invited"))}
    {canManage && nav("add", "Add", <HiOutlinePlus />)}
  </>;
  const empty = !shown.length && !people.length && !groups.length && !environments.length && !invitable;

  return <>
    <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
      <HiOutlineMagnifyingGlass aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-500" />
      <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} data-clear-on-escape=""
        onKeyDown={(event) => { if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); } }}
        aria-label={canManage ? "Search or add people" : "Search people"}
        placeholder={canInvite ? "Search or add people, groups, environments, an email…" : canManage ? "Search or add people, environments…" : "Search people…"}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-gray-500" />
      {busy && <span role="status" aria-label="Saving" className="h-3 w-3 shrink-0 animate-spin rounded-full border border-gray-400 border-r-transparent" />}
      {canManage && <Select label="Role of the people added" prefix="Add as" size="sm" align="end" value={role} onChange={setRole} options={ROLE_OPTIONS} />}
      <ShortcutKey>Esc</ShortcutKey>
    </div>
    <div className="flex h-[min(22rem,50vh)] min-h-0">
      <nav aria-label="Filter by permission" className="flex min-h-0 w-32 shrink-0 flex-col border-r border-white/10 sm:w-44">
        <ScrollArea label="Filter by permission" role="presentation" focusable={false} className="flex-1" contentClassName="flex flex-col gap-0.5 p-2">{views}</ScrollArea>
      </nav>
      <ScrollArea label="People with access" focusable={false} className="min-w-0 flex-1" contentClassName="p-2">
        {sent.length > 0 && <section aria-label="Invitation sent" className="mb-3 px-2 pt-1">
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Invitation</h3>
            <button type="button" aria-label="Hide the invitation" onClick={() => setSent([])} className="rounded p-1 text-gray-400 hover:bg-white/10 hover:text-white"><HiOutlineXMark className="h-3.5 w-3.5" /></button>
          </div>
          <SentInvitationList invitations={sent} />
        </section>}
        {shown.length > 0 && <ul aria-label="People with access">
          {shown.map((row) => <AccessRow key={row.id} row={row} menuProps={menuProps(() => menuOf(row))} sharing={sharing} disabled={busy} onRole={(type, principalId, next) => void grant(type, principalId, next)} onRemove={remove} onTransfer={onTransfer} />)}
        </ul>}
        {people.length + groups.length + environments.length > 0 && <section aria-label="Add">
          {people.length + groups.length > 0 && <h3 className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-widest text-gray-500">Add</h3>}
          <ul>
            {people.map((person) => <CandidateRow key={person.userId} name={person.displayName} detail={person.title || `@${person.username}`} appLevel={person.appLevel} disabled={busy}
              icon={<UserAvatar name={person.displayName} photo={avatarSrc(person.avatarUrl)} />} onAdd={() => void add("user", person.userId!)} menuProps={menuProps(() => candidateMenu("user", person.userId!, copy("Copy username", person.username)))} />)}
            {groups.map((group) => <CandidateRow key={group.id} name={group.name} detail={membersOf(group)} appLevel={group.appLevel} disabled={busy}
              icon={<GroupIcon color={group.color} />} onAdd={() => void add("group", group.id)} menuProps={menuProps(() => candidateMenu("group", group.id, copy("Copy name", group.name)))} />)}
          </ul>
          {environments.length > 0 && <>
            <h3 className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-widest text-gray-500">Your other environments</h3>
            <ul>
              {environments.map((item) => <CandidateRow key={item.id} name={item.name} detail={`Everyone there · ${plural(item.memberCount)}${kind === "graph" ? " · view only" : ""}`} appLevel="write" disabled={busy}
                icon={<EnvironmentIcon color={item.color} />} onAdd={() => void grant("environment", item.id, outsideRole(role)).then((done) => { if (done) setQuery(""); })}
                menuProps={menuProps(() => candidateMenu("environment", item.id, copy("Copy name", item.name)))} />)}
            </ul>
          </>}
        </section>}
        {invitable && (canInvite
          ? <InviteByEmail email={needle} role={role} environment={active?.name ?? "this environment"} busy={busy} onInvite={async (sender) => {
            const result = await change(() => inviteToFile(kind, id, needle, role, sender));
            if (!result) return;
            setSent(result.sent); setQuery(""); setView("all");
            toaster.success(result.sent.length ? `${needle} invited` : `${needle} added`);
          }} />
          : <p className="px-2 py-3 text-xs text-gray-400">To bring in someone from outside {active?.name ?? "this environment"}, ask a person who can invite members.</p>)}
        {empty && <p className="px-2 py-6 text-center text-xs text-gray-500">
          {needle ? `Nobody matches “${needle}”.${canInvite ? " Type an email address to invite someone new." : ""}` : view === "add" ? "Everyone here already has access." : "Nobody here yet."}
        </p>}
      </ScrollArea>
    </div>
    {from ? <OriginBar from={from} kind={kind} role={sharing.role} here={active?.name ?? "this environment"} onOpen={() => window.location.assign(shareLink(kind, id, from.id))} />
    : <div className="flex flex-wrap items-center gap-3 border-t border-white/10 px-3 py-2">
      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/[0.04] text-gray-300">
        {general === "restricted" ? <HiOutlineLockClosed className="h-4 w-4" /> : <HiOutlineBuildingOffice2 className="h-4 w-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-gray-200">Everyone in {active?.name ?? "the environment"}</span>
        <span className="block text-[11px] text-gray-500">
          {general === "restricted" ? "Only the people and groups added can open it" : general === "viewer" ? "All members can open it" : "All members can open and change it"}
          {kind === "graph" ? ", with what it shows in other apps." : "."}
        </span>
      </span>
      <Select<GeneralAccess> label="Access of the environment" size="sm" align="end" disabled={!canManage || busy} value={general}
        onChange={(access) => void change(() => setGeneralAccess(kind, id, access))}
        options={[{ value: "restricted", label: "No access", description: "Restricted to the people added", icon: <HiOutlineLockClosed /> }, ...ROLE_OPTIONS]} />
    </div>}
    {canManage && !from && <PublishBar kind={kind} id={id} onPublish={onPublish} />}
    <div className="flex flex-wrap items-center gap-1 border-t border-white/10 px-2 py-1.5">
      <button type="button" onClick={() => void copyLink()} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-gray-300 hover:bg-white/10 hover:text-white">
        <HiOutlineLink aria-hidden="true" className="h-3.5 w-3.5" />Copy link
      </button>
      {mine && <button type="button" disabled={busy} onClick={() => remove("user", sharing.me!)} title="Give up the access given to you by name"
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-gray-300 hover:bg-white/10 hover:text-white disabled:opacity-40">
        <HiOutlineXMark aria-hidden="true" className="h-3.5 w-3.5" />Remove my access
      </button>}
      <span className="ml-auto min-w-0 truncate px-2 text-[11px] text-gray-500">{canManage ? `You decide who has access to “${name}”` : `You ${sharing.role === "viewer" ? "can view" : "can edit"} · ${from ? `it is shared from ${from.name}` : "only the owner can share"}`}</span>
    </div>
    {menu}
  </>;
}

/** Beyond sharing: a copy for everyone on the platform. The panel stays usable while, or if, its state cannot be read. */
function PublishBar({ kind, id, onPublish }: { kind: ShareKind; id: string; onPublish: () => void }) {
  const [state, setState] = useState<PublicationState | null>(null);
  useEffect(() => {
    let active = true;
    fetchPublication(kind, id).then((loaded) => { if (active) setState(loaded); }).catch(() => undefined);
    return () => { active = false; };
  }, [kind, id]);
  const published = state?.publication;
  return <div className="flex flex-wrap items-center gap-3 border-t border-white/10 px-3 py-2">
    <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${published ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300" : "border-white/10 bg-white/[0.04] text-gray-300"}`}>
      <HiOutlineGlobeAlt className="h-4 w-4" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm text-gray-200">{published ? `Published as “${published.title}”` : "Publish on the platform"}</span>
      <span className={`block text-[11px] ${state?.outdated ? "text-amber-200" : "text-gray-500"}`}>
        {!published ? "Offer a copy to every user, with a title and a description." : state?.outdated ? "The file changed since: update it to offer this version." : usesText(published.uses)}
      </span>
    </span>
    <Button size="sm" variant="secondary" onClick={onPublish}>{published ? "Manage…" : "Publish…"}</Button>
  </div>;
}

const plural = (count: number): string => `${count} member${count === 1 ? "" : "s"}`;
const membersOf = (group: ShareGroupCandidate): string => `Group · ${plural(group.memberCount)}`;
const EnvironmentIcon = ({ color }: { color: string }) => <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-white/10 bg-white/5" style={{ color }}>
  <HiOutlineBuildingOffice2 className="h-4 w-4" />
</span>;
/** For a file of another environment: where it comes from, instead of the general access that is decided over there. */
function OriginBar({ from, kind, role, here, onOpen }: { from: FileOrigin; kind: ShareKind; role: FileRole; here: string; onOpen: () => void }) {
  return <div className="flex flex-wrap items-center gap-3 border-t border-white/10 px-3 py-2">
    <EnvironmentIcon color={from.color} />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm text-gray-200">From {from.name}</span>
      <span className="block text-[11px] text-gray-500">
        {kind === "graph" ? `It runs over there, with the sources of ${from.name}. To change it here, duplicate it into ${here}.` : role === "editor" ? `What you change also changes in ${from.name}.` : "To change it here, duplicate it."}
      </span>
    </span>
    {from.openable && <Button size="sm" variant="secondary" onClick={onOpen}>Open in {from.name}</Button>}
  </div>;
}
const GroupIcon = ({ color }: { color: string }) => <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-white/10 bg-white/5" style={{ color }}>
  <HiOutlineUserGroup className="h-4 w-4" />
</span>;
/** Sharing never opens an app: says so when the group of the person limits what the role gives. */
const limitOf = (appLevel: ShareCandidate["appLevel"], role?: FileRole | null): string | null =>
  appLevel === "none" ? "No access to this app: their group must allow it" : appLevel === "read" && role !== "viewer" ? "Can only view: their group is read only" : null;

function CandidateRow({ icon, name, detail, appLevel, disabled, onAdd, menuProps }: { menuProps: MenuProps; icon: ReactNode; name: string; detail: string; appLevel: ShareCandidate["appLevel"]; disabled: boolean; onAdd: () => void }) {
  const limit = limitOf(appLevel);
  return <li {...menuProps}>
    <button type="button" disabled={disabled} onClick={onAdd} aria-label={`Add ${name}`} className="group flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-white/10 disabled:opacity-50">
      {icon}
      <span className="min-w-0 flex-1"><span className="block truncate text-sm text-gray-200">{name}</span>
        <span className={`block truncate text-[11px] ${limit ? "text-amber-200" : "text-gray-500"}`}>{limit ?? detail}</span></span>
      <span aria-hidden="true" className="flex items-center gap-1 text-xs text-gray-400 group-hover:text-white"><HiOutlinePlus className="h-3.5 w-3.5" />Add</span>
    </button>
  </li>;
}

function AccessRow({ row, sharing, disabled, onRole, onRemove, onTransfer, menuProps }: {
  menuProps: MenuProps; row: ShareRow; sharing: FileSharing; disabled: boolean;
  onRole: (type: GrantType, principalId: string, role: ShareRole) => void; onRemove: (type: GrantType, principalId: string) => void; onTransfer: (person: ShareCandidate) => void;
}) {
  const { canManage } = sharing;
  const removal: PickerOption<"remove"> = { value: "remove", label: row.type === "invitation" ? "Withdraw access" : "Remove access", icon: <HiOutlineXMark /> };
  const control = (label: string, value: ShareRole, type: GrantType, principalId: string, person?: ShareCandidate, given = true) =>
    <Select<ShareRole | "owner" | "remove"> label={`Role of ${label}`} size="sm" align="end" disabled={disabled} value={value} options={[
      // A graph of another environment is only looked at.
      ...(type === "environment" && sharing.outsideRole === "viewer" ? ROLE_OPTIONS.slice(0, 1) : ROLE_OPTIONS),
      ...(person?.appLevel === "write" ? [{ value: "owner" as const, label: "Make owner…", description: "Hands the file over", icon: <HiOutlineCheck /> }] : []),
      ...(given ? [removal] : []),
    ]} onChange={(next) => {
      if (next === "owner") onTransfer(person!);
      else if (next === "remove") onRemove(type, principalId);
      else if (next !== value || !given) onRole(type, principalId, next);
    }} />;
  const fixed = (text: string) => <span className="shrink-0 px-2 text-xs text-gray-400">{text}</span>;

  let icon: ReactNode; let name: string; let detail: string; let limit: string | null = null; let action: ReactNode;
  if (row.type === "person") {
    const { person } = row;
    const role = person.role ?? person.grant;
    icon = <UserAvatar name={person.displayName} photo={avatarSrc(person.avatarUrl)} />;
    name = person.displayName;
    if (person.via !== "owner" && person.via !== "admin") limit = limitOf(person.appLevel, person.grant ?? person.role);
    const wider = person.grant === "viewer" && person.role === "editor";
    detail = person.via === "owner" ? person.title || `@${person.username}`
      : person.via === "admin" ? "Administrator of the environment"
        : wider ? `Can edit through ${person.via === "group" ? `the group ${person.groupName}` : "the environment"}`
          : person.via === "group" ? `Through the group ${person.groupName}`
            : person.via === "environment" ? "Through the environment" : person.title || `@${person.username}`;
    action = person.via === "owner" ? fixed(ROLE_LABELS.owner)
      : person.via === "admin" || !canManage || !person.userId ? fixed(role ? ROLE_LABELS[role] : "")
        : control(person.displayName, person.grant ?? (role === "editor" ? "editor" : "viewer"), "user", person.userId, person, person.grant !== null);
  } else if (row.type === "group") {
    const { group } = row;
    icon = <GroupIcon color={group.color} />; name = group.name; detail = membersOf(group); limit = limitOf(group.appLevel, group.role);
    action = canManage ? control(group.name, group.role, "group", group.id) : fixed(ROLE_LABELS[group.role]);
  } else if (row.type === "environment") {
    const { environment } = row;
    icon = <EnvironmentIcon color={environment.color} />; name = environment.name; detail = `Environment · ${plural(environment.memberCount)}`;
    action = canManage ? control(environment.name, environment.role, "environment", environment.id) : fixed(ROLE_LABELS[environment.role]);
  } else {
    icon = <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-dashed border-white/15 text-gray-400"><HiOutlineEnvelope className="h-4 w-4" /></span>;
    name = row.email; detail = "Invited, has not joined yet";
    action = control(row.email, row.role, "email", row.email);
  }
  return <li {...menuProps} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/5">
    {icon}
    <span className="min-w-0 flex-1"><span className="block truncate text-sm text-gray-200">{name}</span>
      <span className={`block truncate text-[11px] ${limit ? "text-amber-200" : "text-gray-500"}`}>{limit ?? detail}</span></span>
    {action}
  </li>;
}

/** Someone who is not in the environment yet: they get a link to join it, and find the file there. */
function InviteByEmail({ email, role, environment, busy, onInvite }: {
  email: string; role: ShareRole; environment: string; busy: boolean; onInvite: (sender: ReturnType<typeof useInvitationSender>["sender"]) => Promise<void>;
}) {
  const state = useInvitationSender();
  return <section aria-label="Invite by email" className="space-y-3 rounded-lg border border-white/10 bg-white/[0.03] p-3">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-white/10 bg-white/5 text-gray-300"><HiOutlineUserPlus className="h-4 w-4" /></span>
      <span className="min-w-0 flex-1"><span className="block truncate text-sm text-gray-200">Invite {email}</span>
        <span className="block text-[11px] text-gray-500">Joins {environment} in its default group, and {role === "editor" ? "can edit" : "can view"} this file.</span></span>
      <Button size="sm" loading={busy} disabled={!state.senders} onClick={() => void onInvite(state.sender)}>Invite</Button>
    </div>
    <SenderField state={state} />
  </section>;
}
