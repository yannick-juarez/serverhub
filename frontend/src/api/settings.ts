import { ENVIRONMENT_HEADER } from "../core/environments/active";
import { apiRequest } from "./http";
import { updateSavedDbConnection, type DatabaseConnection, type DatabaseConnectionInput } from "./connections";

export type PreferencesResponse = {
  [key: string]: unknown;
};

export type MeResponse = {
  username: string;
  is_admin: boolean;
};

export type SettingsDbConnection = DatabaseConnection;

export type UpdateCheckResponse = {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseName: string;
  publishedAt: string | null;
  repository: {
    owner: string;
    repo: string;
    source: "preferences" | "environment" | "default";
  };
};

export type UpdateInstallResponse = {
  previousVersion: string;
  currentVersion: string;
  updated: boolean;
  restartRequired: boolean;
  branch: string;
  repositoryRoot: string;
};

export async function getPreferences(): Promise<PreferencesResponse> {
  return apiRequest<PreferencesResponse>("/preferences");
}

/** App and dock preferences belong to an environment: `environmentId`, or the active one. */
export async function patchPreferences(payload: Record<string, unknown>, environmentId?: string): Promise<PreferencesResponse> {
  return apiRequest<PreferencesResponse>("/preferences", {
    method: "PATCH",
    body: payload,
    headers: environmentId ? { [ENVIRONMENT_HEADER]: environmentId } : undefined,
  });
}

export async function getMe(): Promise<MeResponse> {
  return apiRequest<MeResponse>("/auth/me");
}

export async function getDbConnections(): Promise<SettingsDbConnection[]> {
  const data = await apiRequest<{ db?: SettingsDbConnection[] }>("/connections");
  return Array.isArray(data.db) ? data.db : [];
}

export async function updateDbConnection(
  dbId: string,
  payload: Partial<DatabaseConnectionInput>,
): Promise<SettingsDbConnection> {
  return updateSavedDbConnection(dbId, payload);
}

export async function checkPlatformUpdates(): Promise<UpdateCheckResponse> {
  return apiRequest<UpdateCheckResponse>("/updates/check");
}

export async function installPlatformUpdate(): Promise<UpdateInstallResponse> {
  return apiRequest<UpdateInstallResponse>("/updates/install", {
    method: "POST",
  });
}
