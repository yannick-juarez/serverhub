import type { ReactNode } from "react";
import { LuDownload, LuExternalLink, LuFolder, LuFolderOpen, LuInfo, LuKeyRound, LuPencil, LuPlugZap, LuTable, LuTrash2, LuWorkflow } from "react-icons/lu";
import { TbApi } from "react-icons/tb";
import { useNavigate } from "react-router-dom";
import type { DatabaseConnection, FileSource, LocalFolderSource } from "../../api/connections";
import type { InterfaceFile } from "../../api/upload";
import type { ShopifyStore } from "../../api/shopify";
import { needsShopifyApproval } from "./shopifyApproval";
import type { PrestashopStore } from "../../api/prestashop";
import type { MailAccount } from "../../api/mail";
import type { ApiSource } from "../../api/apis";
import Badge from "../../ui/Badge";
import Button from "../../ui/Button";
import { ContextMenuArea, ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import ProviderIcon from "./ProviderIcon";
import { categoryAnchor, FILE_PROTOCOLS, getProvider, statusLabels, statusTones, type Connection, type ConnectionGroup } from "./model";

/**
 * One saved source: icon, name and subtitle on one line, its actions in a context menu
 * (right click or the ⋯ button), and below only what needs attention.
 */
function SourceCard({ name, subtitle, icon, status, items, primary, selected, onOpen, children }: {
  name: string; subtitle: ReactNode; icon: ReactNode; items: ContextMenuItems;
  /** The card's main action, as a button next to the menu (it stays in the menu too). */
  primary?: { label: string; onClick: () => void; disabled?: boolean };
  status?: { tone: "ok" | "error" | "busy"; label: string };
  selected?: boolean; onOpen?: () => void; children?: ReactNode;
}) {
  const statusDot = status && <span role="img" aria-label={status.label} title={status.label}
    className={`h-1.5 w-1.5 shrink-0 rounded-full ${status.tone === "ok" ? "bg-emerald-400" : status.tone === "error" ? "bg-rose-400" : "animate-pulse bg-sky-300"}`} />;
  return <ContextMenuArea items={items} label={`${name} actions`}
    className={`flex min-w-0 flex-col gap-3 rounded-xl border bg-gradient-to-b from-white/[0.05] to-black/40 p-4 shadow-[0_12px_30px_rgba(0,0,0,0.35)] transition hover:-translate-y-0.5 hover:border-white/25 ${selected ? "border-white/40" : "border-white/10"}`}>
    <article aria-label={name} className="flex min-w-0 items-center gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl has-[>svg]:border has-[>svg]:border-white/10 has-[>svg]:bg-white/5">{icon}</div>
      {onOpen
        ? <button type="button" onClick={onOpen} aria-pressed={selected} aria-label={`View ${name}`}
          className="min-w-0 flex-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50">
          <span className="flex items-center gap-1.5"><span className="truncate text-sm font-semibold">{name}</span>{statusDot}</span>
          <span className="block truncate text-xs text-gray-400">{subtitle}</span>
        </button>
        : <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5"><span className="truncate text-sm font-semibold">{name}</span>{statusDot}</h3>
          <p className="truncate text-xs text-gray-400" title={typeof subtitle === "string" ? subtitle : undefined}>{subtitle}</p>
        </div>}
      {primary && <Button size="sm" className="shrink-0 whitespace-nowrap" disabled={primary.disabled} onClick={primary.onClick}>{primary.label}</Button>}
      <ContextMenuButton items={items} label={`${name} actions`} />
    </article>
    {children}
  </ContextMenuArea>;
}

export default function ConnectionsGrid({ groups, descriptions, selectedId, canManage, pendingId, onSelectDemo, onEditDemo,
  onEditDatabase, onTestDatabase, onDeleteDatabase, onDownloadFile, onEditFolder, onTestFolder, onDeleteFolder, onEditFileSource, onTestFileSource, onDeleteFileSource,
  onEditShopify, onTestShopify, onAuthorizeShopify, onApproveShopify, onDeleteShopify, onEditPrestashop, onTestPrestashop, onDeletePrestashop, onEditMail, onTestMail, onDeleteMail, onEditApi, onTestApi, onDeleteApi }: {
  groups: ConnectionGroup[];
  descriptions: Record<string, string>;
  selectedId: string | null;
  canManage: boolean;
  pendingId: string | null;
  onSelectDemo: (connection: Connection) => void;
  onEditDemo: (connection: Connection) => void;
  onEditDatabase: (connection: DatabaseConnection) => void;
  onTestDatabase: (connection: DatabaseConnection) => void;
  onDeleteDatabase: (connection: DatabaseConnection) => void;
  onDownloadFile: (file: InterfaceFile) => void;
  onEditFolder: (folder: LocalFolderSource) => void;
  onTestFolder: (folder: LocalFolderSource) => void;
  onDeleteFolder: (folder: LocalFolderSource) => void;
  onEditFileSource?: (source: FileSource) => void;
  onTestFileSource?: (source: FileSource) => void;
  onDeleteFileSource?: (source: FileSource) => void;
  onEditShopify?: (store: ShopifyStore) => void;
  onTestShopify?: (store: ShopifyStore) => void;
  onAuthorizeShopify?: (store: ShopifyStore) => void;
  /** The steps to approve the app on Shopify (addresses to set in the app, then the approval). */
  onApproveShopify?: (store: ShopifyStore) => void;
  onDeleteShopify?: (store: ShopifyStore) => void;
  onEditPrestashop?: (store: PrestashopStore) => void;
  onTestPrestashop?: (store: PrestashopStore) => void;
  onDeletePrestashop?: (store: PrestashopStore) => void;
  onEditMail?: (account: MailAccount) => void;
  onTestMail?: (account: MailAccount) => void;
  onDeleteMail?: (account: MailAccount) => void;
  onEditApi?: (api: ApiSource) => void;
  onTestApi?: (api: ApiSource) => void;
  onDeleteApi?: (api: ApiSource) => void;
}) {
  const navigate = useNavigate();
  const busy = !!pendingId;

  return <div className="space-y-8">
    {groups.map((group) => <section key={group.name} id={categoryAnchor(group.name)} aria-label={`${group.name} connections`}>
      <div className="mb-3">
        <h2 className="text-lg font-semibold">{group.name}</h2>
        {descriptions[group.name] && <p className="text-sm text-gray-400">{descriptions[group.name]}</p>}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {group.demos.map((connection) => <SourceCard key={`demo-${connection.id}`} name={connection.name}
          icon={<ProviderIcon id={connection.providerId} small />}
          subtitle={`${getProvider(connection.providerId).name}${connection.ssh ? " · SSH tunnel" : ""} · Demo`}
          selected={selectedId === connection.id} onOpen={() => onSelectDemo(connection)}
          items={[
            { label: "Details", icon: <LuInfo />, onSelect: () => onSelectDemo(connection) },
            { label: "Edit", icon: <LuPencil />, onSelect: () => onEditDemo(connection) },
          ]}>
          {connection.status !== "connected" && <div><Badge tone={statusTones[connection.status]}>{statusLabels[connection.status]}</Badge></div>}
        </SourceCard>)}

        {group.databases.map((connection) => {
          const id = connection.db_id;
          const check = connection.lastCheck;
          const testing = !!id && pendingId === id;
          return <SourceCard key={`db-${id ?? connection.name}`} name={connection.name}
            icon={<ProviderIcon id={connection.engine === "mysql" ? "mysql" : "postgres"} small />}
            subtitle={`${connection.host}:${connection.port}${connection.default_database ? ` / ${connection.default_database}` : ""}${connection.ssh ? " · SSH" : ""}`}
            primary={id ? { label: "Open in Table", onClick: () => navigate(`/table/${encodeURIComponent(id)}`) } : undefined}
            status={testing ? { tone: "busy", label: "Testing…" } : check ? { tone: check.success ? "ok" : "error", label: `${check.success ? "Last test succeeded" : "Last test failed"} · ${new Date(check.at).toLocaleString()}` } : undefined}
            items={[
              !!id && { label: "Open in Table", icon: <LuExternalLink />, onSelect: () => navigate(`/table/${encodeURIComponent(id)}`) },
              canManage && { type: "separator" },
              canManage && { label: "Test connection", icon: <LuPlugZap />, disabled: busy || !id, onSelect: () => onTestDatabase(connection) },
              canManage && { label: "Edit", icon: <LuPencil />, disabled: busy || !id, onSelect: () => onEditDatabase(connection) },
              canManage && { type: "separator" },
              canManage && { label: "Remove", icon: <LuTrash2 />, tone: "danger", disabled: busy || !id, onSelect: () => onDeleteDatabase(connection) },
            ]}>
            {check && !check.success && !testing && <p className="line-clamp-2 break-words text-xs text-rose-300" title={check.error ?? undefined}>{check.error}</p>}
          </SourceCard>;
        })}

        {(group.shopify ?? []).map((store) => {
          const check = store.lastCheck;
          const testing = pendingId === store.id;
          // App not installed, or store outside the app's organization: approving the app on Shopify fixes it.
          const needsAuthorization = !store.authorized || (store.authMode === "client_credentials" && !!check && !check.success && needsShopifyApproval(check.error ?? ""));
          const modeLabel = store.authMode === "token" ? "Access token" : store.authMode === "client_credentials" ? "App credentials" : "Login with Shopify";
          return <SourceCard key={`shopify-${store.id}`} name={store.name}
            icon={<ProviderIcon id="shopify" small />}
            subtitle={`${store.shop || "Store not named yet"} · ${modeLabel}${store.shopInfo ? ` · ${store.shopInfo.currency}` : ""}`}
            primary={needsAuthorization
              ? (canManage && onApproveShopify ? { label: "Approve on Shopify", onClick: () => onApproveShopify(store), disabled: busy } : undefined)
              : { label: "Use in Graph", onClick: () => navigate("/graph") }}
            status={testing ? { tone: "busy", label: "Testing…" } : needsAuthorization ? { tone: "error", label: "Needs your approval on Shopify" }
              : check ? { tone: check.success ? "ok" : "error", label: `${check.success ? "Last test succeeded" : "Last test failed"} · ${new Date(check.at).toLocaleString()}` } : undefined}
            items={[
              { label: "Use in Graph", icon: <LuWorkflow />, disabled: needsAuthorization, onSelect: () => navigate("/graph") },
              canManage && { type: "separator" },
              canManage && onTestShopify && { label: "Test connection", icon: <LuPlugZap />, disabled: busy || needsAuthorization, onSelect: () => onTestShopify(store) },
              canManage && store.authMode !== "token" && onAuthorizeShopify && { label: needsAuthorization ? "Approve on Shopify" : "Approve again (new scopes)", icon: <LuKeyRound />, disabled: busy, onSelect: () => onAuthorizeShopify(store) },
              canManage && onEditShopify && { label: "Edit", icon: <LuPencil />, disabled: busy, onSelect: () => onEditShopify(store) },
              canManage && { type: "separator" },
              canManage && onDeleteShopify && { label: "Remove", icon: <LuTrash2 />, tone: "danger", disabled: busy, onSelect: () => onDeleteShopify(store) },
            ]}>
            {store.shopInfo && <p className="truncate text-xs text-gray-400" title={store.shopInfo.scopes.join(", ")}>{store.shopInfo.name} · {store.shopInfo.domain}{store.shopInfo.scopes.length ? ` · ${store.shopInfo.scopes.length} scopes` : ""}</p>}
            {needsAuthorization && <p className="text-xs text-amber-300">{store.awaitingInstall ? "Waiting for the app to be installed from Shopify." : "The app is not installed on this store yet, or belongs to another organization: approve it on Shopify."}</p>}
            {check && !check.success && !testing && !needsAuthorization && <p className="line-clamp-2 break-words text-xs text-rose-300" title={check.error ?? undefined}>{check.error}</p>}
          </SourceCard>;
        })}

        {(group.mail ?? []).map((account) => {
          const check = account.lastCheck;
          const testing = pendingId === account.id;
          const open = () => navigate(`/mail?account=${encodeURIComponent(account.id)}`);
          return <SourceCard key={`mail-${account.id}`} name={account.name}
            icon={<ProviderIcon id="mail" small />}
            subtitle={account.name === account.email ? account.imap.host : `${account.email} · ${account.imap.host}`}
            primary={{ label: "Open in Mail", onClick: open }}
            status={testing ? { tone: "busy", label: "Testing…" } : check ? { tone: check.success ? "ok" : "error", label: `${check.success ? "Last test succeeded" : "Last test failed"} · ${new Date(check.at).toLocaleString()}` } : undefined}
            items={[
              { label: "Open in Mail", icon: <LuExternalLink />, onSelect: open },
              { label: "Use in Graph", icon: <LuWorkflow />, onSelect: () => navigate("/graph") },
              canManage && { type: "separator" },
              canManage && onTestMail && { label: "Test connection", icon: <LuPlugZap />, disabled: busy, onSelect: () => onTestMail(account) },
              canManage && onEditMail && { label: "Edit", icon: <LuPencil />, disabled: busy, onSelect: () => onEditMail(account) },
              canManage && { type: "separator" },
              canManage && onDeleteMail && { label: "Remove", icon: <LuTrash2 />, tone: "danger", disabled: busy, onSelect: () => onDeleteMail(account) },
            ]}>
            {account.mailboxes.length > 0 && <p className="truncate text-xs text-gray-400">Inbox + {account.mailboxes.length} folder{account.mailboxes.length > 1 ? "s" : ""}</p>}
            {check && !check.success && !testing && <p className="line-clamp-2 break-words text-xs text-rose-300" title={check.error ?? undefined}>{check.error}</p>}
          </SourceCard>;
        })}

        {(group.prestashop ?? []).map((store) => {
          const check = store.lastCheck;
          const testing = pendingId === store.id;
          return <SourceCard key={`prestashop-${store.id}`} name={store.name}
            icon={<ProviderIcon id="prestashop" small />}
            subtitle={`${store.mode === "database" ? "Database" : "Webservice"}${store.shopId ? ` · ${store.shopInfo?.shops?.find((shop) => shop.id === store.shopId)?.name ?? `shop ${store.shopId}`}` : ""}${store.url ? ` · ${store.url.replace(/^https?:\/\//, "")}` : ""}${store.shopInfo?.currency ? ` · ${store.shopInfo.currency}` : ""}`}
            primary={{ label: "Use in Graph", onClick: () => navigate("/graph") }}
            status={testing ? { tone: "busy", label: "Testing…" } : check ? { tone: check.success ? "ok" : "error", label: `${check.success ? "Last test succeeded" : "Last test failed"} · ${new Date(check.at).toLocaleString()}` } : undefined}
            items={[
              { label: "Use in Graph", icon: <LuWorkflow />, onSelect: () => navigate("/graph") },
              canManage && { type: "separator" },
              canManage && onTestPrestashop && { label: "Test connection", icon: <LuPlugZap />, disabled: busy, onSelect: () => onTestPrestashop(store) },
              canManage && onEditPrestashop && { label: "Edit", icon: <LuPencil />, disabled: busy, onSelect: () => onEditPrestashop(store) },
              canManage && { type: "separator" },
              canManage && onDeletePrestashop && { label: "Remove", icon: <LuTrash2 />, tone: "danger", disabled: busy, onSelect: () => onDeletePrestashop(store) },
            ]}>
            {store.shopInfo && <p className="truncate text-xs text-gray-400">{store.shopInfo.name || "PrestaShop"} {store.shopInfo.version}{store.shopInfo.orders !== null ? ` · ${store.shopInfo.orders.toLocaleString()} orders` : ""}</p>}
            {check && !check.success && !testing && <p className="line-clamp-2 break-words text-xs text-rose-300" title={check.error ?? undefined}>{check.error}</p>}
          </SourceCard>;
        })}

        {(group.apis ?? []).map((api) => {
          const check = api.lastCheck;
          const testing = pendingId === api.id;
          return <SourceCard key={`api-${api.id}`} name={api.name}
            icon={<TbApi className="h-5 w-5 text-orange-300" />}
            subtitle={`${api.baseUrl.replace(/^https?:\/\//, "")} · ${api.auth === "none" ? "No key" : "Key saved"}${api.minIntervalMs ? ` · 1 request / ${api.minIntervalMs / 1000} s` : ""}`}
            primary={{ label: "Use in Graph", onClick: () => navigate("/graph") }}
            status={testing ? { tone: "busy", label: "Testing…" } : check ? { tone: check.success ? "ok" : "error", label: `${check.success ? "Last test succeeded" : "Last test failed"} · ${new Date(check.at).toLocaleString()}` } : undefined}
            items={[
              { label: "Use in Graph", icon: <LuWorkflow />, onSelect: () => navigate("/graph") },
              canManage && { type: "separator" },
              canManage && onTestApi && { label: "Test connection", icon: <LuPlugZap />, disabled: busy, onSelect: () => onTestApi(api) },
              canManage && onEditApi && { label: "Edit", icon: <LuPencil />, disabled: busy, onSelect: () => onEditApi(api) },
              canManage && { type: "separator" },
              canManage && onDeleteApi && { label: "Remove", icon: <LuTrash2 />, tone: "danger", disabled: busy, onSelect: () => onDeleteApi(api) },
            ]}>
            {check && !check.success && !testing && <p className="line-clamp-2 break-words text-xs text-rose-300" title={check.error ?? undefined}>{check.error}</p>}
          </SourceCard>;
        })}

        {(group.fileSources ?? []).map((source) => {
          const check = source.lastCheck;
          const testing = pendingId === source.id;
          const open = () => navigate(`/files?path=${encodeURIComponent(`/sources/${source.id}`)}`);
          return <SourceCard key={`files-${source.id}`} name={source.name}
            icon={<ProviderIcon id={source.protocol} small />}
            subtitle={`${FILE_PROTOCOLS[source.protocol]} · ${source.username}@${source.host}${source.path}`}
            primary={{ label: "Open in Files", onClick: open }}
            status={testing ? { tone: "busy", label: "Testing…" } : check ? { tone: check.success ? "ok" : "error", label: `${check.success ? "Last test succeeded" : "Last test failed"} · ${new Date(check.at).toLocaleString()}` } : undefined}
            items={[
              { label: "Open in Files", icon: <LuFolderOpen />, onSelect: open },
              canManage && { type: "separator" },
              canManage && onTestFileSource && { label: "Test connection", icon: <LuPlugZap />, disabled: busy, onSelect: () => onTestFileSource(source) },
              canManage && onEditFileSource && { label: "Edit", icon: <LuPencil />, disabled: busy, onSelect: () => onEditFileSource(source) },
              canManage && { type: "separator" },
              canManage && onDeleteFileSource && { label: "Remove", icon: <LuTrash2 />, tone: "danger", disabled: busy, onSelect: () => onDeleteFileSource(source) },
            ]}>
            {check && !check.success && !testing && <p className="line-clamp-2 break-words text-xs text-rose-300" title={check.error ?? undefined}>{check.error}</p>}
          </SourceCard>;
        })}

        {group.folders.map((folder) => <SourceCard key={`folder-${folder.id}`} name={folder.name}
          icon={<LuFolder className="h-5 w-5 text-yellow-300" />}
          subtitle={<span className="font-mono">{folder.path}</span>}
          primary={{ label: "Use in Graph", onClick: () => navigate("/graph") }}
          status={pendingId === folder.id ? { tone: "busy", label: "Testing…" } : undefined}
          items={[
            { label: "Use in Graph", icon: <LuWorkflow />, onSelect: () => navigate("/graph") },
            canManage && { type: "separator" },
            canManage && { label: "Test folder", icon: <LuPlugZap />, disabled: busy, onSelect: () => onTestFolder(folder) },
            canManage && { label: "Edit", icon: <LuPencil />, disabled: busy, onSelect: () => onEditFolder(folder) },
            canManage && { type: "separator" },
            canManage && { label: "Remove", icon: <LuTrash2 />, tone: "danger", disabled: busy, onSelect: () => onDeleteFolder(folder) },
          ]}>
          {folder.description && <p className="line-clamp-2 break-words text-xs text-gray-400">{folder.description}</p>}
        </SourceCard>)}

        {group.files.map((file) => <SourceCard key={`file-${file.id}`} name={file.name}
          icon={<LuTable className="h-5 w-5 text-gray-300" />} subtitle={`Assets${file.destination === "/" ? "" : file.destination}`}
          primary={{ label: "Open in Table", onClick: () => navigate(`/table/file/${encodeURIComponent(file.id)}`) }}
          items={[
            { label: "Open in Table", icon: <LuTable />, onSelect: () => navigate(`/table/file/${encodeURIComponent(file.id)}`) },
            { label: "Download", icon: <LuDownload />, onSelect: () => onDownloadFile(file) },
          ]} />)}
      </div>
    </section>)}
  </div>;
}
