import { useEffect, useRef, useState } from "react";
import type { IconType } from "react-icons";
import { HiOutlineEnvelope, HiOutlineFolder, HiOutlineGlobeAlt } from "react-icons/hi2";
import { LuBraces, LuFileSpreadsheet } from "react-icons/lu";
import { SiMysql, SiPostgresql, SiPrestashop, SiShopify } from "react-icons/si";
import { useLang, type Text } from "./lang";

/** What Graph can read today; `gives` are the rows or nodes each source brings. The first half sits on the left of the hub. */
const CONNECTORS: { id: string; name: string | Text; Icon: IconType; color: string; text: Text; gives: (string | Text)[] }[] = [
  { id: "shopify", name: "Shopify", Icon: SiShopify, color: "#5E8E3E", text: { en: "Your store, read live. A GraphQL query covers everything else.", fr: "Votre boutique, lue en direct. Une requête GraphQL couvre tout le reste." }, gives: [{ en: "Orders", fr: "Commandes" }, { en: "Products", fr: "Produits" }, { en: "Customers", fr: "Clients" }, "GraphQL"] },
  { id: "prestashop", name: "PrestaShop", Icon: SiPrestashop, color: "#DF0067", text: { en: "The same for PrestaShop. Two stores, a single table.", fr: "La même chose côté PrestaShop. Deux boutiques, un seul tableau." }, gives: [{ en: "Orders", fr: "Commandes" }, { en: "Products", fr: "Produits" }, { en: "Customers", fr: "Clients" }] },
  { id: "postgres", name: "PostgreSQL", Icon: SiPostgresql, color: "#336791", text: { en: "All your tables, their links and your SQL queries. Through an SSH tunnel if the database is not exposed.", fr: "Toutes vos tables, leurs liens et vos requêtes SQL. Par tunnel SSH si la base n’est pas exposée." }, gives: ["Tables", { en: "SQL queries", fr: "Requêtes SQL" }, { en: "Links", fr: "Relations" }] },
  { id: "mysql", name: { en: "MySQL and MariaDB", fr: "MySQL et MariaDB" }, Icon: SiMysql, color: "#C96A00", text: { en: "The database behind your website or your business software, with nothing to export.", fr: "La base derrière votre site ou votre logiciel de gestion, sans rien exporter." }, gives: ["Tables", { en: "SQL queries", fr: "Requêtes SQL" }, { en: "Links", fr: "Relations" }] },
  { id: "mail", name: { en: "Mailboxes", fr: "Boîtes mail" }, Icon: HiOutlineEnvelope, color: "#0284C7", text: { en: "Any IMAP mailbox: filter a folder, and each message becomes a row you can join.", fr: "Toute boîte IMAP : filtrez un dossier, et chaque message devient une ligne à croiser." }, gives: ["Messages", { en: "Senders", fr: "Expéditeurs" }, "Dates"] },
  { id: "api", name: { en: "REST API", fr: "API REST" }, Icon: LuBraces, color: "#7C3AED", text: { en: "Your ERP, your CRM, a public service. One address, one key, and the response becomes a table.", fr: "Votre ERP, votre CRM, un service public. Une adresse, une clé, et la réponse devient un tableau." }, gives: [{ en: "JSON rows", fr: "Lignes JSON" }, { en: "Parameters", fr: "Paramètres" }, { en: "Protected key", fr: "Clé protégée" }] },
  { id: "files", name: { en: "CSV files", fr: "Fichiers CSV" }, Icon: LuFileSpreadsheet, color: "#059669", text: { en: "One export is enough to start. Dates, numbers and columns are recognized.", fr: "Un export suffit pour commencer. Les dates, les nombres et les colonnes sont reconnus." }, gives: [{ en: "Rows", fr: "Lignes" }, { en: "Columns", fr: "Colonnes" }, "Dates"] },
  { id: "folder", name: { en: "Folders and photos", fr: "Dossiers et photos" }, Icon: HiOutlineFolder, color: "#B45309", text: { en: "The files on your server, matched to the right row by name.", fr: "Les fichiers de votre serveur, rattachés à la bonne ligne par leur nom." }, gives: [{ en: "Files", fr: "Fichiers" }, "Photos", { en: "Paths", fr: "Chemins" }] },
  { id: "web", name: { en: "Open data", fr: "Données ouvertes" }, Icon: HiOutlineGlobeAlt, color: "#0E7490", text: { en: "Weather, satellites, traffic: a file published on the web, read again at the interval you set.", fr: "Météo, satellites, trafic : un fichier publié sur le web, relu à l’intervalle que vous fixez." }, gives: ["CSV", "JSON", { en: "Updates", fr: "Mise à jour" }] },
];
const LEFT = Math.ceil(CONNECTORS.length / 2);
const TURN_MS = 2600;

/** The wires of one side, drawn on a 100 × 100 square stretched over the gap between the list and the hub. */
function Wires({ count, first, active, mirrored = false }: { count: number; first: number; active: number; mirrored?: boolean }) {
  return (
    <svg className="lp-wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => {
        const y = (index + 0.5) / count * 100, end = 50 + (y - 50) * 0.35;
        const [from, to] = mirrored ? [100, 0] : [0, 100];
        return <path key={index} data-on={first + index === active} style={{ stroke: first + index === active ? CONNECTORS[first + index].color : undefined }} d={`M${from} ${y} C50 ${y} 50 ${end} ${to} ${end}`} />;
      })}
    </svg>
  );
}

export default function Connectors() {
  const { t } = useLang();
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [held, setHeld] = useState(false);
  const [seen, setSeen] = useState(false);
  const current = CONNECTORS[active];

  useEffect(() => {
    if (!rootRef.current) return;
    const watcher = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), { threshold: 0.4 });
    watcher.observe(rootRef.current);
    return () => watcher.disconnect();
  }, []);
  // Goes through the sources on its own, until one is chosen.
  useEffect(() => {
    if (!seen || held || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setActive((index) => (index + 1) % CONNECTORS.length), TURN_MS);
    return () => window.clearInterval(timer);
  }, [seen, held]);

  const choose = (index: number) => { setActive(index); setHeld(true); };
  const list = (from: number, to: number) => (
    <ul>
      {CONNECTORS.slice(from, to).map(({ id, name, Icon, color }, offset) => {
        const index = from + offset;
        return (
          <li key={id}>
            <button type="button" aria-pressed={index === active} onClick={() => choose(index)} onPointerEnter={(event) => { if (event.pointerType === "mouse") choose(index); }}>
              <Icon aria-hidden="true" style={{ color }} />{t(name)}
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div ref={rootRef} className="lp-connect">
      {list(0, LEFT)}
      <Wires count={LEFT} first={0} active={active} />
      <div className="lp-hub" style={{ borderColor: current.color }}>
        <header><current.Icon aria-hidden="true" style={{ color: current.color }} /><strong>{t(current.name)}</strong><span>Source</span></header>
        <p>{t(current.text)}</p>
        <ul aria-label={t({ en: "What Graph gets from it", fr: "Ce que Graph en tire" })}>{current.gives.map((item) => <li key={t(item)}>{t(item)}<i style={{ background: current.color }} /></li>)}</ul>
      </div>
      <Wires count={CONNECTORS.length - LEFT} first={LEFT} active={active} mirrored />
      {list(LEFT, CONNECTORS.length)}
    </div>
  );
}
