import { settingsSection as accountSettingsSection } from "./sections/account";
import { settingsSection as bannersSettingsSection } from "./sections/banners";
import { settingsSection as environmentSettingsSection } from "./sections/environment";
import { settingsSection as usersSettingsSection } from "./sections/users";
import { settingsSection as applicationsSettingsSection } from "./sections/applications";
import { settingsSection as leadsSettingsSection } from "./sections/leads";
import { settingsSection as updatesSettingsSection } from "./sections/updates";
import { settingsSection as displaySettingsSection } from "./sections/display";
import { settingsSection as copilotSettingsSection } from "./sections/copilot";
import type { SettingsAccess, SettingsSectionDefinition } from "./types";

type SettingsModule = {
  settingsSection?: SettingsSectionDefinition;
};

const appSettingsModules = import.meta.glob<SettingsModule>("../../apps/*/settings.tsx", {
  eager: true,
});

const isShown = (section: SettingsSectionDefinition, access: SettingsAccess): boolean => section.available?.(access) ?? true;

/** The settings section an app contributes through its apps/<id>/settings.tsx, if there is one the user can open. */
export function getAppSettingsSectionKey(appId: string, access: SettingsAccess): string | null {
  const section = appSettingsModules[`../../apps/${appId}/settings.tsx`]?.settingsSection;
  return section && isShown(section, access) ? section.key : null;
}

export function getSettingsSections(access: SettingsAccess): SettingsSectionDefinition[] {
  const contributed = Object.values(appSettingsModules)
    .map((module) => module.settingsSection)
    .filter((section): section is SettingsSectionDefinition => Boolean(section))
    .map((section) => ({
      ...section,
      group: section.group ?? "apps",
    }));

  const builtInSystemSections: SettingsSectionDefinition[] = [
    accountSettingsSection,
    bannersSettingsSection,
    displaySettingsSection,
    copilotSettingsSection,
    environmentSettingsSection,
    usersSettingsSection,
    applicationsSettingsSection,
    leadsSettingsSection,
    updatesSettingsSection,
  ].map((section) => ({
    ...section,
    group: "system",
  }));

  return [...builtInSystemSections, ...contributed].filter((section) => isShown(section, access)).sort((a, b) => {
    const orderA = a.order ?? 100;
    const orderB = b.order ?? 100;
    if (orderA !== orderB) return orderA - orderB;
    return a.key.localeCompare(b.key);
  });
}