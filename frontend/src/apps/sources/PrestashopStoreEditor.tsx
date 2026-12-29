import { useAccount } from "../../core/account/context";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { LuArrowLeft, LuCheck, LuChevronDown, LuFolderSearch, LuPlus } from "react-icons/lu";
import type { DatabaseConnection } from "../../api/connections";
import {
  createPrestashopStore, detectPrestashop, testPrestashopDraft, testPrestashopStore, updatePrestashopStore,
  type PrestashopDetection, type PrestashopInfo, type PrestashopMode, type PrestashopStore, type PrestashopStoreInput,
} from "../../api/prestashop";
import Modal from "../../ui/Modal";
import Button from "../../ui/Button";
import SegmentedControl from "../../ui/SegmentedControl";
import { useToaster } from "../../ui/toaster-context";
import PasswordField from "../../ui/PasswordField";

/** Where the shop runs: on this server (its folder tells everything), or elsewhere (a database connection, or the Webservice). */
type Location = "local" | "remote";
/** 1. how to reach the shop (tested by Next) · 2. what was found, and the choices it offers (shop, language, name). */
type Step = "access" | "settings";
const API_RESOURCES = "addresses, combinations, configurations, countries, currencies, customers, languages, manufacturers, order_states, orders, product_option_values, product_options, products, shops, states, stock_availables";

