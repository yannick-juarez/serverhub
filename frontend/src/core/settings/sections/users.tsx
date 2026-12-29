import { useCallback, useEffect, useState } from "react";
import Cookies from "js-cookie";
import { HiOutlineUsers } from "react-icons/hi2";
import { useSearchParams } from "react-router-dom";
import {
  addEnvironmentMember,
  createGroup,
  deleteGroup,
  listEnvironmentMembers,
  listGroups,
  listInvitableUsers,
  removeEnvironmentMember,
  updateEnvironmentMember,
  updateGroup,
  type Environment,
  type EnvironmentMember,
  type InvitableUser,
  type PermissionGroup,
} from "../../../api/environments";
import { avatarSrc } from "../../../api/account";
import AccessSelect, { accessLabel, grantable, groupOfAccess, type Access } from "../../environments/AccessSelect";
import EnvironmentInvitations from "../../environments/EnvironmentInvitations";
import PermissionGroups from "../../environments/PermissionGroups";
import { useEnvironments } from "../../environments/context";
import { canSet } from "../../environments/permissions";
import Badge from "../../../ui/Badge";
import Button from "../../../ui/Button";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import Select from "../../../ui/Select";
import { UserAvatar } from "../../../ui/Users";
import { useToaster } from "../../../ui/toaster-context";
import EnvironmentSectionHeader from "../EnvironmentSectionHeader";
import { errorMessage, useLeaveActiveEnvironment } from "../environmentSettings";
import type { SettingsSectionDefinition } from "../types";

type Tab = "users" | "groups";

const ErrorBox = ({ message }: { message: string | null }) =>
  message ? <div className="rounded-lg border border-red-300/30 bg-red-500/10 p-3 text-sm text-red-200">{message}</div> : null;

