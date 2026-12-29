import { useEffect, useState } from "react";
import { HiOutlineGlobeAlt, HiOutlinePlus } from "react-icons/hi2";
import { getPreferences } from "../../../api/settings";
import { deleteEnvironment, updateEnvironment, type Environment, type EnvironmentBanner } from "../../../api/environments";
import {
  BANNER_BACKGROUND_OPTIONS,
  BANNER_FOREGROUND_OPTIONS,
  parseWorkspaceSettingsFromPreferences,
  type WorkspaceBanner,
} from "../../../data/workspaces";
import { useAccount } from "../../account/context";
import { useEnvironments } from "../../environments/context";
import { canSet } from "../../environments/permissions";
import { ColorField, IconField, VisibilityField } from "../../environments/EnvironmentFields";
import { EnvironmentSetupDialog } from "../../environments/EnvironmentSetup";
import PublicEnvironments from "../../environments/PublicEnvironments";
import Button from "../../../ui/Button";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import ShortcutKey from "../../../ui/ShortcutKey";
import Toggle from "../../../ui/Toggle";
import { useToaster } from "../../../ui/toaster-context";
import EnvironmentSectionHeader from "../EnvironmentSectionHeader";
import { errorMessage, inputClass, primaryButtonClass, useLeaveActiveEnvironment } from "../environmentSettings";
import type { SettingsSectionDefinition } from "../types";

