import { useMemo, useState } from "react";
import { HiChevronDown, HiChevronUp, HiBars3, HiMagnifyingGlass, HiOutlineSquares2X2 } from "react-icons/hi2";
import { updateEnvironment, type Environment } from "../../../api/environments";
import { isNativeApp } from "../../applications/native";
import { environmentApps } from "../../environments/apps";
import { useEnvironments } from "../../environments/context";
import { canSet, SERVER_APPS } from "../../environments/permissions";
import ScrollArea from "../../../ui/ScrollArea";
import { useToaster } from "../../../ui/toaster-context";
import EnvironmentSectionHeader from "../EnvironmentSectionHeader";
import { errorMessage, inputClass, primaryButtonClass } from "../environmentSettings";
import type { SettingsSectionDefinition } from "../types";

const EnvironmentApps = ({ environment, onSaved }: { environment: Environment; onSaved: () => Promise<unknown> }) => {
  const possible = useMemo(() => environmentApps.filter((app) => environment.serverAccess || !SERVER_APPS.includes(app.id)), [environment.serverAccess]);
  const allIds = useMemo(() => possible.map((app) => app.id), [possible]);
  const [allEnabled, setAllEnabled] = useState(environment.apps === null);
  const [enabled, setEnabled] = useState<string[]>(environment.apps ?? allIds);
  const [query, setQuery] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const toaster = useToaster();
  const readOnly = !canSet(environment, "apps");

  const ordered = useMemo(() => {
    const byId = new Map(possible.map((app) => [app.id, app]));
    const enabledApps = enabled.flatMap((id) => byId.get(id) ?? []);
    return [...enabledApps, ...possible.filter((app) => !enabled.includes(app.id))];
  }, [enabled, possible]);

  const normalizedQuery = query.trim().toLowerCase();
  const visible = normalizedQuery
    ? ordered.filter((app) => `${app.label} ${app.id} ${app.to}`.toLowerCase().includes(normalizedQuery))
    : ordered;

  // Any manual change curates the list: "all apps" can't keep a custom order or exclusions.
  const curate = (update: (current: string[]) => string[]) => {
    setAllEnabled(false);
    setEnabled(update);
  };

  const toggleAll = (checked: boolean) => {
    setAllEnabled(checked);
    if (checked) setEnabled(allIds);
  };

  const moveTo = (id: string, targetId: string) => {
    curate((current) => {
      const from = current.indexOf(id);
      const to = current.indexOf(targetId);
      if (from < 0 || to < 0 || from === to) return current;
      const next = [...current];
      next.splice(from, 1);
      next.splice(to, 0, id);
      return next;
    });
  };

  const move = (id: string, delta: number) => {
    const target = enabled[enabled.indexOf(id) + delta];
    if (target) moveTo(id, target);
  };

  const endDrag = () => {
    setDraggedId(null);
    setDragOverId(null);
  };

  const save = async () => {
    setSaving(true);
    try {
      await updateEnvironment(environment.id, { apps: allEnabled ? null : enabled });
      await onSaved();
    } catch (cause) {
      toaster.error(errorMessage(cause, "Unable to save changes."));
    } finally {
      setSaving(false);
    }
  };

  const dirty = allEnabled !== (environment.apps === null) || (!allEnabled && JSON.stringify(enabled) !== JSON.stringify(environment.apps));

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-start gap-2 text-sm text-gray-200">
        <input type="checkbox" className="mt-1" checked={allEnabled} disabled={readOnly} onChange={(event) => toggleAll(event.target.checked)} />
        <span>
          All applications
          <span className="block text-xs text-gray-500">Automatically includes future applications. Disabling an application or changing the order sets a custom dock list.</span>
        </span>
      </label>
      <div className="relative">
        <HiMagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          placeholder="Search applications…" className={`${inputClass} pl-9`} />
      </div>
      <ScrollArea label="Available applications" className="max-h-[min(24rem,40vh)] rounded-xl border border-white/10">
      <ul className="divide-y divide-white/5">
        {visible.map((app) => {
          const isEnabled = enabled.includes(app.id);
          const index = enabled.indexOf(app.id);
          const canDrag = isEnabled && !readOnly;
          return (
            <li key={app.id}
              draggable={canDrag}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                setDraggedId(app.id);
              }}
              onDragOver={(event) => {
                if (!draggedId || !isEnabled) return;
                event.preventDefault();
                if (dragOverId !== app.id) setDragOverId(app.id);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (draggedId && isEnabled) moveTo(draggedId, app.id);
                endDrag();
              }}
              onDragEnd={endDrag}
              className={`flex items-center gap-3 px-3 py-2 text-sm transition ${isEnabled ? "text-gray-100" : "text-gray-500"} ${
                draggedId === app.id ? "opacity-40" : ""} ${dragOverId === app.id && draggedId !== app.id ? "bg-white/10" : ""}`}>
              <HiBars3 className={`h-4 w-4 shrink-0 ${canDrag ? "cursor-grab text-gray-400" : "invisible"}`} aria-hidden />
              <input type="checkbox" checked={isEnabled} disabled={readOnly || isNativeApp(app.id)} aria-label={app.label}
                onChange={(event) => curate((current) => event.target.checked ? [...current, app.id] : current.filter((id) => id !== app.id))} />
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-white ${
                isEnabled ? `${app.color.border} ${app.color.background}` : `${app.color.idle.border} ${app.color.idle.background} opacity-60`}`}>
                {app.icon}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{app.label}</span>
                <span className="truncate text-xs text-gray-500">{isNativeApp(app.id) ? "Always included" : app.to}</span>
              </span>
              {canDrag ? (
                <span className="flex gap-1">
                  <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(app.id, -1)} className="rounded p-1 hover:bg-white/10 disabled:opacity-30"><HiChevronUp /></button>
                  <button type="button" aria-label="Move down" disabled={index === enabled.length - 1} onClick={() => move(app.id, 1)} className="rounded p-1 hover:bg-white/10 disabled:opacity-30"><HiChevronDown /></button>
                </span>
              ) : null}
            </li>
          );
        })}
        {visible.length === 0 ? <li className="px-3 py-4 text-center text-sm text-gray-500">No matching applications.</li> : null}
      </ul>
      </ScrollArea>
      {!readOnly ? (
        <div>
          <button type="button" className={primaryButtonClass} disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      ) : null}
      <p className="text-xs text-gray-500">Drag applications to set the dock order. Disabled applications disappear from the dock and their APIs reject requests in this environment.</p>
    </div>
  );
};

const ApplicationsSettingsSection = () => {
  const { active, refresh } = useEnvironments();
  return (
    <>
      <EnvironmentSectionHeader title="Applications" environment={active}
        description="Which applications the current environment has, and their order in the dock." />
      {active ? <EnvironmentApps key={`${active.id}:${active.updatedAt}`} environment={active} onSaved={refresh} /> : null}
    </>
  );
};

export const settingsSection: SettingsSectionDefinition = {
  parameters: [
    { label: "All applications", keywords: "apps enable future" },
    { label: "Environment applications", find: "Available applications", keywords: "apps enable disable dock order" },
  ],
  key: "applications",
  label: "Applications",
  description: "Applications of the environment and dock order",
  component: ApplicationsSettingsSection,
  icon: HiOutlineSquares2X2,
  color: {
    border: "border-violet-500/70",
    background: "bg-violet-500/40",
    hover: { border: "hover:border-violet-400/30", background: "hover:bg-violet-400/30" },
    idle: { border: "border-violet-500/20", background: "bg-violet-500/10" },
  },
  order: 4,
};