const MembersTab = ({ environment, groups, onLeft, onChanged }: { environment: Environment; groups: PermissionGroup[]; onLeft: () => void; onChanged: () => Promise<unknown> }) => {
  const [members, setMembers] = useState<EnvironmentMember[]>([]);
  const [invitable, setInvitable] = useState<InvitableUser[]>([]);
  const [inviteUsername, setInviteUsername] = useState<string | null>(null);
  const [inviteAccess, setInviteAccess] = useState<Access>({ role: "member", groupId: null });
  const [removing, setRemoving] = useState<EnvironmentMember | null>(null);
  const [busy, setBusy] = useState(false);
  const toaster = useToaster();
  const [error, setError] = useState<string | null>(null);
  const currentUsername = (Cookies.get("user") ?? "").trim().toLowerCase();
  const manages = canSet(environment, "members");

  const load = useCallback(async () => {
    try {
      setMembers(await listEnvironmentMembers(environment.id));
      setInvitable(manages ? await listInvitableUsers(environment.id) : []);
    } catch (cause) {
      setError(errorMessage(cause, "Unable to load the people."));
    }
  }, [manages, environment.id]);

  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<EnvironmentMember[]>) => {
    setBusy(true);
    setError(null);
    try {
      setMembers(await action());
      if (manages) setInvitable(await listInvitableUsers(environment.id));
      await onChanged();
      return true;
    } catch (cause) {
      toaster.error(errorMessage(cause, "Unable to complete action."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async (member: EnvironmentMember) => {
    if (member.username.toLowerCase() !== currentUsername) {
      if (await run(() => removeEnvironmentMember(environment.id, member.userId))) setRemoving(null);
      return;
    }
    setBusy(true);
    try {
      await removeEnvironmentMember(environment.id, member.userId);
      onLeft();
    } catch (cause) {
      toaster.error(errorMessage(cause, "Unable to leave environment."));
      setBusy(false);
      setRemoving(null);
    }
  };

  const removingSelf = removing?.username.toLowerCase() === currentUsername;
  return (
    <div className="flex flex-col gap-4">
      <ErrorBox message={error} />
      {manages && groups.length ? <EnvironmentInvitations environment={environment} groups={groups} /> : null}
      {/* Only platform administrators know every account; others invite by email. */}
      {invitable.length ? (
        <section aria-label="Add an existing account" className="rounded-xl border border-white/10 bg-black/30 p-3">
          <h4 className="mb-2 text-xs font-medium text-gray-200">Add an existing account</h4>
          <div className="flex flex-wrap items-center gap-2">
            <Select label="Account" placeholder="Choose an account…" className="min-w-48 flex-1" value={inviteUsername} onChange={setInviteUsername}
              options={invitable.map((user) => ({ value: user.username, label: user.username }))} />
            <AccessSelect label="Access" value={inviteAccess} groups={groups} environment={environment} onChange={setInviteAccess} className="w-40" />
            <Button variant="secondary" disabled={!inviteUsername || busy} onClick={() => void run(async () => {
              const next = await addEnvironmentMember(environment.id, inviteUsername!, inviteAccess.role, inviteAccess.groupId);
              setInviteUsername(null);
              return next;
            })}>Add</Button>
          </div>
        </section>
      ) : null}
      <ul aria-label="People" className="divide-y divide-white/5 rounded-xl border border-white/10">
        {members.map((member) => {
          const isSelf = member.username.toLowerCase() === currentUsername;
          const group = groupOfAccess(groups, member);
          // Someone trusted with people only acts on those who have no more access than them.
          const editable = manages && (environment.canManage || (member.role !== "admin" && !!group && grantable(environment, group)));
          return (
            <li key={member.userId} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <UserAvatar name={member.displayName} photo={avatarSrc(member.avatarUrl)} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2">
                  <span className="truncate font-medium text-white">{member.displayName}</span>
                  {isSelf ? <span className="text-xs text-gray-400">you</span> : null}
                  {member.isPlatformAdmin ? <Badge tone="warning" className="!px-1.5 !py-0 !text-[11px]">Platform admin</Badge> : null}
                </span>
                <span className="block truncate text-xs text-gray-400">{[member.title, member.username].filter(Boolean).join(" · ")}</span>
              </span>
              {editable ? (
                <AccessSelect label={`Access of ${member.displayName}`} size="sm" value={member} groups={groups} environment={environment} disabled={busy}
                  onChange={(access) => void run(() => updateEnvironmentMember(environment.id, member.userId, access))} />
              ) : groups.length ? <span className="text-xs text-gray-300">{accessLabel(groups, member)}</span> : member.role === "admin" ? <span className="text-xs text-gray-300">Administrator</span> : null}
              {isSelf ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRemoving(member)}>Leave</Button>
                : editable ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => setRemoving(member)}>Remove</Button> : null}
            </li>
          );
        })}
      </ul>
      {environment.role === null ? (
        <p className="text-xs text-gray-500">You are accessing this environment as a platform administrator, without being a member.</p>
      ) : null}
      <ConfirmDialog open={!!removing} tone="danger" loading={busy} title={removingSelf ? `Leave ${environment.name}?` : `Remove ${removing?.displayName ?? ""}?`}
        description={removingSelf ? "You lose access to its apps and data until someone invites you again." : `They lose access to ${environment.name} right away. What they wrote stays.`}
        confirmLabel={removingSelf ? "Leave" : "Remove"} onCancel={() => setRemoving(null)} onConfirm={() => { if (removing) void remove(removing); }} />
    </div>
  );
};

const GroupsTab = ({ environment, groups, onGroups, onChanged }: { environment: Environment; groups: PermissionGroup[]; onGroups: (groups: PermissionGroup[]) => void; onChanged: () => Promise<unknown> }) => {
  const toaster = useToaster();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = groups.find((group) => group.id === deleting);
  const fallback = groups.find((group) => group.isDefault);

  const remove = async () => {
    if (!target) return;
    setBusy(true);
    try {
      onGroups(await deleteGroup(environment.id, target.id));
      setDeleting(null);
      await onChanged();
    } catch (cause) {
      toaster.error(errorMessage(cause, "Unable to delete the group."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="mb-3 text-xs leading-relaxed text-gray-400">
        A group gives its members a level in each app, and the settings they may change. {environment.canManage ? "Changes apply immediately." : "Only administrators edit groups."}
      </p>
      <PermissionGroups environment={environment} groups={groups.map((group) => ({ ...group, key: group.id }))}
        onSave={environment.canManage ? async (key, group) => {
          onGroups(key ? await updateGroup(environment.id, key, group) : await createGroup(environment.id, group));
          await onChanged();
        } : undefined}
        onDelete={environment.canManage ? (group) => setDeleting(group.key) : undefined} />
      <ConfirmDialog open={!!target} tone="danger" loading={busy} title={`Delete the group ${target?.name ?? ""}?`}
        description={target?.memberCount ? `Its ${target.memberCount === 1 ? "member moves" : `${target.memberCount} members move`} to ${fallback?.name ?? "the default group"}, with the access of that group.` : "Nobody is in it."}
        confirmLabel="Delete group" onCancel={() => setDeleting(null)} onConfirm={() => void remove()} />
    </div>
  );
};

const UsersSettingsSection = () => {
  const { active, refresh } = useEnvironments();
  const leaveActive = useLeaveActiveEnvironment();
  const [params, setParams] = useSearchParams();
  const toaster = useToaster();
  const managesPeople = canSet(active, "members");
  const [loadedGroups, setLoadedGroups] = useState<{ id: string; groups: PermissionGroup[] } | null>(null);
  const environmentId = active?.id;
  const groups = loadedGroups && loadedGroups.id === environmentId ? loadedGroups.groups : [];
  const reloadGroups = useCallback(async () => {
    if (!environmentId || !managesPeople) return;
    try { setLoadedGroups({ id: environmentId, groups: await listGroups(environmentId) }); }
    catch (cause) { toaster.error(errorMessage(cause, "Unable to load the groups.")); }
  }, [environmentId, managesPeople, toaster]);
  useEffect(() => { void reloadGroups(); }, [reloadGroups]);
  const refreshAll = () => Promise.all([refresh(), reloadGroups()]);

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: "users", label: "Users" },
    ...(managesPeople ? [{ key: "groups" as const, label: "Groups" }] : []),
  ];
  // In the address, so the groups can be linked to.
  const shownTab: Tab = managesPeople && params.get("tab") === "groups" ? "groups" : "users";
  const openTab = (tab: Tab) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (tab === "users") next.delete("tab"); else next.set("tab", tab);
    return next;
  }, { replace: true });

  return (
    <>
      <EnvironmentSectionHeader title="Users" environment={active}
        description="Who is in the current environment, and what each group can do." />
      {active ? (
        <>
          <div role="tablist" aria-label="Users and groups" className="mb-4 flex gap-1 border-b border-white/10">
            {tabs.map((item) => (
              <button key={item.key} type="button" role="tab" aria-selected={shownTab === item.key} onClick={() => openTab(item.key)}
                className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${shownTab === item.key ? "border-white text-white" : "border-transparent text-gray-400 hover:text-gray-200"}`}>
                {item.label}
              </button>
            ))}
          </div>
          {shownTab === "users" ? (
            <MembersTab key={active.id} environment={active} groups={groups} onChanged={refreshAll} onLeft={() => void leaveActive()} />
          ) : (
            <GroupsTab key={active.id} environment={active} groups={groups} onChanged={refresh} onGroups={(next) => setLoadedGroups({ id: active.id, groups: next })} />
          )}
        </>
      ) : null}
    </>
  );
};

export const settingsSection: SettingsSectionDefinition = {
  parameters: [
    { label: "Environment members", find: "Users", keywords: "people roles admin member invite" },
    { label: "Permission groups", find: "Groups", keywords: "permissions rights roles access read only" },
  ],
  key: "users",
  label: "Users",
  description: "People of the environment, invitations and permission groups",
  component: UsersSettingsSection,
  icon: HiOutlineUsers,
  color: {
    border: "border-emerald-500/70",
    background: "bg-emerald-500/40",
    hover: { border: "hover:border-emerald-400/30", background: "hover:bg-emerald-400/30" },
    idle: { border: "border-emerald-500/20", background: "bg-emerald-500/10" },
  },
  order: 3,
};
