import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { HiOutlineLockClosed, HiOutlinePencilSquare, HiOutlinePlus, HiOutlineSparkles, HiOutlineTrash } from "react-icons/hi2";
import type { AppLevel, Environment, PermissionGroupInput, Permissions, SettingsArea } from "../../api/environments";
import Badge from "../../ui/Badge";
import Button from "../../ui/Button";
import Checkbox from "../../ui/Checkbox";
import Modal from "../../ui/Modal";
import ScrollArea from "../../ui/ScrollArea";
import Select from "../../ui/Select";
import { environmentApps } from "./apps";
import { ColorField, fieldClass, labelClass } from "./EnvironmentFields";
import { describePermissions, GROUP_TEMPLATES, inEnvironment, levelOf, LEVELS, SETTINGS_AREAS, withAppLevel, withDefaultLevel } from "./permissions";

type PermissionApp = { id: string; label: string; icon: ReactNode; color: { border: string; background: string }; description?: string };

const COPILOT: PermissionApp = {
  id: "copilot", label: "Copilot", icon: <HiOutlineSparkles className="h-4 w-4" />, color: { border: "border-fuchsia-500/70", background: "bg-fuchsia-500/40" },
  description: "Read only: past conversations, no new questions",
};
/** What a level means where it is not obvious. */
const NOTES: Record<string, string> = {
  graph: "Full access also opens every source to its graphs. Read only: see and run them as they are saved",
  sources: "See what is connected. Changing it takes the Sources setting below, which opens this app too",
  folders: "The files of the server", monitoring: "Processes, services and logs of the server",
};

/** The apps a group can be given in this environment. */
export function permissionApps(environment: Pick<Environment, "apps" | "serverAccess">): PermissionApp[] {
  return [...environmentApps.filter((app) => inEnvironment(environment, app.id)), COPILOT];
}

