import { type FormEvent, useEffect, useRef, useState } from "react";
import { LuCheck, LuCopy, LuExternalLink, LuKeyRound } from "react-icons/lu";
import {
  SHOPIFY_API_VERSION, authorizeShopifyStore, createShopifyStore, fetchShopifyStores, shopifyCallbackUrl, shopifyInstallUrl, testShopifyStore,
  updateShopifyStore, type ShopifyStore, type ShopifyStoreInput,
} from "../../api/shopify";
import Modal from "../../ui/Modal";
import Button from "../../ui/Button";
import { useToaster } from "../../ui/toaster-context";
import { needsShopifyApproval } from "./shopifyApproval";
import PasswordField from "../../ui/PasswordField";


function CopyField({ label, value, help }: { label: string; value: string; help?: string }) {
  const toaster = useToaster();
  return <div className="text-xs text-slate-300">{label}
    <div className="mt-1 flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg border border-white/10 bg-white/5 px-3 py-2 font-mono text-[11px]" title={value}>{value}</code>
      <Button size="sm" variant="secondary" aria-label={`Copy: ${label}`} onClick={() => { void navigator.clipboard?.writeText(value); toaster.success("Copied"); }}><LuCopy className="h-4 w-4" /></Button>
    </div>
    {help && <span className="mt-1 block text-[11px] text-slate-500">{help}</span>}
  </div>;
}

/**
 * One form for every Shopify store: a name, the store, and the client ID / secret of a Dev Dashboard app. On save,
 * ServerHub tries the app's own token (client credentials: app and store in the same organization, app installed).
 * When Shopify says the app is not installed, or the store is outside the app's organization, the merchant approves
 * the app on Shopify (authorization code grant, expiring offline token renewed by ServerHub), which also installs it.
 */
