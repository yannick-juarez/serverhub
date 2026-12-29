import { apiRequest } from "./http";

export type SshTunnelInput = {
  host: string; port: number; username: string; hostFingerprint: string;
  password?: string; privateKey?: string; passphrase?: string;
};
export type DatabaseConnectionInput = {
  name: string; engine: "mysql" | "postgresql"; host: string; port: number; username: string;
  password?: string; default_database: string; tls: "disabled" | "verify"; ca?: string; ssh?: SshTunnelInput | null;
};
export type DatabaseConnection = {
  db_id: string | null;
  name: string;
  engine: "mysql" | "postgresql";
  host: string;
  port: number;
  username: string;
  default_database: string;
  created_at?: string;
  updated_at?: string;
  environment_id?: string;
  tls?: "disabled" | "verify";
  ca?: string;
  hasPassword?: boolean;
  ssh?: (Omit<SshTunnelInput, "password" | "privateKey" | "passphrase"> & {
    hasPassword: boolean; hasPrivateKey: boolean; hasPassphrase: boolean;
  }) | null;
  lastCheck?: { at: string; success: boolean; error: string | null } | null;
};

export const createDbConnection = (body: DatabaseConnectionInput): Promise<DatabaseConnection> =>
  apiRequest("/connections/db", { method: "POST", body });
export const updateSavedDbConnection = (id: string, body: Partial<DatabaseConnectionInput>): Promise<DatabaseConnection> =>
  apiRequest(`/connections/db/${encodeURIComponent(id)}`, { method: "PATCH", body });
export const deleteDbConnection = (id: string): Promise<void> =>
  apiRequest(`/connections/db/${encodeURIComponent(id)}`, { method: "DELETE" });
export const testDbConnection = (id?: string | null, body?: DatabaseConnectionInput): Promise<{ reachable: boolean; durationMs: number }> =>
  apiRequest(id ? `/connections/db/${encodeURIComponent(id)}/test` : "/connections/db/test", { method: "POST", body: body ?? {} });

export type SSHConnection = {
  ssh_id: string | null;
  name: string;
  host?: string;
  port?: number;
  username?: string;
};

export type Connection = DatabaseConnection | SSHConnection;

/** Saved connection whose credentials the server can no longer decrypt: it can only be removed. */
export type UnreadableDatabaseConnection = { db_id: string; created_at: string; updated_at: string };

export type ConnectionsResponse = {
  db: DatabaseConnection[];
  ssh: SSHConnection[];
  unreadable?: UnreadableDatabaseConnection[];
};

export async function fetchConnections(): Promise<ConnectionsResponse> {
  const raw = await apiRequest<Partial<ConnectionsResponse> | { data?: Partial<ConnectionsResponse> }>("/connections");

  const candidate = (
    raw && typeof raw === "object" && "data" in raw && raw.data && typeof raw.data === "object"
      ? raw.data
      : raw
  ) as Partial<ConnectionsResponse> | undefined;

  return {
    db: Array.isArray(candidate?.db) ? candidate.db : [],
    ssh: Array.isArray(candidate?.ssh) ? candidate.ssh : [],
    unreadable: Array.isArray(candidate?.unreadable) ? candidate.unreadable : [],
  };
}

/** A folder of the server registered as a data source by a platform administrator, read by Graph. */
export type LocalFolderSource = { id: string; name: string; path: string; description: string; created_at: string; updated_at: string };
export type LocalFolderInput = { name: string; path: string; description?: string };
export const fetchLocalFolders = (): Promise<LocalFolderSource[]> => apiRequest("/connections/local");
export const createLocalFolder = (body: LocalFolderInput): Promise<LocalFolderSource> =>
  apiRequest("/connections/local", { method: "POST", body });
export const updateLocalFolder = (id: string, body: Partial<LocalFolderInput>): Promise<LocalFolderSource> =>
  apiRequest(`/connections/local/${encodeURIComponent(id)}`, { method: "PATCH", body });
export const deleteLocalFolder = (id: string): Promise<void> =>
  apiRequest(`/connections/local/${encodeURIComponent(id)}`, { method: "DELETE" });
export const testLocalFolder = (id?: string | null, body?: LocalFolderInput): Promise<{ path: string; entries: number }> =>
  apiRequest(id ? `/connections/local/${encodeURIComponent(id)}/test` : "/connections/local/test", { method: "POST", body: body ?? {} });

export type FileProtocol = "ftp" | "ftps" | "sftp";
/** A remote file server, opened in Files. Its secrets are never sent back. */
export type FileSource = {
  id: string; name: string; protocol: FileProtocol; host: string; port: number; username: string;
  /** Folder Files opens; empty for the one the account logs into. */
  path: string;
  implicit: boolean; verifyCertificate: boolean; ca: string; hostFingerprint: string;
  hasPassword: boolean; hasPrivateKey: boolean; hasPassphrase: boolean;
  createdAt: string; updatedAt: string;
  lastCheck: { at: string; success: boolean; error: string | null } | null;
};
/** While editing, secrets left out keep the saved ones; empty ones clear them. */
export type FileSourceInput = Pick<FileSource, "name" | "protocol" | "host" | "port" | "username" | "path"> & {
  implicit?: boolean; verifyCertificate?: boolean; ca?: string; hostFingerprint?: string;
  password?: string; privateKey?: string; passphrase?: string;
};
export type FileSourceCheck = { folder: string; entries: number; durationMs: number };
/** `unreadable`: sources whose credentials the server can no longer decrypt; they can only be removed. */
export type FileSourcesResponse = { sources: FileSource[]; unreadable: { id: string; createdAt: string; updatedAt: string }[] };
const fileSourcePath = (id: string) => `/connections/files/${encodeURIComponent(id)}`;
export const fetchFileSources = (): Promise<FileSourcesResponse> => apiRequest("/connections/files");
export const createFileSource = (body: FileSourceInput): Promise<FileSource> => apiRequest("/connections/files", { method: "POST", body });
export const updateFileSource = (id: string, body: Partial<FileSourceInput>): Promise<FileSource> => apiRequest(fileSourcePath(id), { method: "PATCH", body });
export const deleteFileSource = (id: string): Promise<void> => apiRequest(fileSourcePath(id), { method: "DELETE" });
export const testFileSource = (id?: string | null, body?: FileSourceInput): Promise<FileSourceCheck> =>
  apiRequest(id ? `${fileSourcePath(id)}/test` : "/connections/files/test", { method: "POST", body: body ?? {} });
/** The host key an SFTP server presents, to compare before trusting it. */
export const readFileSourceHostKey = (host: string, port: number): Promise<{ fingerprint: string }> =>
  apiRequest("/connections/files/host-key", { method: "POST", body: { host, port } });
