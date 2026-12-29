import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { HiOutlineAdjustmentsHorizontal, HiOutlineArrowDownTray, HiOutlineEye, HiOutlineEyeSlash, HiOutlinePlay, HiOutlinePlus, HiOutlineSparkles, HiOutlineSquares2X2, HiOutlineTrash, HiOutlineWrenchScrewdriver } from "react-icons/hi2";
import { apps, type AppDefinition } from "../../apps";
import { getPreferences, patchPreferences, type PreferencesResponse } from "../../api/settings";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import Alert from "../../ui/Alert";
import AppToolbar from "../../ui/AppToolbar";
import Badge from "../../ui/Badge";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import { ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import EmptyState from "../../ui/EmptyState";
import Modal from "../../ui/Modal";
import SearchBar from "../../ui/SearchBar";
import ScrollArea from "../../ui/ScrollArea";
import Skeleton from "../../ui/Skeleton";
import { useToaster } from "../../ui/toaster-context";
import { useEnvironments } from "../environments/context";
import { getAppSettingsSectionKey } from "../settings/registry";
import { useSettingsAccess } from "../settings/useSettingsAccess";
import { isNativeApp } from "./native";
import {
  APP_ENABLED_PREF_KEY,
  APP_VISIBILITY_PREF_KEY,
  announceAppPreferences,
  getAppEnabledMap,
  getAppVisibilityMap,
  isAppEnabled,
  isAppVisible,
} from "./preferences";

type MarketplaceEntry = {
  id: string;
  name: string;
  type: "Application" | "Plugin";
  description: string;
  badge: string;
};

/** Illustrative catalogue: nothing is downloaded, installing one only marks it in this page. */
const marketplaceEntries: MarketplaceEntry[] = [
  { id: "plugin-monitor-plus", name: "Monitor Plus", type: "Plugin", badge: "Observability",
    description: "Advanced health probes and service-level anomaly alerts." },
  { id: "app-workflow-studio", name: "Workflow Studio", type: "Application", badge: "Automation",
    description: "Visual designer for automations, triggers, and scheduled pipelines." },
  { id: "plugin-secrets-vault", name: "Secrets Vault Connector", type: "Plugin", badge: "Security",
    description: "Connect external secret providers and rotate credentials from one panel." },
  { id: "app-usage-insights", name: "Usage Insights", type: "Application", badge: "Analytics",
    description: "Team-level usage trends, retention reports, and workspace heatmaps." },
];

const allApps = apps.filter((app) => !app.isInternal).sort((a, b) => a.label.localeCompare(b.label));

const matches = (app: AppDefinition, query: string) =>
  !query || `${app.label} ${app.id} ${app.to}`.toLowerCase().includes(query);

function AppIcon({ app, size = "md" }: { app: AppDefinition; size?: "md" | "lg" }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-xl border ${app.color.border} ${app.color.background} ${
      size === "lg" ? "h-11 w-11 [&_svg]:h-5 [&_svg]:w-5" : "h-9 w-9"}`}>
      {app.icon}
    </span>
  );
}

export default function AppsView() {
  useDocumentTitle("APPS - SERVERHUB");
  const navigate = useNavigate();
  const toaster = useToaster();
  const { active: environment, isAppEnabled: isInEnvironment, canSet } = useEnvironments();
  const settingsAccess = useSettingsAccess();
  const setsApps = canSet("apps");
  const [preferences, setPreferences] = useState<PreferencesResponse | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [storeOpen, setStoreOpen] = useState(false);
  const [storeQuery, setStoreQuery] = useState("");
  const [uninstalling, setUninstalling] = useState<AppDefinition | null>(null);
  const [installedPlugins, setInstalledPlugins] = useState<Record<string, boolean>>({});

  const load = async () => {
    setLoadError("");
    try { setPreferences(await getPreferences()); }
    catch (error) { setLoadError(error instanceof Error ? error.message : "Unable to load apps."); }
  };
  useEffect(() => { void load(); }, []);

  const visibilityMap = useMemo(() => getAppVisibilityMap(preferences), [preferences]);
  const enabledMap = useMemo(() => getAppEnabledMap(preferences), [preferences]);
  // An app the environment does not have cannot be used by whoever only looks at the list.
  const listed = setsApps ? allApps : allApps.filter((app) => isInEnvironment(app.id));
  const installed = listed.filter((app) => isAppEnabled(app.id, enabledMap));
  const available = listed.filter((app) => !isAppEnabled(app.id, enabledMap));
  const search = query.trim().toLowerCase();
  const shownInstalled = installed.filter((app) => matches(app, search));
  const hiddenCount = installed.filter((app) => !isAppVisible(app.id, visibilityMap)).length;
  const storeSearch = storeQuery.trim().toLowerCase();
  const shownAvailable = available.filter((app) => matches(app, storeSearch));
  const shownMarketplace = marketplaceEntries.filter((entry) =>
    !storeSearch || `${entry.name} ${entry.type} ${entry.badge} ${entry.description}`.toLowerCase().includes(storeSearch));

  /** Install = enable, uninstall = disable; show/hide only affects the dock. Both are saved for the active environment. */
  const save = async (app: AppDefinition, change: { enabled?: boolean; visible?: boolean }, success: string) => {
    if (!preferences) return;
    setSaving(app.id);
    try {
      const next = await patchPreferences({
        [APP_ENABLED_PREF_KEY]: change.enabled === undefined ? enabledMap : { ...enabledMap, [app.id]: change.enabled },
        [APP_VISIBILITY_PREF_KEY]: change.visible === undefined ? visibilityMap : { ...visibilityMap, [app.id]: change.visible },
      }, environment?.id);
      setPreferences(next);
      announceAppPreferences(next, environment?.id);
      toaster.success(success);
      return true;
    } catch (error) {
      toaster.error(`${app.label} could not be updated`, { description: error instanceof Error ? error.message : undefined });
      return false;
    } finally {
      setSaving(null);
    }
  };

  const install = (app: AppDefinition) => void save(app, { enabled: true, visible: true }, `${app.label} installed`);
  const toggleVisible = (app: AppDefinition) => {
    const visible = !isAppVisible(app.id, visibilityMap);
    void save(app, { visible }, visible ? `${app.label} is shown in the dock` : `${app.label} is hidden from the dock`);
  };
  const confirmUninstall = async () => {
    if (!uninstalling) return;
    if (await save(uninstalling, { enabled: false }, `${uninstalling.label} uninstalled`)) setUninstalling(null);
  };

  /** Native apps are always installed and shown. */
  const changeable = (app: AppDefinition) => setsApps && !isNativeApp(app.id);

  const menuFor = (app: AppDefinition, visible: boolean, settingsKey: string | null): ContextMenuItems => [
    { type: "label", label: app.label },
    { label: "Open", icon: <HiOutlinePlay />, disabled: !isInEnvironment(app.id), onSelect: () => navigate(app.to) },
    ...(settingsKey ? [{ label: "Settings", icon: <HiOutlineAdjustmentsHorizontal />, onSelect: () => navigate(`/settings/${settingsKey}`) }] : []),
    changeable(app) && { label: visible ? "Hide from dock" : "Show in dock", icon: visible ? <HiOutlineEyeSlash /> : <HiOutlineEye />, onSelect: () => toggleVisible(app) },
    changeable(app) && { type: "separator" },
    changeable(app) && { label: "Uninstall", icon: <HiOutlineTrash />, tone: "danger", onSelect: () => setUninstalling(app) },
  ];

  return (
    <div className="flex h-full w-full flex-col bg-black text-white">
      <AppToolbar title="Apps" className="relative z-50 pt-1.5">
        <SearchBar label="Search installed apps" placeholder="Search installed apps..." className="min-w-[200px] flex-1"
          value={query} onChange={(event) => setQuery(event.target.value)} />
        {setsApps && <Button onClick={() => setStoreOpen(true)} disabled={!preferences}><HiOutlinePlus className="h-4 w-4" />Install</Button>}
      </AppToolbar>

      <ScrollArea label="Installed apps" className="relative min-h-0 flex-1">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl" />
          <div className="absolute right-0 top-16 h-72 w-72 rounded-full bg-cyan-500/10 blur-3xl" />
        </div>
        <div className="relative mx-auto w-full max-w-7xl space-y-5 p-5">
          <header>
            <h1 className="text-3xl font-semibold tracking-tight">Installed apps</h1>
            <p className="mt-1 text-sm text-white/60">
              {preferences
                ? `${installed.length} installed${hiddenCount ? ` · ${hiddenCount} hidden from the dock` : ""}${setsApps && available.length ? ` · ${available.length} available to install` : ""}`
                : "Open your apps and adjust their settings."}
            </p>
          </header>

          {loadError && <Alert tone="danger" title="Apps could not be loaded"
            action={<Button size="sm" variant="secondary" onClick={() => void load()}>Retry</Button>}>{loadError}</Alert>}

          {!preferences && !loadError ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => <Skeleton key={index} className="h-36" />)}
            </div>
          ) : preferences && (shownInstalled.length ? (
            <section aria-label="Installed apps" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {shownInstalled.map((app) => {
                const visible = isAppVisible(app.id, visibilityMap);
                const inEnvironment = isInEnvironment(app.id);
                const settingsKey = getAppSettingsSectionKey(app.id, settingsAccess);
                const busy = saving === app.id;
                return (
                  <article key={app.id} aria-busy={busy}
                    className={`flex min-w-0 flex-col rounded-xl border border-white/10 bg-black/40 p-4 transition hover:border-white/20 ${busy ? "opacity-60" : ""}`}>
                    <div className="flex items-start gap-3">
                      <AppIcon app={app} size="lg" />
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-sm font-semibold">{app.label}</h2>
                        <p className="truncate font-mono text-[11px] text-white/40">{app.to}</p>
                      </div>
                      <ContextMenuButton label={`${app.label} actions`} items={menuFor(app, visible, settingsKey)} disabled={busy} />
                    </div>
                    <div className="mt-3 flex min-h-6 flex-wrap gap-1.5">
                      {isNativeApp(app.id) && <Badge className="!py-0.5 !text-[11px]">Native</Badge>}
                      {!visible && <Badge className="!py-0.5 !text-[11px]"><HiOutlineEyeSlash className="h-3 w-3" />Hidden from dock</Badge>}
                      {!inEnvironment && <Badge tone="warning" className="!py-0.5 !text-[11px]">Not in this environment</Badge>}
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <Button size="sm" disabled={!inEnvironment} title={inEnvironment ? `Open ${app.label}` : "Enable it in the environment's applications first"}
                        onClick={() => navigate(app.to)}><HiOutlinePlay className="h-3.5 w-3.5" />Open</Button>
                      {settingsKey && <Button size="sm" variant="secondary" onClick={() => navigate(`/settings/${settingsKey}`)}>
                        <HiOutlineAdjustmentsHorizontal className="h-3.5 w-3.5" />Settings</Button>}
                      {changeable(app) && <button type="button" disabled={busy} onClick={() => toggleVisible(app)}
                        aria-label={visible ? `Hide ${app.label} from the dock` : `Show ${app.label} in the dock`}
                        title={visible ? "Hide from dock" : "Show in dock"}
                        className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-white/50 transition hover:bg-white/10 hover:text-white disabled:opacity-40">
                        {visible ? <HiOutlineEye className="h-4 w-4" /> : <HiOutlineEyeSlash className="h-4 w-4" />}
                      </button>}
                    </div>
                  </article>
                );
              })}
            </section>
          ) : (
            <EmptyState icon={<HiOutlineSquares2X2 className="h-6 w-6" />}
              title={search ? "No installed app matches your search" : "No app installed"}
              description={search ? "Try another name, or install it from the catalogue." : setsApps ? "Install apps from the catalogue to start using them." : "Your group has no app in this environment yet."}
              action={setsApps ? <Button variant="secondary" onClick={() => setStoreOpen(true)}><HiOutlinePlus className="h-4 w-4" />Install apps</Button> : undefined} />
          ))}
        </div>
      </ScrollArea>

      <Modal open={storeOpen} title="Install apps" onClose={() => setStoreOpen(false)}
        headerContent={<SearchBar label="Search the catalogue" placeholder="Search apps and plugins..." className="min-w-[220px] flex-1 sm:max-w-sm"
          value={storeQuery} onChange={(event) => setStoreQuery(event.target.value)} autoFocus />}>
        <section aria-labelledby="available-apps-title" className="space-y-3">
          <div>
            <h3 id="available-apps-title" className="text-sm font-semibold">Available apps</h3>
            <p className="text-xs text-white/50">Apps of this server that are not installed.</p>
          </div>
          {shownAvailable.length ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {shownAvailable.map((app) => (
                <article key={app.id} className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/40 p-3">
                  <AppIcon app={app} />
                  <div className="min-w-0 flex-1">
                    <h4 className="truncate text-sm font-medium">{app.label}</h4>
                    <p className="truncate font-mono text-[11px] text-white/40">{app.to}</p>
                  </div>
                  <Button size="sm" loading={saving === app.id} disabled={!!saving} onClick={() => install(app)}>
                    {saving !== app.id && <HiOutlineArrowDownTray className="h-3.5 w-3.5" />}Install
                  </Button>
                </article>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/50">
              {available.length ? "No available app matches your search." : "Every app of this server is installed."}
            </p>
          )}
        </section>

        <section aria-labelledby="marketplace-title" className="space-y-3 border-t border-white/10 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="marketplace-title" className="text-sm font-semibold">Marketplace</h3>
            <Badge tone="warning" className="!py-0.5 !text-[11px]">Preview</Badge>
            <p className="w-full text-xs text-white/50">Illustrative catalogue: installing marks the entry in this page only, nothing is downloaded.</p>
          </div>
          {shownMarketplace.length ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {shownMarketplace.map((entry) => {
                const isInstalled = Boolean(installedPlugins[entry.id]);
                const Icon = entry.type === "Plugin" ? HiOutlineWrenchScrewdriver : HiOutlineSquares2X2;
                return (
                  <article key={entry.id} className="flex min-w-0 flex-col rounded-xl border border-white/10 bg-black/40 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] ${entry.type === "Plugin"
                        ? "border-violet-500/40 bg-violet-500/15 text-violet-300" : "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"}`}>
                        <Icon className="h-4 w-4" />{entry.type}
                      </span>
                      <span className="text-[10px] uppercase tracking-wide text-emerald-300">{entry.badge}</span>
                    </div>
                    <h4 className="text-sm font-medium">{entry.name}</h4>
                    <p className="mt-1 flex-1 text-xs leading-relaxed text-white/60">{entry.description}</p>
                    <Button size="sm" variant="secondary" className="mt-3 self-start" disabled={isInstalled}
                      onClick={() => setInstalledPlugins((previous) => ({ ...previous, [entry.id]: true }))}>
                      <HiOutlineSparkles className="h-3.5 w-3.5" />{isInstalled ? "Installed" : "Install"}
                    </Button>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/50">No marketplace entry matches your search.</p>
          )}
        </section>
      </Modal>

      <ConfirmDialog open={!!uninstalling} tone="danger" loading={!!uninstalling && saving === uninstalling.id}
        title={`Uninstall ${uninstalling?.label ?? ""}?`}
        description="It disappears from this environment's dock and its pages can no longer be opened there; other environments keep it. Its data is kept: install it again from + Install to get it back."
        confirmLabel="Uninstall" onCancel={() => setUninstalling(null)} onConfirm={() => { void confirmUninstall(); }} />
    </div>
  );
}
