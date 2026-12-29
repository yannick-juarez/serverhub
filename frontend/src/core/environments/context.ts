import { createContext, useContext } from "react";
import type { AppLevel, Environment, SettingsArea } from "../../api/environments";

export type EnvironmentStatus = "idle" | "loading" | "ready" | "error";

export type EnvironmentContextValue = {
  status: EnvironmentStatus;
  error: string | null;
  environments: Environment[];
  /** Active environment; every scoped API call is sent with its id. */
  active: Environment | null;
  refresh: () => Promise<Environment[]>;
  /** Switches context and remounts the active route without reloading the page. */
  switchEnvironment: (id: string) => void;
  /** Activates a freshly created or selected environment without reloading the page. */
  activateEnvironment: (environment: Environment) => void;
  /** The app exists in the active environment and the user may open it. */
  isAppEnabled: (appId: string) => boolean;
  appAccess: (appId: string) => AppLevel;
  /** The user may change this part of the active environment's settings. */
  canSet: (area: SettingsArea) => boolean;
};

export const EnvironmentContext = createContext<EnvironmentContextValue | null>(null);

export function useEnvironments(): EnvironmentContextValue {
  const value = useContext(EnvironmentContext);
  if (!value) throw new Error("useEnvironments must be used inside <EnvironmentProvider>.");
  return value;
}
