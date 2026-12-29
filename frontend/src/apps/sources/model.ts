import type { DatabaseConnection, DatabaseConnectionInput, FileProtocol, FileSource, FileSourceInput, LocalFolderSource } from "../../api/connections";
import type { InterfaceFile } from "../../api/upload";
import type { ShopifyStore } from "../../api/shopify";
import type { PrestashopStore } from "../../api/prestashop";
import type { MailAccount } from "../../api/mail";
import type { ApiSource } from "../../api/apis";

export type Category = 'Databases' | 'Productivity' | 'Commerce' | 'Infrastructure' | 'Files & Storage';
export type SourceCategory = Category | 'Web Services' | 'AI Agents';
export type ProviderId = 'postgres' | 'mysql' | 'google' | 'mail' | 'shopify' | 'prestashop' | 'slack' | 'github' | 's3' | 'webhook' | 'git-source' | 'ftp' | 'sftp' | 'ftps';
export type ConnectionStatus = 'connected' | 'attention' | 'paused';
export type ConfigField = { key: string; label: string; placeholder: string; type?: 'number' | 'email' | 'url' };
export type Provider = {
  id: ProviderId; name: string; category: Category; description: string;
  auth: string; capabilities: string[]; fields: ConfigField[]; database?: boolean;
};
export type Connection = {
  id: string; providerId: ProviderId; name: string; description: string;
  status: ConnectionStatus; config: Record<string, string>; scopes: string[];
  ssh: boolean; sshHost: string; sshPort: string; sshUser: string; sshKey: string;
  lastChecked: string | null; issue?: string;
};
export type Activity = { id: string; connectionId: string; name: string; message: string; time: string; tone: 'neutral' | 'success' | 'warning' };