function LevelsTable({ value, apps, onChange }: { value: Permissions; apps: PermissionApp[]; onChange: (value: Permissions) => void }) {
  const row = (key: string, title: ReactNode, label: string, level: AppLevel, pick: (level: AppLevel) => void) => (
    <tr key={key}>
      <th scope="row" className="py-2 pr-2 font-normal">{title}</th>
      {LEVELS.map((item) => (
        <td key={item.value} className="text-center">
          <input type="radio" name={`level-${key}`} aria-label={`${label}: ${item.label}`} className="h-4 w-4 cursor-pointer accent-white" checked={level === item.value} onChange={() => pick(item.value)} />
        </td>
      ))}
    </tr>
  );
  return (
    <table className="w-full text-left text-xs">
      <thead className="text-gray-400">
        <tr className="border-b border-white/10">
          <th scope="col" className="py-2 font-medium">App</th>
          {LEVELS.map((level) => (
            <th key={level.value} scope="col" className="w-20 py-1 text-center font-medium">
              <button type="button" title={`${level.label} for every app`} onClick={() => onChange({ ...value, defaultLevel: level.value, apps: {} })}
                className="rounded px-1.5 py-1 hover:bg-white/10 hover:text-white">{level.label}</button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-white/5">
        {apps.map((app) => row(app.id, (
          <span className="flex items-center gap-3">
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-white ${app.color.border} ${app.color.background}`}>{app.icon}</span>
            <span className="min-w-0">
              <span className="block font-medium text-white">{app.label}</span>
              {NOTES[app.id] ?? app.description ? <span className="block text-gray-400">{NOTES[app.id] ?? app.description}</span> : null}
            </span>
          </span>
        ), app.label, levelOf(value, app.id), (level) => onChange(withAppLevel(value, app.id, level))))}
        {row("default", <span><span className="block font-medium text-white">Other apps</span><span className="block text-gray-400">Installed later, or added to the platform</span></span>, "Other apps", value.defaultLevel, (defaultLevel) => {
          // The apps listed above keep what they show.
          const shown = apps.reduce((next, app) => ({ ...next, apps: { ...next.apps, [app.id]: levelOf(value, app.id) } }), value);
          onChange(withDefaultLevel(shown, defaultLevel));
        })}
      </tbody>
    </table>
  );
}

/** One group: its name, what it opens in each app, and the settings it may change. `onSave` throws to keep it open. */
export function GroupEditor({ initial, title, apps, isDefault, onSave, onClose }: {
  initial: PermissionGroupInput; title: string; apps: PermissionApp[]; isDefault?: boolean;
  onSave: (group: PermissionGroupInput) => Promise<void> | void; onClose: () => void;
}) {
  const [group, setGroup] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const change = (patch: Partial<PermissionGroupInput>) => setGroup((current) => ({ ...current, ...patch }));
  const { permissions } = group;

  const toggleArea = (area: SettingsArea, on: boolean) => change({
    permissions: { ...permissions, settings: SETTINGS_AREAS.map((item) => item.value).filter((item) => item === area ? on : permissions.settings.includes(item)) },
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // Opened above another form (the creation of an environment): this one only.
    event.stopPropagation();
    if (!group.name.trim() || saving) return;
    setSaving(true);
    setError("");
    try { await onSave({ ...group, name: group.name.trim(), description: group.description.trim() }); onClose(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The group could not be saved."); setSaving(false); }
  };

  return (
    <Modal open title={title} size="md" busy={saving} onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block"><span className={labelClass}>Name</span>
            <input autoFocus required maxLength={40} value={group.name} placeholder="Interns, IT, Sales…" className={fieldClass} onChange={(event) => change({ name: event.target.value })} />
          </label>
          <label className="block"><span className={labelClass}>Description <span className="font-normal text-gray-500">(optional)</span></span>
            <input maxLength={200} value={group.description} className={fieldClass} onChange={(event) => change({ description: event.target.value })} />
          </label>
        </div>
        <ColorField value={group.color} onChange={(color) => change({ color })} />
        <section aria-label="Apps">
          <h3 className={labelClass}>Apps</h3>
          <ScrollArea label="Access to each app" className="max-h-[min(22rem,32vh)] rounded-lg border border-white/10" contentClassName="px-3">
            <LevelsTable value={permissions} apps={apps} onChange={(next) => change({ permissions: next })} />
          </ScrollArea>
        </section>
        <fieldset>
          <legend className={labelClass}>Settings of the environment</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {SETTINGS_AREAS.map((area) => (
              <Checkbox key={area.value} label={area.label} description={area.description} checked={permissions.settings.includes(area.value)} onChange={(event) => toggleArea(area.value, event.target.checked)} />
            ))}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-gray-400">Editing groups and deleting the environment stay with its administrators.</p>
        </fieldset>
        {isDefault ? <p className="text-xs leading-relaxed text-gray-400">This is the default group: anyone who joins without another one gets it.</p> : null}
        {error ? <p role="alert" className="text-xs text-red-300">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={!group.name.trim()}>Save group</Button>
        </div>
      </form>
    </Modal>
  );
}

type ListedGroup = PermissionGroupInput & { key: string; isDefault: boolean; memberCount?: number };

/** The groups of an environment, existing or being created. Without `onSave`, they are only shown. */
export default function PermissionGroups({ groups, environment, onSave, onDelete }: {
  groups: ListedGroup[]; environment: Pick<Environment, "apps" | "serverAccess">;
  /** `key` null: a new group. */
  onSave?: (key: string | null, group: PermissionGroupInput) => Promise<void> | void;
  onDelete?: (group: ListedGroup) => void;
}) {
  const [editing, setEditing] = useState<{ key: string | null; group: PermissionGroupInput; isDefault: boolean } | null>(null);
  const apps = useMemo(() => permissionApps(environment), [environment]);
  const appIds = apps.map((app) => app.id);

  const add = (templateId: string) => {
    const template = GROUP_TEMPLATES.find((item) => item.id === templateId);
    const taken = new Set(groups.map((group) => group.name.toLowerCase()));
    const base = template?.name ?? "";
    let name = base;
    for (let index = 2; name && taken.has(name.toLowerCase()); index++) name = `${base} ${index}`;
    const { description, color, permissions } = template ?? { description: "", color: "#6b7280", permissions: { defaultLevel: "none" as const, apps: {}, settings: [] } };
    setEditing({ key: null, isDefault: false, group: { name, description, color, permissions } });
  };

  return (
    <div>
      <ul aria-label="Groups" className="divide-y divide-white/5 rounded-lg border border-white/10">
        {groups.map((group) => (
          <li key={group.key} className="flex items-center gap-3 py-2.5 pl-3 pr-2 text-xs">
            <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: group.color }} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-white">{group.name}</span>
                {group.isDefault ? <Badge className="!px-1.5 !py-0 !text-[11px]">Default</Badge> : null}
                {group.memberCount !== undefined ? <span className="text-gray-400">{group.memberCount} {group.memberCount === 1 ? "person" : "people"}</span> : null}
              </span>
              <span className="mt-0.5 block leading-relaxed text-gray-400">{describePermissions(group.permissions, appIds)}</span>
            </span>
            {onSave ? <Button size="sm" variant="secondary" aria-label={`Edit ${group.name}`} onClick={() => setEditing({ key: group.key, isDefault: group.isDefault, group: { name: group.name, description: group.description, color: group.color, permissions: group.permissions } })}>
              <HiOutlinePencilSquare className="h-3.5 w-3.5" />Edit</Button> : null}
            {onDelete && !group.isDefault ? <button type="button" aria-label={`Delete ${group.name}`} title="Delete" onClick={() => onDelete(group)}
              className="rounded p-1.5 text-gray-400 hover:bg-white/10 hover:text-white"><HiOutlineTrash className="h-4 w-4" /></button> : null}
          </li>
        ))}
        <li className="flex items-center gap-3 py-2.5 pl-3 pr-2 text-xs">
          <HiOutlineLockClosed aria-hidden="true" className="h-3 w-3 shrink-0 text-gray-400" />
          <span><span className="font-medium text-white">Administrators</span><span className="mt-0.5 block text-gray-400">Everything, always. Not a group: chosen person by person.</span></span>
        </li>
      </ul>
      {onSave ? <div className="mt-3 flex items-center gap-2">
        <HiOutlinePlus aria-hidden="true" className="h-4 w-4 text-gray-400" />
        <Select label="Add a group" placeholder="Add a group…" value={null} onChange={add} searchable={false} className="w-56" options={[
          ...GROUP_TEMPLATES.filter((template) => template.id !== "members").map((template) => ({ value: template.id, label: template.name, description: template.description, color: template.color })),
          { value: "blank", label: "Empty group", description: "Nothing open: choose app by app" },
        ]} />
      </div> : null}
      {editing && onSave ? <GroupEditor key={editing.key ?? "new"} title={editing.key ? "Edit group" : "New group"} initial={editing.group} isDefault={editing.isDefault} apps={apps}
        onClose={() => setEditing(null)} onSave={(group) => onSave(editing.key, group)} /> : null}
    </div>
  );
}
