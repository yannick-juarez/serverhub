type SetupApp = { id: string; to: string; showInSideDock?: boolean };

/** A new environment has every app but the developers' component catalogue. Apps changes it afterwards. */
const isInstalled = (app: SetupApp) => app.id !== "ui-library";

/** What the server is told: only the differences from "installed and shown". */
export const setupUninstalledApps = (apps: SetupApp[]): string[] => apps.filter((app) => !isInstalled(app)).map((app) => app.id);

/** First page of the new environment: the top app of its dock. "/" only redirects. */
export const setupHomePath = (apps: SetupApp[]): string => apps.find((app) => app.to !== "/" && app.showInSideDock && isInstalled(app))?.to ?? "/settings";
