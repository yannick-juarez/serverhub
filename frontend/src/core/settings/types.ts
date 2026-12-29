import type { ComponentType } from "react";
import type { IconType } from "react-icons";
import type { AppLevel } from "../../api/environments";
import type { AppColor } from "../../apps/types";

/** Who is looking at the settings: sections nobody but others can use are not shown to them. */
export type SettingsAccess = { isPlatformAdmin: boolean; appAccess: (appId: string) => AppLevel };

export type SettingsSectionGroup = "system" | "apps";

/** A setting the Settings search can find. `find` is the text shown in the section next to it
 * (heading, label, legend, column, placeholder or aria-label), used to scroll to it; defaults to `label`. */
export type SettingsParameter = {
  label: string;
  keywords?: string;
  find?: string;
};

export type SettingsSectionDefinition = {
  key: string;
  label: string;
  description: string;
  component: ComponentType;
  icon?: IconType;
  color?: AppColor;
  order?: number;
  group?: SettingsSectionGroup;
  /** Settings shown inside the section, so search finds them and not only the section. */
  parameters?: SettingsParameter[];
  /** Shown to everyone when absent. The server checks the rights again. */
  available?: (access: SettingsAccess) => boolean;
};
