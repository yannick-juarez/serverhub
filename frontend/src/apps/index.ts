import type { ComponentType } from 'react';
import { lazyPage } from './lazyPage';
import type { AppDefinition, AppManifest } from './types';

type AppManifestModule = {
  app: AppManifest;
};

const appManifestModules = import.meta.glob<AppManifestModule>('./*/app.tsx', { eager: true });
const appPageModules = import.meta.glob('./*/page.tsx');

export const apps: AppDefinition[] = Object.values(appManifestModules)
  .map((module) => {
    const manifest = module.app;
    const pagePath = `./${manifest.id}/page.tsx`;
    const pageImporter = appPageModules[pagePath];

    if (!pageImporter) {
      throw new Error(`Missing page module for app '${manifest.id}' at ${pagePath}`);
    }

    return {
      ...manifest,
      ...lazyPage(pageImporter as () => Promise<{ default: ComponentType }>),
    };
  })
  .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));

export type { AppDefinition } from './types';