const databaseFields: ConfigField[] = [
  { key: 'host', label: 'Host', placeholder: 'db.example.test' },
  { key: 'port', label: 'Port', placeholder: '5432', type: 'number' },
  { key: 'database', label: 'Database', placeholder: 'platform' },
  { key: 'username', label: 'Username', placeholder: 'readonly' },
];
export const providers: Provider[] = [
  { id: 'postgres', name: 'PostgreSQL', category: 'Databases', description: 'Reusable database connections, with optional SSH tunneling.', auth: 'Database credentials', database: true,
    capabilities: ['Read tables', 'Run queries', 'Write records'], fields: databaseFields },
  { id: 'mysql', name: 'MySQL', category: 'Databases', description: 'Connect your MySQL or MariaDB databases to the platform.', auth: 'Database credentials', database: true,
    capabilities: ['Read tables', 'Run queries', 'Write records'], fields: databaseFields.map((field) => field.key === 'port' ? { ...field, placeholder: '3306' } : field) },
  { id: 'google', name: 'Google Workspace', category: 'Productivity', description: 'One connection for your calendars, mail and documents.', auth: 'OAuth 2.0',
    capabilities: ['Read calendars', 'Create events', 'Read mail', 'Send mail', 'Read Drive files'],
    fields: [{ key: 'account', label: 'Demo account email', placeholder: 'team@example.test', type: 'email' }] },
  { id: 'mail', name: 'Mail account', category: 'Productivity', description: 'Any IMAP / SMTP mailbox: read and reply in Mail, fetch messages in Graph.', auth: 'IMAP and SMTP login',
    capabilities: ['Read mail', 'Send mail', 'Flag and move messages'], fields: [{ key: 'email', label: 'Address', placeholder: 'support@example.test', type: 'email' }] },
  { id: 'shopify', name: 'Shopify', category: 'Commerce', description: 'Orders, customers and products of your stores, in Graph and Orders.', auth: 'Access token, client credentials or OAuth',
    capabilities: ['Read products', 'Read inventory', 'Update inventory', 'Read orders'],
    fields: [{ key: 'store', label: 'Store domain', placeholder: 'demo-store.myshopify.com' }] },
  { id: 'prestashop', name: 'PrestaShop', category: 'Commerce', description: 'Orders, customers and products, straight from the database or through the Webservice.', auth: 'Webservice API',
    capabilities: ['Read products', 'Read inventory', 'Update inventory', 'Read orders'],
    fields: [{ key: 'store', label: 'Demo store URL', placeholder: 'https://demo-store.example.test', type: 'url' }] },
  { id: 'slack', name: 'Slack', category: 'Productivity', description: 'Connect channels and send updates to your team.', auth: 'OAuth 2.0',
    capabilities: ['Read channels', 'Send messages'], fields: [{ key: 'workspace', label: 'Workspace', placeholder: 'Demo team' }] },
  { id: 'github', name: 'GitHub', category: 'Infrastructure', description: 'Link repositories, issues and development workflows.', auth: 'GitHub App',
    capabilities: ['Read repositories', 'Read issues', 'Create issues'], fields: [{ key: 'organization', label: 'Organization', placeholder: 'demo-organization' }] },
  { id: 's3', name: 'S3 storage', category: 'Infrastructure', description: 'Connect object storage for files, exports and archives.', auth: 'Access key reference',
    capabilities: ['Read objects', 'Upload objects'], fields: [
      { key: 'bucket', label: 'Bucket', placeholder: 'demo-assets' }, { key: 'region', label: 'Region', placeholder: 'eu-west-3' },
    ] },
  { id: 'webhook', name: 'Webhook', category: 'Infrastructure', description: 'Send platform events to an external HTTP endpoint.', auth: 'Signing key reference',
    capabilities: ['Send events'], fields: [{ key: 'url', label: 'Endpoint URL', placeholder: 'https://example.test/webhooks', type: 'url' }] },
  { id: 'git-source', name: 'Git Source', category: 'Files & Storage', description: 'Connect to a Git repository and access files from a branch.', auth: 'Repository access',
    capabilities: ['Read repository', 'Read files'], fields: [
      { key: 'repository', label: 'Repository URL', placeholder: 'https://example.test/team/repository.git' },
      { key: 'branch', label: 'Branch', placeholder: 'main' },
    ] },
  { id: 'sftp', name: 'SFTP', category: 'Files & Storage', description: 'Files of a server over SSH, with a password or a key. Browse and edit them in Files.', auth: 'Password or private key',
    capabilities: ['Read files', 'Write files'], fields: [] },
  { id: 'ftps', name: 'FTPS', category: 'Files & Storage', description: 'Files of a server over FTP encrypted with TLS. Browse and edit them in Files.', auth: 'FTP account over TLS',
    capabilities: ['Read files', 'Write files'], fields: [] },
  { id: 'ftp', name: 'FTP', category: 'Files & Storage', description: 'Files of a server over FTP, without encryption: for servers that offer nothing else.', auth: 'FTP account',
    capabilities: ['Read files', 'Write files'], fields: [] },
];
export const categories: Category[] = ['Databases', 'Productivity', 'Commerce', 'Infrastructure', 'Files & Storage'];
export const statusLabels: Record<ConnectionStatus, string> = { connected: 'Connected', attention: 'Needs attention', paused: 'Paused' };
export const statusTones = { connected: 'success', attention: 'warning', paused: 'neutral' } as const;

export function getProvider(id: ProviderId): Provider {
  const provider = providers.find((item) => item.id === id);
  if (!provider) throw new Error(`Unknown connector provider: ${id}`);
  return provider;
}

export function newConnection(providerId: ProviderId): Connection {
  const provider = getProvider(providerId);
  return {
    id: '', providerId, name: '', description: '', status: 'connected',
    config: Object.fromEntries(provider.fields.map((field) => [field.key, field.key === 'port' ? field.placeholder : ''])),
    scopes: [provider.capabilities[0]], ssh: false, sshHost: '', sshPort: '22', sshUser: '', sshKey: '',
    lastChecked: null,
  };
}