export default function ShopifyStoreEditor({ initial, stores = [], approve = false, onClose, onSaved }: {
  initial?: ShopifyStore; stores?: ShopifyStore[];
  /** Opens on the "approve on Shopify" step for `initial`. */
  approve?: boolean;
  onClose: () => void; onSaved: (store: ShopifyStore) => void;
}) {
  const reusable = stores.filter((store) => store.id !== initial?.id && store.authMode !== "token" && !store.platformApp && store.clientId && store.hasClientSecret);
  // Stores approved on Shopify with their own app stay so; legacy tokens and the server app move to the app's credentials.
  const ownApproval = initial?.authMode === "oauth" && !initial.platformApp;
  const switching = Boolean(initial && (initial.authMode === "token" || initial.platformApp));
  const [draft, setDraft] = useState({
    name: initial?.name ?? "", shop: initial?.shop ?? "", apiVersion: initial?.apiVersion ?? SHOPIFY_API_VERSION,
    clientId: initial && !switching ? initial.clientId : "", clientSecret: "",
    copyFrom: !initial && reusable[0] ? reusable[0].id : "",
  });
  const [pending, setPending] = useState<"save" | "authorize" | null>(null);
  const [error, setError] = useState("");
  const [approval, setApproval] = useState<{ store: ShopifyStore; reason: string } | null>(approve && initial ? { store: initial, reason: "" } : null);
  const toaster = useToaster();
  const savedRef = useRef(onSaved);
  useEffect(() => { savedRef.current = onSaved; }, [onSaved]);
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => { setDraft((previous) => ({ ...previous, [key]: value })); setError(""); };
  const inputClass = "w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm outline-none disabled:opacity-60";
  const fieldClass = `mt-1 ${inputClass}`;
  const copying = Boolean(draft.copyFrom);
  const keepsSecret = Boolean(initial?.hasClientSecret && !switching);
  const callback = shopifyCallbackUrl();
  const installUrl = shopifyInstallUrl();
  const insecure = !callback.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(callback);

  // While the merchant installs the app from the Dev Dashboard (another tab), the store connects through the App URL.
  useEffect(() => {
    if (!approval) return;
    const timer = window.setInterval(() => {
      void fetchShopifyStores().then(({ stores: list }) => {
        const current = list.find((store) => store.id === approval.store.id);
        if (current?.lastCheck?.success && current.lastCheck.at !== approval.store.lastCheck?.at) {
          window.clearInterval(timer); toaster.success(`${current.name} connected`); savedRef.current(current);
        }
      }).catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [approval, toaster]);

  const payload = (): ShopifyStoreInput => ({
    name: draft.name.trim(), shop: draft.shop.trim(), authMode: ownApproval ? "oauth" : "client_credentials", apiVersion: draft.apiVersion.trim() || SHOPIFY_API_VERSION,
    ...(copying ? { copyCredentialsFrom: draft.copyFrom } : { clientId: draft.clientId.trim(), ...(draft.clientSecret ? { clientSecret: draft.clientSecret } : {}) }),
  });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending("save"); setError("");
    let saved: ShopifyStore | null = null;
    try {
      saved = initial ? await updateShopifyStore(initial.id, payload()) : await createShopifyStore(payload());
      // Saving a changed app drops an earlier approval: ask for it again.
      if (!saved.authorized) { setApproval({ store: saved, reason: "" }); return; }
      const checked = await testShopifyStore(saved.id);
      toaster.success(`${checked.shop.name} connected`, { description: `${checked.shop.currency} · ${checked.shop.scopes.length} scopes · ${checked.durationMs} ms` });
      onSaved(saved);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "The Shopify store could not be saved.";
      if (saved && needsShopifyApproval(message)) setApproval({ store: saved, reason: message });
      else setError(saved ? `Saved, but not connected yet: ${message}` : message);
    } finally { setPending(null); }
  };

  const authorize = async (store: ShopifyStore) => {
    setPending("authorize"); setError("");
    try { await authorizeShopifyStore(store.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Shopify could not be opened."); setPending(null); }
  };

  if (approval) {
    const store = approval.store;
    return <Modal open title={`Approve ServerHub on ${store.shop}`} size="md" busy={!!pending} onClose={onClose}>
      <div className="space-y-4 text-sm text-slate-300">
        {approval.reason && <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">{approval.reason}</p>}
        <ol className="list-decimal space-y-3 pl-5 text-xs leading-relaxed">
          <li>In the Dev Dashboard, open your app → <b>Versions</b> → create a version with these two addresses (and the read_orders, read_customers, read_products, read_inventory scopes), then <b>Release</b>:
            <div className="mt-2 space-y-2">
              <CopyField label="App URL" value={installUrl} />
              <CopyField label="Allowed redirection URL(s)" value={callback} />
            </div>
            {insecure && <p className="mt-1 text-[11px] text-amber-300">Shopify requires https addresses: open ServerHub through its public https URL.</p>}
          </li>
          <li>If <b>{store.shop}</b> is not a development store of your Dev Dashboard: app → <b>Distribution</b> → <b>Custom distribution</b> → enter {store.shop} → <b>Generate link</b>. (Apps created from the store's own admin have no Distribution card: skip this step.)</li>
          <li>Approve the app on Shopify: the button below (or the install link of step 2). Shopify installs the app, and you come back here connected.</li>
        </ol>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-[11px] text-slate-500"><span className="h-2 w-2 animate-pulse rounded-full bg-lime-400" />Connects by itself once installed</span>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={!!pending} onClick={onClose}>Later</Button>
            <Button loading={pending === "authorize"} disabled={!!pending} onClick={() => { void authorize(store); }}><LuExternalLink className="h-4 w-4" /> Authorize on Shopify</Button>
          </div>
        </div>
      </div>
    </Modal>;
  }

  return <Modal open title={`${initial ? "Edit" : "Connect a"} Shopify store`} size="md" busy={!!pending} onClose={onClose}>
    <form onSubmit={(event) => { void submit(event); }} className="space-y-4">
      <div className="flex gap-3 rounded-xl border border-lime-400/30 bg-lime-500/[0.06] p-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 text-lime-300"><LuKeyRound /></span>
        <p className="text-xs text-slate-400">
          <span className="block text-sm font-semibold text-slate-100">Your Shopify app</span>
          Create an app in the Shopify Dev Dashboard (dev.shopify.com → Apps → Create app) and paste its client ID and secret. ServerHub then tells you if Shopify needs your approval.
        </p>
      </div>
      {switching && <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
        This store was connected {initial?.authMode === "token" ? "with an Admin API access token" : "with ServerHub's Shopify app"}: saving switches it to your app's credentials.
      </p>}
      {initial?.authorized && ownApproval && <p className="flex items-center gap-2 text-[11px] text-lime-300"><LuCheck className="h-3.5 w-3.5" />Approved on Shopify: ServerHub renews the access by itself.</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-slate-300">Name
          <input required maxLength={200} value={draft.name} disabled={!!pending} placeholder="My shop" onChange={(event) => set("name", event.target.value)} className={fieldClass} />
          <span className="mt-1 block text-[11px] text-slate-500">How the store appears in ServerHub (Sources, Graph, Orders).</span>
        </label>
        <label className="block text-xs text-slate-300">Store
          <input required value={draft.shop} disabled={!!pending} placeholder="my-store" onChange={(event) => set("shop", event.target.value)} className={fieldClass} />
          <span className="mt-1 block text-[11px] text-slate-500">
            The name in your admin address (admin.shopify.com/store/<b>my-store</b>) or my-store.myshopify.com — not your own domain.
          </span>
        </label>
      </div>

      {reusable.length > 0 && <label className="block text-xs text-slate-300">Shopify app
        <select value={draft.copyFrom} disabled={!!pending} onChange={(event) => set("copyFrom", event.target.value)} className={fieldClass}>
          {reusable.map((store) => <option key={store.id} value={store.id}>Same app as {store.name}</option>)}
          <option value="">Another app (enter its credentials)</option>
        </select>
      </label>}
      {!copying && <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-slate-300">Client ID
          <input required value={draft.clientId} disabled={!!pending} autoComplete="off" onChange={(event) => set("clientId", event.target.value)} className={`${fieldClass} font-mono`} />
        </label>
        <label className="block text-xs text-slate-300">Client secret {keepsSecret ? "(empty keeps it)" : ""}
          <PasswordField noun="secret" autoComplete="new-password" value={draft.clientSecret} required={!keepsSecret} disabled={!!pending}
            onChange={(event) => set("clientSecret", event.target.value)} className="mt-1" inputClassName={`${inputClass} font-mono`} />
        </label>
        <p className="text-[11px] text-slate-500 sm:col-span-2">App → Settings in the Dev Dashboard.</p>
      </div>}

      <details className="text-xs text-slate-400">
        <summary className="cursor-pointer select-none">Advanced</summary>
        <div className="mt-2 space-y-3">
          <label className="block text-xs text-slate-300">Admin API version
            <input value={draft.apiVersion} disabled={!!pending} placeholder={SHOPIFY_API_VERSION} onChange={(event) => set("apiVersion", event.target.value)} className={`${fieldClass} font-mono`} />
          </label>
          <p className="leading-relaxed">Customer names, emails, phones and addresses are protected customer data: the app must request access to them in its configuration, or Shopify returns them empty. Orders older than 60 days need read_all_orders.</p>
        </div>
      </details>

      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={!!pending} onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={pending === "save"} disabled={!!pending}>{initial ? "Save and test" : "Connect"}</Button>
      </div>
    </form>
  </Modal>;
}
