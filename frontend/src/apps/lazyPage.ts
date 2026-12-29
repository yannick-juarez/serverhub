import { createElement, lazy, useState, type ComponentType } from 'react';

type PageModule = { default: ComponentType };

/**
 * Like `React.lazy`, with a `preload`. A page already downloaded renders at once: `lazy` would still show the
 * loading screen first, and React then keeps it up for a few hundred milliseconds.
 */
export function lazyPage(load: () => Promise<PageModule>): { page: ComponentType; preload: () => Promise<PageModule> } {
  let loaded: ComponentType | null = null;
  let pending: Promise<PageModule> | null = null;

  const preload = () => {
    pending ??= load().then(
      (module) => {
        loaded = module.default;
        return module;
      },
      (error) => {
        // Not kept: opening the app tries again.
        pending = null;
        throw error;
      },
    );
    return pending;
  };

  const Lazy = lazy(preload);

  function AppPage() {
    // Chosen once per mount: switching from one to the other would reset the page.
    const [Page] = useState<ComponentType>(() => loaded ?? Lazy);
    return createElement(Page);
  }

  return { page: AppPage, preload };
}
