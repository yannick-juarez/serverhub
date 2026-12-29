import { ComponentType, ReactNode } from 'react';
import { MenuConfig } from '../menus/MenuConfig';

export type AppColor = {
  border: string;
  background: string;
  hover: { border: string; background: string };
  idle: { border: string; background: string };
};

export interface AppManifest {
  id: string;
  to: string;
  routes?: string[];
  icon: ReactNode;
  label: string;
  title: string;
  /** One short line on what the app is for, shown when choosing the apps of an environment. */
  description?: string;
  menus?: MenuConfig[];
  color: AppColor;
  isInternal?: boolean;
  /**
   * Built into the shell, like the Desktop and Apps: no header, never disabled by an environment, and reached from its
   * own entry at the top or (`isBottomItem`) the bottom of the dock rather than from the app list. Implies `isInternal`.
   */
  native?: boolean;
  showInFooter?: boolean;
  showInSideDock?: boolean;
  isBottomItem?: boolean;
  requiresAuth?: boolean;
  order?: number;
  /** Too large to download in the background: only when a link to it is hovered or opened. */
  heavy?: boolean;
}

export interface AppDefinition extends AppManifest {
  page: ComponentType;
  /** Downloads the page's code ahead of its display. */
  preload: () => Promise<unknown>;
}
