import { apps, type AppDefinition } from "../../apps/index";
import type { Environment } from "../../api/environments";

/** Applications an environment can enable, in their default order. */
export const environmentApps: AppDefinition[] = apps.filter((app) => !app.isInternal);

/** Enabled applications of an environment, following its configured order (`null` keeps every app, default order). */
export function orderedEnvironmentApps(environment: Pick<Environment, "apps"> | null): AppDefinition[] {
  if (!environment || environment.apps === null) return environmentApps;
  const byId = new Map(environmentApps.map((app) => [app.id, app]));
  return environment.apps.flatMap((id) => byId.get(id) ?? []);
}

/** Landing route of an environment: its first application. Who manages one that shows every app lands on the settings. */
export function environmentHomePath(environment: Pick<Environment, "apps" | "canManage"> | null, isInstalled: (appId: string) => boolean = () => true): string {
  if (!environment || (environment.apps === null && environment.canManage)) return "/settings";
  const first = orderedEnvironmentApps(environment).find((app) => app.to !== "/" && app.showInSideDock && isInstalled(app.id));
  return first?.to ?? "/settings";
}