export default function PrestashopStoreEditor({ initial, connections, onClose, onSaved, onConnectionCreated, onAddDatabase }: {
  initial?: PrestashopStore; connections: DatabaseConnection[];
  onClose: () => void; onSaved: (store: PrestashopStore) => void;
  /** A MySQL connection made from the shop's settings (site root detection). */
  onConnectionCreated: (connection: DatabaseConnection) => void;
  /** Opens the MySQL connection editor (remote database); the new connection then appears in the list. */
  onAddDatabase?: () => void;
}) {
  const mysql = useMemo(() => connections.filter((item) => item.engine === "mysql" && item.db_id), [connections]);
  const { account } = useAccount();
  /** Only platform administrators point at folders of the server itself. */
  const canReadServer = !!account?.isAdmin;
  const [location, setLocation] = useState<Location>(initial ? (initial.mode === "database" && initial.siteRoot ? "local" : "remote") : canReadServer ? "local" : "remote");
  const [draft, setDraft] = useState({
    name: initial?.name ?? "", mode: initial?.mode ?? "database" as PrestashopMode, url: initial?.url ?? "", apiKey: "",
    dbConnectionId: initial?.dbConnectionId ?? "", database: initial?.database ?? "", prefix: initial?.prefix ?? "ps_",
    languageId: initial?.languageId ? String(initial.languageId) : "", shopId: initial?.shopId ? String(initial.shopId) : "", siteRoot: initial?.siteRoot ?? "",
  });
  // A saved store opens on its settings (from its last check); Back changes how it is reached.
  const [step, setStep] = useState<Step>(initial?.shopInfo ? "settings" : "access");
  const [info, setInfo] = useState<PrestashopInfo | null>(initial?.shopInfo ?? null);
  const [pending, setPending] = useState<"next" | "finish" | "detect" | null>(null);
  const [error, setError] = useState("");
  // What the folder told (local shop); the connection it created is then the store's.
  const [detected, setDetected] = useState<(PrestashopDetection & { forFolder: string }) | null>(null);
  // Saved but not reachable yet: Create again updates it instead of creating another store.
  const [created, setCreated] = useState<PrestashopStore | null>(null);
  const current = created ?? initial;
  const close = () => { if (created) onSaved(created); else onClose(); };
  const toaster = useToaster();
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => { setDraft((previous) => ({ ...previous, [key]: value })); setError(""); };
  const inputClass = "w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm outline-none disabled:opacity-60";
  const fieldClass = `mt-1 ${inputClass}`;
  const local = location === "local";
  const mode: PrestashopMode = local ? "database" : draft.mode;
  const folderKnown = Boolean(detected && detected.forFolder === draft.siteRoot.trim()) || Boolean(initial?.siteRoot && initial.siteRoot === draft.siteRoot.trim() && draft.dbConnectionId);
  const connection = mysql.find((item) => item.db_id === draft.dbConnectionId);

  // A MySQL connection added from here (remote database) is chosen at once.
  const known = useRef(new Set(mysql.map((item) => item.db_id)));
  useEffect(() => {
    const added = mysql.find((item) => !known.current.has(item.db_id));
    mysql.forEach((item) => known.current.add(item.db_id));
    if (added?.db_id) setDraft((previous) => ({ ...previous, dbConnectionId: added.db_id ?? "" }));
  }, [mysql]);
  useEffect(() => {
    if (!local && mode === "database" && !draft.dbConnectionId && mysql[0]?.db_id) setDraft((previous) => ({ ...previous, dbConnectionId: mysql[0].db_id ?? "" }));
  }, [local, mode, draft.dbConnectionId, mysql]);

  const payload = (values = draft): PrestashopStoreInput => ({
    name: values.name.trim(), mode, url: values.url.trim(),
    ...(mode === "database"
      ? { dbConnectionId: values.dbConnectionId, database: local ? "" : values.database.trim(), prefix: values.prefix.trim(), siteRoot: local ? values.siteRoot.trim() : "" }
      : { ...(values.apiKey.trim() ? { apiKey: values.apiKey.trim() } : {}) }),
    languageId: Number(values.languageId) || 0, shopId: Number(values.shopId) || 0,
  });

  /** Reads app/config/parameters.php in the shop folder and saves its database settings as a MySQL connection. */
  const detect = async (): Promise<typeof draft | null> => {
    const folder = draft.siteRoot.trim();
    if (!folder) { setError("Give the shop's folder on this server."); return null; }
    setPending("detect"); setError("");
    try {
      const found = await detectPrestashop({ siteRoot: folder, createConnection: true, name: draft.name.trim() || undefined });
      setDetected({ ...found, forFolder: found.siteRoot });
      if (found.connection) onConnectionCreated(found.connection);
      const next = { ...draft, siteRoot: found.siteRoot, prefix: found.prefix || draft.prefix, dbConnectionId: found.connection?.db_id ?? draft.dbConnectionId, database: "" };
      setDraft(next);
      return next;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The shop folder could not be read.");
      return null;
    } finally { setPending(null); }
  };

  /** Step 1 → 2: reach the shop (reading its folder first when it runs here), then show what it holds. */
  const next = async () => {
    let values = draft;
    if (local && !folderKnown) {
      const found = await detect();
      if (!found) return;
      values = found;
    }
    setPending("next"); setError("");
    try {
      const checked = await testPrestashopDraft(payload(values));
      const shopInfo = checked.shop;
      setInfo(shopInfo);
      // The name defaults to the shop's; a shop or language that is not there anymore falls back to the default.
      setDraft((previous) => ({
        ...previous,
        name: previous.name || shopInfo.name || "",
        shopId: previous.shopId && !(shopInfo.shops ?? []).some((shop) => String(shop.id) === previous.shopId) && (shopInfo.shops ?? []).length ? "" : previous.shopId,
        languageId: previous.languageId && (shopInfo.languages ?? []).length && !(shopInfo.languages ?? []).some((language) => String(language.id) === previous.languageId) ? "" : previous.languageId,
      }));
      setStep("settings");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The shop could not be reached.");
    } finally { setPending(null); }
  };

  /** Step 2: save, check once more, done. */
  const finish = async () => {
    setPending("finish"); setError("");
    let saved: PrestashopStore | null = null;
    try {
      saved = current ? await updatePrestashopStore(current.id, payload()) : await createPrestashopStore(payload());
      setCreated(saved);
      const checked = await testPrestashopStore(saved.id);
      toaster.success(`${saved.name} connected`, { description: `PrestaShop ${checked.shop.version} · ${checked.shop.currency}${checked.shop.orders !== null ? ` · ${checked.shop.orders.toLocaleString()} orders` : ""}` });
      onSaved({ ...saved, shopInfo: checked.shop, lastCheck: { at: new Date().toISOString(), success: true, error: null } });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "The PrestaShop store could not be saved.";
      setError(saved ? `Saved, but the shop did not answer: ${message}` : message);
    } finally { setPending(null); }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void (step === "access" ? next() : finish()); };

  const steps = <ol className="flex items-center gap-2 text-[11px]" aria-label="Steps">
    {([["access", "Access"], ["settings", "Settings"]] as const).map(([id, label], index) => {
      const active = step === id;
      const done = step === "settings" && id === "access";
      return <li key={id} className="flex items-center gap-2" aria-current={active ? "step" : undefined}>
        {index > 0 && <span className={`h-px w-5 ${done || active ? "bg-white/40" : "bg-white/15"}`} />}
        <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-white" : done ? "bg-white/60" : "bg-white/20"}`} aria-hidden />
        <span className={active ? "font-medium text-white" : done ? "text-gray-300" : "text-gray-500"}>{label}</span>
      </li>;
    })}
  </ol>;

  const accessStep = <>
    {(canReadServer || local) && <SegmentedControl label="Where is the shop?" value={location} onChange={(value) => { setLocation(value); setError(""); }}
      options={[{ value: "local", label: "On this server" }, { value: "remote", label: "Another server" }]} />}

    {local ? <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <label className="block text-xs text-gray-300">Shop folder
        <div className="mt-1 flex gap-2">
          <input required autoFocus value={draft.siteRoot} disabled={!!pending} placeholder="/var/www/prestashop" onChange={(event) => set("siteRoot", event.target.value)} className={`${fieldClass} mt-0 font-mono`} />
          <Button disabled={!!pending || !draft.siteRoot.trim() || folderKnown} loading={pending === "detect"} onClick={() => { void detect(); }}
            className={folderKnown ? "" : "shadow-[0_0_0_3px_rgba(255,255,255,0.12)]"}><LuFolderSearch className="h-4 w-4" /> {folderKnown ? "Detected" : "Detect"}</Button>
        </div>
      </label>
      {folderKnown && detected ? <div className="flex gap-2 rounded-lg border border-emerald-400/25 bg-emerald-500/10 p-2 text-[11px] text-emerald-200">
        <LuCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>PrestaShop {detected.version} found · database <b>{detected.database}</b> on {detected.host}:{detected.port} · prefix {detected.prefix || "none"}{detected.imagesFolder ? " · product images found" : ""}.
          {detected.connection ? ` Saved as the MySQL connection “${detected.connection.name}”.` : ""}</span>
      </div> : folderKnown ? <p className="flex items-center gap-1.5 text-[11px] text-emerald-300"><LuCheck className="h-3.5 w-3.5" />Read from this folder.</p>
        : <p className="text-[11px] leading-relaxed text-gray-500">
          The folder where PrestaShop is installed (it holds <code>app/config/parameters.php</code>, or <code>config/settings.inc.php</code> on 1.6).
          Next reads the database settings there, saves them as a MySQL connection and locates the product images. The password stays on the server.
        </p>}
    </div> : <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <SegmentedControl label="Read through" hideLabel value={draft.mode} onChange={(value) => set("mode", value)}
          options={[{ value: "database", label: "Database" }, { value: "api", label: "Webservice" }]} />
        <p className="min-w-0 flex-1 text-[11px] text-gray-400">{mode === "database"
          ? "The fastest: ServerHub reads the shop's database directly, without PHP."
          : "Through PrestaShop's API, when the database is not reachable."}</p>
      </div>
      {mode === "database" ? <div className="space-y-2">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="block text-xs text-gray-300">MySQL connection
            <select required value={draft.dbConnectionId} disabled={!!pending} onChange={(event) => set("dbConnectionId", event.target.value)} className={fieldClass}>
              {!mysql.length && <option value="">No MySQL connection yet</option>}
              {mysql.map((item) => <option key={item.db_id} value={item.db_id ?? ""}>{item.name} · {item.host}{item.default_database ? `/${item.default_database}` : ""}</option>)}
            </select>
          </label>
          {onAddDatabase && <Button variant="secondary" disabled={!!pending} onClick={onAddDatabase}><LuPlus className="h-4 w-4" /> New connection</Button>}
        </div>
        <p className="text-[11px] text-gray-500">The shop's database (host, user, password; an SSH tunnel if the port is not open). A user with SELECT on the shop's tables is enough: ServerHub never writes.</p>
        <details className="group rounded-lg border border-white/10 bg-white/[0.03] text-xs">
          <summary className="flex cursor-pointer select-none list-none items-center gap-2 px-3 py-2 text-gray-300 hover:bg-white/[0.04] [&::-webkit-details-marker]:hidden">
            <span className="font-medium text-gray-200">Advanced settings</span>
            <span className="min-w-0 flex-1 truncate text-gray-500">prefix <code className="text-gray-300">{draft.prefix || "none"}</code> · database <code className="text-gray-300">{draft.database || "from the connection"}</code></span>
            <LuChevronDown className="h-4 w-4 shrink-0 text-gray-400 transition group-open:rotate-180" />
          </summary>
          <div className="grid gap-3 border-t border-white/10 p-3 sm:grid-cols-2">
            <label className="block text-xs text-gray-300">Table prefix
              <input value={draft.prefix} disabled={!!pending} placeholder="ps_" onChange={(event) => set("prefix", event.target.value)} className={`${fieldClass} font-mono`} />
            </label>
            <label className="block text-xs text-gray-300">Database name
              <input value={draft.database} disabled={!!pending} placeholder="The connection's" onChange={(event) => set("database", event.target.value)} className={`${fieldClass} font-mono`} />
            </label>
          </div>
        </details>
      </div> : <div className="space-y-3">
        <label className="block text-xs text-gray-300">Shop address
          <input required value={draft.url} disabled={!!pending} placeholder="shop.example.com" onChange={(event) => set("url", event.target.value)} className={fieldClass} />
        </label>
        <label className="block text-xs text-gray-300">Webservice key {current?.hasApiKey && current.mode === "api" ? "(empty keeps the saved key)" : ""}
          <PasswordField noun="key" autoComplete="new-password" value={draft.apiKey} required={!(current?.hasApiKey && current.mode === "api")} disabled={!!pending}
            placeholder="32 letters and digits" onChange={(event) => set("apiKey", event.target.value)} className="mt-1" inputClassName={`${inputClass} font-mono`} />
        </label>
        <details className="text-[11px] text-gray-400">
          <summary className="cursor-pointer select-none">Create the key in PrestaShop</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 leading-relaxed">
            <li>Back office → Advanced Parameters → Webservice: enable the webservice (friendly URLs on).</li>
            <li>Add a key, tick <b>View (GET)</b> for: {API_RESOURCES}.</li>
            <li>Paste the key here. ServerHub never writes to the shop.</li>
          </ol>
        </details>
      </div>}
    </div>}
  </>;

  const shops = info?.shops ?? [];
  const languages = info?.languages ?? [];
  const defaultLanguage = languages.find((language) => language.id === info?.languageId);
  const settingsStep = info && <>
    <div className="flex gap-3 rounded-xl border border-white/15 bg-white/[0.05] p-3 text-xs text-gray-300">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15"><LuCheck className="h-3.5 w-3.5 text-emerald-400" /></span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-gray-100">{info.name || "PrestaShop"} <span className="font-normal text-gray-400">· PrestaShop {info.version}</span></p>
        <p className="text-gray-400">
          {[info.currency, info.orders !== null ? `${info.orders.toLocaleString()} orders` : "", shops.length > 1 ? `${shops.length} shops` : "", languages.length > 1 ? `${languages.length} languages` : "",
            mode === "database" ? (local ? `read from ${draft.siteRoot}` : connection ? `database ${connection.name}` : "database") : "Webservice"].filter(Boolean).join(" · ")}
        </p>
      </div>
    </div>

    <label className="block text-xs text-gray-300">Name
      <input required autoFocus maxLength={200} value={draft.name} disabled={!!pending} placeholder="My shop" onChange={(event) => set("name", event.target.value)} className={fieldClass} />
      <span className="mt-1 block text-[11px] text-gray-500">How the store appears in ServerHub (Sources, Graph, Orders).</span>
    </label>

    {(shops.length > 1 || languages.length > 1) && <div className="grid gap-3 sm:grid-cols-2">
      {shops.length > 1 && <label className="block text-xs text-gray-300">Shop
        <select value={draft.shopId} disabled={!!pending} onChange={(event) => set("shopId", event.target.value)} className={fieldClass}>
          <option value="">All shops</option>
          {shops.map((shop) => <option key={shop.id} value={String(shop.id)}>{shop.name}{shop.active ? "" : " (disabled)"}</option>)}
        </select>
        <span className="mt-1 block text-[11px] text-gray-500">One shop: its orders, customers, prices, stock and settings.</span>
      </label>}
      {languages.length > 1 && <label className="block text-xs text-gray-300">Language
        <select value={draft.languageId} disabled={!!pending} onChange={(event) => set("languageId", event.target.value)} className={fieldClass}>
          <option value="">Shop default{defaultLanguage ? ` (${defaultLanguage.name})` : ""}</option>
          {languages.map((language) => <option key={language.id} value={String(language.id)}>{language.name}{language.active ? "" : " (disabled)"}</option>)}
        </select>
        <span className="mt-1 block text-[11px] text-gray-500">Of order states, products and countries.</span>
      </label>}
    </div>}

    {mode === "database" && <label className="block text-xs text-gray-300">Shop address <span className="text-gray-500">(optional)</span>
      <input value={draft.url} disabled={!!pending} placeholder="shop.example.com" onChange={(event) => set("url", event.target.value)} className={fieldClass} />
      <span className="mt-1 block text-[11px] text-gray-500">For product links and image addresses.</span>
    </label>}

    {/* Without the list (no permission on shops / languages through the Webservice), the ids are typed. */}
    {(shops.length <= 1 || languages.length <= 1) && <details className="group rounded-lg border border-white/10 bg-white/[0.03] text-xs" open={Boolean((shops.length <= 1 && draft.shopId) || (languages.length <= 1 && draft.languageId))}>
      <summary className="flex cursor-pointer select-none list-none items-center gap-2 px-3 py-2 text-gray-300 hover:bg-white/[0.04] [&::-webkit-details-marker]:hidden">
        <span className="font-medium text-gray-200">Advanced settings</span>
        <span className="min-w-0 flex-1 truncate text-gray-500">{[shops.length <= 1 ? `shop ${draft.shopId || "all"}` : "", languages.length <= 1 ? `language ${draft.languageId || "default"}` : ""].filter(Boolean).join(" · ")}</span>
        <LuChevronDown className="h-4 w-4 shrink-0 text-gray-400 transition group-open:rotate-180" />
      </summary>
      <div className="grid gap-3 border-t border-white/10 p-3 sm:grid-cols-2">
        {shops.length <= 1 && <label className="block text-xs text-gray-300">Shop id <span className="text-gray-500">(multistore)</span>
          <input inputMode="numeric" value={draft.shopId} disabled={!!pending} placeholder="All shops" onChange={(event) => set("shopId", event.target.value.replace(/\D/g, ""))} className={fieldClass} />
        </label>}
        {languages.length <= 1 && <label className="block text-xs text-gray-300">Language id
          <input inputMode="numeric" value={draft.languageId} disabled={!!pending} placeholder="Shop default" onChange={(event) => set("languageId", event.target.value.replace(/\D/g, ""))} className={fieldClass} />
        </label>}
      </div>
    </details>}
  </>;

  return <Modal open title={`${initial ? "Edit" : "Connect a"} PrestaShop store`} headerContent={steps} size="md" busy={!!pending} onClose={close}>
    <form onSubmit={submit} className="space-y-4">
      {step === "access" || !info ? accessStep : settingsStep}

      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>{step === "settings" && <Button variant="secondary" disabled={!!pending} onClick={() => { setStep("access"); setError(""); }}><LuArrowLeft className="h-4 w-4" /> Back</Button>}</div>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!!pending} onClick={close}>{created ? "Close" : "Cancel"}</Button>
          {step === "access"
            ? <Button type="submit" loading={pending === "next" || pending === "detect"} disabled={!!pending}>{pending === "next" || pending === "detect" ? "Connecting…" : "Next"}</Button>
            : <Button type="submit" loading={pending === "finish"} disabled={!!pending}>{current ? "Save changes" : "Create store"}</Button>}
        </div>
      </div>
    </form>
  </Modal>;
}