const IdentityForm = ({ environment, onSaved }: { environment: Environment; onSaved: () => Promise<unknown> }) => {
  const [name, setName] = useState(environment.name);
  const [description, setDescription] = useState(environment.description);
  const [color, setColor] = useState(environment.color);
  const [icon, setIcon] = useState(environment.icon);
  const [banner, setBanner] = useState<EnvironmentBanner | null>(environment.banner);
  const [templates, setTemplates] = useState<WorkspaceBanner[]>([]);
  const [saving, setSaving] = useState(false);
  const toaster = useToaster();
  const readOnly = !canSet(environment, "general");
  const bannerReadOnly = !canSet(environment, "banner");
  const { account } = useAccount();
  const [serverAccess, setServerAccess] = useState(environment.serverAccess);

  useEffect(() => {
    getPreferences()
      .then((preferences) => setTemplates(parseWorkspaceSettingsFromPreferences(preferences).banners))
      .catch(() => setTemplates([]));
  }, []);

  // Only what changed is sent: each part of the settings is a right of its own.
  const next = { name: name.trim(), description: description.trim(), color, icon, banner, serverAccess };
  const patch = Object.fromEntries(Object.entries(next).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(environment[field as keyof typeof next])));
  const dirty = Object.keys(patch).length > 0;

  const save = async () => {
    setSaving(true);
    try {
      await updateEnvironment(environment.id, patch);
      await onSaved();
    } catch (cause) {
      toaster.error(errorMessage(cause, "Unable to save changes."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wide text-gray-400">Name</span>
        <input className={inputClass} value={name} maxLength={60} disabled={readOnly} onChange={(event) => { setName(event.target.value); }} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wide text-gray-400">Description</span>
        <textarea className={`${inputClass} resize-none`} rows={2} maxLength={500} value={description} disabled={readOnly}
          onChange={(event) => { setDescription(event.target.value); }} />
      </label>
      <ColorField value={color} onChange={setColor} disabled={readOnly} />
      <IconField name={name} color={color} value={icon} onChange={setIcon} disabled={readOnly} />

      <div className="flex flex-col gap-2">
        <span className="text-xs uppercase tracking-wide text-gray-400">Banner</span>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={bannerReadOnly} onClick={() => { setBanner(null); }}
            className={`rounded-md border px-2 py-1 text-xs ${banner === null ? "border-white/60" : "border-white/15"} text-gray-200`}>
            None
          </button>
          {templates.map((template) => (
            <button key={template.id} type="button" disabled={bannerReadOnly}
              onClick={() => { setBanner({ label: template.label, background: template.background, foreground: template.foreground }); }}
              className={`rounded-md px-2 py-1 text-xs ${template.background} ${template.foreground}`}>
              {template.name}
            </button>
          ))}
        </div>
        {banner ? (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_160px_120px]">
            <input className={inputClass} value={banner.label} maxLength={120} disabled={bannerReadOnly}
              onChange={(event) => { setBanner({ ...banner, label: event.target.value }); }} />
            <select className={inputClass} value={banner.background} disabled={bannerReadOnly}
              onChange={(event) => { setBanner({ ...banner, background: event.target.value }); }}>
              {BANNER_BACKGROUND_OPTIONS.map((option) => <option key={option} value={option}>{option.replace("bg-", "")}</option>)}
            </select>
            <select className={inputClass} value={banner.foreground} disabled={bannerReadOnly}
              onChange={(event) => { setBanner({ ...banner, foreground: event.target.value }); }}>
              {BANNER_FOREGROUND_OPTIONS.map((option) => <option key={option} value={option}>{option.replace("text-", "")}</option>)}
            </select>
            <div className={`col-span-full rounded py-0.5 text-center text-xs ${banner.background} ${banner.foreground}`}>{banner.label || "Preview"}</div>
          </div>
        ) : null}
        {account?.isAdmin ? <p className="text-xs text-gray-500">Templates are configured in the Banners section.</p> : null}
      </div>

      {account?.isAdmin ? (
        <Toggle label="Server access" checked={serverAccess} onChange={setServerAccess} className="rounded-lg border border-white/10 p-3"
          description="Monitoring, local folders, addresses of this server's network, and the Assets shared by the environments that have it (the others have their own). Turn it on only for people you trust with the server itself. Platform administrators only." />
      ) : null}

      {readOnly && bannerReadOnly ? (
        <p className="text-xs text-gray-500">Your group cannot change this.</p>
      ) : (
        <div className="flex items-center gap-3">
          <button type="button" className={primaryButtonClass} disabled={!dirty || saving || !name.trim()} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
    </div>
  );
};

const VisibilitySetting = ({ environment, onSaved }: { environment: Environment; onSaved: () => Promise<unknown> }) => {
  const [next, setNext] = useState<Environment["visibility"] | null>(null);
  const [saving, setSaving] = useState(false);
  const toaster = useToaster();
  const opening = next === "public";

  const save = async () => {
    if (!next) return;
    setSaving(true);
    try {
      await updateEnvironment(environment.id, { visibility: next });
      await onSaved();
      setNext(null);
    } catch (cause) {
      toaster.error(errorMessage(cause, "Unable to change the visibility."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <VisibilityField value={environment.visibility} onChange={setNext} disabled={saving} />
      <ConfirmDialog open={next !== null} tone={opening ? "danger" : "default"} loading={saving}
        title={`Make ${environment.name} ${opening ? "public" : "private"}?`}
        description={opening ? "Anyone with an account on this platform will be able to find it and join as a member." : "Nobody will be able to join without an invitation. Current members keep their access."}
        confirmLabel={opening ? "Make public" : "Make private"} onCancel={() => setNext(null)} onConfirm={() => void save()} />
    </>
  );
};

const DeleteEnvironment = ({ environment, onDeleted }: { environment: Environment; onDeleted: () => void }) => {
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const toaster = useToaster();

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteEnvironment(environment.id);
      onDeleted();
    } catch (cause) {
      toaster.error(errorMessage(cause, "Unable to delete environment."));
      setDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-sm font-semibold text-red-200">Delete environment</h4>
      <p className="text-xs text-red-200/70">
        Permanently deletes its conversations, calendars, tasks, contacts, inventories and memberships.
        Type <strong>{environment.name}</strong> to confirm.
      </p>
      <div className="flex gap-2">
        <input aria-label="Environment name to confirm" className={inputClass} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
        <button type="button" disabled={confirmation !== environment.name || deleting} onClick={() => void remove()}
          className="shrink-0 rounded-lg border border-red-300/30 bg-red-500/20 px-3 py-1.5 text-sm font-semibold text-red-100 disabled:opacity-40">
          {deleting ? "Deleting…" : "Delete"}
        </button>
      </div>
    </div>
  );
};

/** What is hard to take back, apart from the rest of the settings. */
const DangerZone = ({ environment, canDelete, onSaved, onDeleted }: { environment: Environment; canDelete: boolean; onSaved: () => Promise<unknown>; onDeleted: () => void }) => {
  const canChangeVisibility = canSet(environment, "general");
  if (!canChangeVisibility && !canDelete) return null;
  return (
    <section aria-labelledby="environment-danger-zone" className="mt-8">
      <h3 id="environment-danger-zone" className="mb-2 text-base font-semibold text-red-300">Danger zone</h3>
      <div className="divide-y divide-red-400/20 rounded-xl border border-red-400/30 bg-red-500/5 px-4 [&>*]:py-4">
        {canChangeVisibility ? <div><VisibilitySetting environment={environment} onSaved={onSaved} /></div> : null}
        {canDelete ? <DeleteEnvironment environment={environment} onDeleted={onDeleted} /> : null}
      </div>
    </section>
  );
};

/** Starts the form again when what it shows was changed, but not when only the visibility was: what is being typed stays. */
const generalKey = ({ id, name, description, color, icon, banner, serverAccess }: Environment) =>
  JSON.stringify([id, name, description, color, icon, banner, serverAccess]);

const EnvironmentSettingsSection = () => {
  const { environments, active, refresh } = useEnvironments();
  const leaveActive = useLeaveActiveEnvironment();
  const [creating, setCreating] = useState(false);
  const toaster = useToaster();

  useEffect(() => {
    if (creating) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.key.toLowerCase() !== "n"
        || document.querySelector('[role="dialog"], [role="alertdialog"]')
        || event.composedPath().some((target) => target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"], [role="combobox"], [role="menu"], [role="menuitem"]')))) return;
      event.preventDefault();
      setCreating(true);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [creating]);

  return (
    <>
      <EnvironmentSectionHeader title="Environment" environment={active}
        description="Identity, banner and visibility of the current environment."
        action={(
          <Button onClick={() => setCreating(true)} aria-keyshortcuts="N" title="New environment (N)">
            <HiOutlinePlus className="h-4 w-4" /> New environment <ShortcutKey>N</ShortcutKey>
          </Button>
        )}>
        <PublicEnvironments className="mt-4" onJoined={(environment) => {
          void refresh();
          toaster.success(`You joined ${environment.name}`, { description: "Switch to it from the top bar." });
        }} />
      </EnvironmentSectionHeader>
      {creating ? <EnvironmentSetupDialog onClose={() => setCreating(false)} /> : null}
      {active ? (
        <>
          <IdentityForm key={generalKey(active)} environment={active} onSaved={refresh} />
          <DangerZone key={`danger:${active.id}`} environment={active} canDelete={active.canManage && environments.length > 1}
            onSaved={refresh} onDeleted={() => void leaveActive()} />
        </>
      ) : null}
    </>
  );
};

export const settingsSection: SettingsSectionDefinition = {
  parameters: [
    { label: "Environment name", find: "Name" },
    { label: "Environment description", find: "Description" },
    { label: "Environment color", find: "Color", keywords: "colour" },
    { label: "Environment icon", find: "Icon" },
    { label: "Environment access", find: "Visibility", keywords: "public private visibility join danger" },
    { label: "Environment banner", find: "Banner" },
    { label: "Server access", keywords: "files monitoring network" },
    { label: "Delete environment", keywords: "remove" },
  ],
  key: "environment",
  label: "Environment",
  description: "Identity, banner, visibility and deletion",
  component: EnvironmentSettingsSection,
  icon: HiOutlineGlobeAlt,
  color: {
    border: "border-cyan-500/70",
    background: "bg-cyan-500/40",
    hover: { border: "hover:border-cyan-400/30", background: "hover:bg-cyan-400/30" },
    idle: { border: "border-cyan-500/20", background: "bg-cyan-500/10" },
  },
  order: 2,
};
