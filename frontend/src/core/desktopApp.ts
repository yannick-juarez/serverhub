/** What the desktop app offers to the page (desktop/src/page-preload.ts). Older versions of the app lack the optional ones. */
export type DesktopBridge = {
  focus: () => void;
  notified: () => void;
  /** Whether this build of the app can use passkeys: see PASSKEYS in desktop/src/page-preload.ts. */
  passkeys?: boolean;
  openInBrowser?: (path: string) => void;
  /** Absent in the windows opened by the page: they have no title bar of their own. */
  setBanner?: (banner: { label: string; background: string; foreground: string } | null) => void;
};

/** Undefined in a browser. */
export const desktopApp = typeof window === "undefined" ? undefined : (window as { polarstarDesktop?: DesktopBridge }).polarstarDesktop;