export function validateConnection(connection: Connection): string | null {
  const provider = getProvider(connection.providerId);
  if (!connection.name.trim()) return 'Give this connection a name.';
  for (const field of provider.fields) {
    const value = connection.config[field.key]?.trim() ?? '';
    if (!value) return `${field.label} is required.`;
    if (field.type === 'number' && !validPort(value)) return `${field.label} must be a whole number between 1 and 65535.`;
    if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Enter a valid demo account email.';
    if (field.type === 'url') {
      try {
        if (!['http:', 'https:'].includes(new URL(value).protocol)) return 'Use an HTTP or HTTPS endpoint.';
      } catch { return 'Enter a valid endpoint URL.'; }
    }
  }
  if (connection.providerId === 'shopify' && !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(connection.config.store.trim())) return 'Use a store domain such as demo-store.myshopify.com.';
  if (connection.scopes.length === 0) return 'Select at least one capability.';
  if (connection.scopes.some((scope) => !provider.capabilities.includes(scope))) return 'Select only capabilities supported by this provider.';
  if (connection.ssh) {
    if (!provider.database) return 'SSH tunnels are available only for databases.';
    if (![connection.sshHost, connection.sshUser, connection.sshKey].every((value) => value.trim())) return 'Fill in the SSH host, username and demo key reference.';
    if (!validPort(connection.sshPort)) return 'SSH port must be a whole number between 1 and 65535.';
  }
  return null;
}

function validPort(value: string): boolean {
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;
}

export function filterConnections(connections: Connection[], query: string, category: Category | 'all', status: ConnectionStatus | 'all'): Connection[] {
  const search = query.trim().toLowerCase();
  return connections.filter((connection) => {
    const provider = getProvider(connection.providerId);
    return (category === 'all' || provider.category === category)
      && (status === 'all' || connection.status === status)
      && [connection.name, connection.description, provider.name, ...Object.values(connection.config)].join(' ').toLowerCase().includes(search);
  });
}

