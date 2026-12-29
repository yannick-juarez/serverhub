import { useState, type FormEvent } from "react";
import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { useNavigate } from "react-router-dom";
import { createEnvironment, type EnvironmentVisibility, type PermissionGroupInput } from "../../api/environments";
import Alert from "../../ui/Alert";
import Button from "../../ui/Button";
import ScrollArea from "../../ui/ScrollArea";
import { useAccount } from "../account/context";
import { announceAppPreferences } from "../applications/preferences";
import { environmentApps } from "./apps";
import { useEnvironments } from "./context";
import { ColorField, fieldClass, IconField, labelClass, VisibilityField } from "./EnvironmentFields";
import { GROUP_TEMPLATES, SERVER_APPS } from "./permissions";
import { ENVIRONMENT_COLORS } from "./presets";
import { setupHomePath, setupUninstalledApps } from "./setupApps";

type Look = { name: string; description: string; color: string; icon: string | null; visibility: EnvironmentVisibility };

/** A public environment is open to people nobody chose: they start without Graph, which reaches every source. */
const startGroup = (visibility: EnvironmentVisibility): PermissionGroupInput => {
  const { name, description, color, permissions } = GROUP_TEMPLATES.find((item) => item.id === (visibility === "public" ? "no-graphs" : "members"))!;
  return { name, description, color, permissions };
};

/** Creation of an environment: its identity only. Apps, groups and people are managed later, in the settings. It ends in the new environment. */
export default function EnvironmentSetup({ onCancel, onClose, onDirtyChange }: {
  onCancel?: () => void;
  /** The environment is open: the host can go away. */
  onClose?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { activateEnvironment } = useEnvironments();
  const navigate = useNavigate();
  const { account } = useAccount();
  const [look, setLook] = useState<Look>({ name: "", description: "", color: ENVIRONMENT_COLORS[0], icon: null, visibility: "private" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (patch: Partial<Look>) => { setLook((current) => ({ ...current, ...patch })); onDirtyChange?.(true); };
  const named = Boolean(look.name.trim());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !named) return;
    setSaving(true);
    setError(null);
    // Only a platform administrator opens this server itself (files, monitoring) to an environment.
    const available = account?.isAdmin ? environmentApps : environmentApps.filter((app) => !SERVER_APPS.includes(app.id));
    const uninstalledApps = setupUninstalledApps(available);
    try {
      const environment = await createEnvironment({
        ...look, name: look.name.trim(), description: look.description.trim(), uninstalledApps, groups: [startGroup(look.visibility)],
      });
      onClose?.();
      activateEnvironment(environment);
      // The routes still follow the apps of the environment being left: without this, an app missing there could not open.
      announceAppPreferences({ appEnabledById: Object.fromEntries(uninstalledApps.map((id) => [id, false])) }, environment.id);
      navigate(setupHomePath(available), { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Please try again.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col text-white">
      <ScrollArea label="New environment" className="flex-1" contentClassName="space-y-5 p-5 sm:p-6">
        <header>
          <h2 className="text-lg font-semibold tracking-tight">New environment</h2>
          <p className="mt-1 max-w-prose text-xs leading-relaxed text-gray-400">
            It keeps its own apps, members and data, apart from your other environments. You can set those up later in Settings.
          </p>
        </header>
        <label className="block">
          <span className={labelClass}>Name</span>
          <input autoFocus required maxLength={60} value={look.name} placeholder="Family, My company, Demo…" className={fieldClass}
            onChange={(event) => change({ name: event.target.value })} />
        </label>
        <label className="block">
          <span className={labelClass}>Description <span className="font-normal text-gray-500">(optional)</span></span>
          <textarea rows={2} maxLength={500} value={look.description} placeholder="What it is for" className={`${fieldClass} resize-none`}
            onChange={(event) => change({ description: event.target.value })} />
        </label>
        <ColorField value={look.color} onChange={(color) => change({ color })} />
        <IconField name={look.name} color={look.color} value={look.icon} onChange={(icon) => change({ icon })} />
        <VisibilityField value={look.visibility} onChange={(visibility) => change({ visibility })} />
        {error ? <Alert tone="danger" title="The environment could not be created">{error}</Alert> : null}
      </ScrollArea>

      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-white/10 px-5 py-3 sm:px-6">
        {onCancel ? <Button variant="secondary" disabled={saving} onClick={onCancel}>Cancel</Button> : null}
        <Button type="submit" loading={saving} disabled={!named}>Create environment</Button>
      </footer>
    </form>
  );
}

const PANEL = "flex h-[min(45rem,calc(100dvh-2rem))] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-white/15 bg-black shadow-2xl";

/** The setup above the current page. Once something is typed, only Cancel closes it: a stray click must not lose it. */
export function EnvironmentSetupDialog({ onClose }: { onClose: () => void }) {
  const [dirty, setDirty] = useState(false);
  return (
    <Dialog open onClose={() => { if (!dirty) onClose(); }} className="relative z-[1100]">
      <div className="fixed inset-0 bg-black/80" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <DialogPanel className={PANEL}>
          <DialogTitle className="sr-only">New environment</DialogTitle>
          <EnvironmentSetup onCancel={onClose} onClose={onClose} onDirtyChange={setDirty} />
        </DialogPanel>
      </div>
    </Dialog>
  );
}

/** The same setup as a page, for an account without any environment. */
export function EnvironmentSetupPanel({ onCancel }: { onCancel?: () => void }) {
  return <div className={PANEL}><EnvironmentSetup onCancel={onCancel} /></div>;
}