export const categoryAnchor = (name: SourceCategory) => `source-category-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export type ConnectionGroup = {
  name: SourceCategory;
  demos: Connection[];
  databases: DatabaseConnection[];
  files: InterfaceFile[];
  folders: LocalFolderSource[];
  fileSources?: FileSource[];
  shopify: ShopifyStore[];
  prestashop: PrestashopStore[];
  mail: MailAccount[];
  apis?: ApiSource[];
};

export function groupConnections(order: readonly SourceCategory[], sources: {
  demos: Connection[]; databases: DatabaseConnection[]; files: InterfaceFile[]; folders?: LocalFolderSource[]; fileSources?: FileSource[]; shopify?: ShopifyStore[]; prestashop?: PrestashopStore[]; mail?: MailAccount[]; apis?: ApiSource[];
}, query: string): ConnectionGroup[] {
  const search = query.trim().toLowerCase();
  const matches = (values: string[]) => values.join(" ").toLowerCase().includes(search);
  return order.map((name): ConnectionGroup => ({
    name,
    demos: sources.demos.filter((connection) => {
      const provider = getProvider(connection.providerId);
      return provider.category === name && matches([name, connection.name, provider.name, connection.description, ...Object.values(connection.config)]);
    }),
    databases: name === 'Databases' ? sources.databases.filter((connection) => matches([
      name, connection.name, connection.engine === 'mysql' ? 'MySQL MariaDB' : 'PostgreSQL',
      connection.host, connection.username, connection.default_database,
    ])) : [],
    files: name === 'Files & Storage' ? sources.files.filter((file) => matches([name, file.name, file.destination])) : [],
    folders: name === 'Files & Storage' ? (sources.folders ?? []).filter((folder) => matches([name, 'Local folder', folder.name, folder.path, folder.description])) : [],
    ...(name === 'Files & Storage' ? { fileSources: (sources.fileSources ?? []).filter((source) => matches([name, source.protocol, source.name, source.host, source.username, source.path])) } : {}),
    shopify: name === 'Commerce' ? (sources.shopify ?? []).filter((store) => matches([name, 'Shopify', store.name, store.shop, store.shopInfo?.name ?? ''])) : [],
    prestashop: name === 'Commerce' ? (sources.prestashop ?? []).filter((store) => matches([name, 'PrestaShop', store.name, store.url, store.shopInfo?.name ?? ''])) : [],
    mail: name === 'Productivity' ? (sources.mail ?? []).filter((account) => matches([name, 'Mail IMAP SMTP', account.name, account.email, account.imap.host])) : [],
    ...(name === 'Web Services' ? { apis: (sources.apis ?? []).filter((api) => matches([name, 'REST API', api.name, api.baseUrl])) } : {}),
  })).filter((group) => group.demos.length + group.databases.length + group.files.length + group.folders.length + (group.fileSources?.length ?? 0) + group.shopify.length + group.prestashop.length + group.mail.length + (group.apis?.length ?? 0) > 0);
}

export function operationalDatabaseEngine(providerId: string): "mysql" | "postgresql" | null {
  return providerId === "postgres" ? "postgresql" : providerId === "mysql" ? "mysql" : null;
}

export type DatabaseDraft = {
  name: string; host: string; port: string; username: string; password: string; database: string;
  tls: "disabled" | "verify"; ca: string; useSsh: boolean; sshHost: string; sshPort: string;
  sshUser: string; fingerprint: string; auth: "password" | "key"; sshPassword: string;
  privateKey: string; passphrase: string; clearPassword: boolean; clearPassphrase: boolean;
};

export function databaseDraft(engine: DatabaseConnectionInput["engine"], initial?: DatabaseConnection): DatabaseDraft {
  return {
    name: initial?.name ?? "", host: initial?.host ?? "", port: String(initial?.port ?? (engine === "mysql" ? 3306 : 5432)),
    username: initial?.username ?? "", password: "", database: initial?.default_database ?? "",
    tls: initial?.tls ?? "verify", ca: initial?.ca ?? "", useSsh: Boolean(initial?.ssh),
    sshHost: initial?.ssh?.host ?? "", sshPort: String(initial?.ssh?.port ?? 22),
    sshUser: initial?.ssh?.username ?? "", fingerprint: initial?.ssh?.hostFingerprint ?? "",
    auth: initial?.ssh?.hasPrivateKey ? "key" : "password", sshPassword: "", privateKey: "", passphrase: "",
    clearPassword: false, clearPassphrase: false,
  };
}

export function databasePayload(draft: DatabaseDraft, engine: DatabaseConnectionInput["engine"], editing: boolean): DatabaseConnectionInput {
  return {
    name: draft.name.trim(), engine, host: draft.host.trim(), port: Number(draft.port),
    username: draft.username.trim(), default_database: draft.database.trim(), tls: draft.tls, ca: draft.ca,
    ...(draft.clearPassword ? { password: "" } : draft.password || !editing ? { password: draft.password } : {}),
    ssh: draft.useSsh ? {
      host: draft.sshHost.trim(), port: Number(draft.sshPort), username: draft.sshUser.trim(),
      hostFingerprint: draft.fingerprint.trim(),
      ...(draft.auth === "password"
        ? { privateKey: "", passphrase: "", ...(draft.sshPassword || !editing ? { password: draft.sshPassword } : {}) }
        : { password: "", ...(draft.privateKey || !editing ? { privateKey: draft.privateKey } : {}),
          ...(draft.clearPassphrase ? { passphrase: "" } : draft.passphrase ? { passphrase: draft.passphrase } : {}) }),
    } : null,
  };
}

export const FILE_PROTOCOLS: Record<FileProtocol, string> = { sftp: "SFTP", ftps: "FTPS", ftp: "FTP" };
export const isFileProtocol = (id: string | null | undefined): id is FileProtocol => id === "ftp" || id === "ftps" || id === "sftp";
export const defaultFilePort = (protocol: FileProtocol, implicit: boolean): number => protocol === "sftp" ? 22 : protocol === "ftps" && implicit ? 990 : 21;

export type FileSourceDraft = {
  name: string; protocol: FileProtocol; host: string; port: string; username: string; path: string;
  auth: "password" | "key"; password: string; privateKey: string; passphrase: string; clearPassphrase: boolean;
  implicit: boolean; verifyCertificate: boolean; ca: string; hostFingerprint: string;
};

export function fileSourceDraft(protocol: FileProtocol, initial?: FileSource): FileSourceDraft {
  return {
    name: initial?.name ?? "", protocol: initial?.protocol ?? protocol, host: initial?.host ?? "",
    port: String(initial?.port ?? defaultFilePort(protocol, false)), username: initial?.username ?? "", path: initial?.path ?? "",
    auth: initial?.hasPrivateKey ? "key" : "password", password: "", privateKey: "", passphrase: "", clearPassphrase: false,
    implicit: initial?.implicit ?? false, verifyCertificate: initial?.verifyCertificate ?? true, ca: initial?.ca ?? "",
    hostFingerprint: initial?.hostFingerprint ?? "",
  };
}

/** Another protocol or TLS mode: the port follows, unless it was changed by hand. */
export function withFileProtocol(draft: FileSourceDraft, patch: Partial<Pick<FileSourceDraft, "protocol" | "implicit">>): FileSourceDraft {
  const next = { ...draft, ...patch };
  const untouched = draft.port === String(defaultFilePort(draft.protocol, draft.implicit));
  return untouched ? { ...next, port: String(defaultFilePort(next.protocol, next.implicit)) } : next;
}

/** An address pasted whole, such as sftp://user@files.example.com:2222/exports, fills the fields it names. */
export function readFileAddress(draft: FileSourceDraft, text: string): FileSourceDraft | null {
  if (!/^(ftps?|ftpes|sftp):\/\//i.test(text.trim())) return null;
  let url: URL;
  // Only http(s) URLs are parsed in full by every browser.
  try { url = new URL(text.trim().replace(/^[a-z]+:/i, "http:")); } catch { return null; }
  const scheme = text.trim().split(":")[0].toLowerCase();
  const protocol: FileProtocol = scheme === "ftpes" ? "ftps" : scheme as FileProtocol;
  const next = withFileProtocol(draft, { protocol });
  const decode = (value: string) => { try { return decodeURIComponent(value); } catch { return value; } };
  // The http parser drops an explicit port 80.
  const port = /^[a-z]+:\/\/[^/]*:(\d+)(?:\/|$)/i.exec(text.trim())?.[1];
  return { ...next, host: url.hostname.replace(/^\[|\]$/g, ""), ...(port ? { port } : {}), ...(url.username ? { username: decode(url.username) } : {}),
    ...(url.password ? { password: decode(url.password), auth: "password" as const } : {}), ...(url.pathname.length > 1 ? { path: decode(url.pathname) } : {}) };
}

export function fileSourcePayload(draft: FileSourceDraft, editing: boolean): FileSourceInput {
  const byKey = draft.protocol === "sftp" && draft.auth === "key";
  return {
    name: draft.name.trim() || draft.host.trim(), protocol: draft.protocol, host: draft.host.trim(), port: Number(draft.port), username: draft.username.trim(), path: draft.path.trim(),
    ...(draft.protocol === "ftps" ? { implicit: draft.implicit, verifyCertificate: draft.verifyCertificate, ca: draft.ca } : {}),
    ...(draft.protocol === "sftp" ? { hostFingerprint: draft.hostFingerprint.trim() } : {}),
    // Secrets left empty keep the saved ones; those of the other way to log in are dropped.
    ...(byKey
      ? { password: "", ...(draft.privateKey || !editing ? { privateKey: draft.privateKey } : {}),
        ...(draft.clearPassphrase ? { passphrase: "" } : draft.passphrase || !editing ? { passphrase: draft.passphrase } : {}) }
      : { ...(draft.password || !editing ? { password: draft.password } : {}), ...(draft.protocol === "sftp" ? { privateKey: "", passphrase: "" } : {}) }),
  };
}
