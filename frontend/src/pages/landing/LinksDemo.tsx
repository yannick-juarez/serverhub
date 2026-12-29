import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLang, type Text } from "./lang";

type Column = { key: string; label: string | Text; to?: string };
type Table = { name: string | Text; title: string; columns: Column[]; rows: ({ id: string } & Record<string, string | Text>)[] };

/** Fictional database. A linked column holds the id of a row of the table named in `to`. */
const TABLES: Record<string, Table> = {
  interventions: {
    name: { en: "jobs", fr: "interventions" }, title: "ref",
    columns: [{ key: "ref", label: "ref" }, { key: "site", label: "site_id", to: "sites" }, { key: "team", label: { en: "team_id", fr: "equipe_id" }, to: "equipes" }],
    rows: [
      { id: "1", ref: "INT-1044", site: "1", team: "2" }, { id: "2", ref: "INT-1045", site: "3", team: "1" },
      { id: "3", ref: "INT-1046", site: "2", team: "3" }, { id: "4", ref: "INT-1047", site: "4", team: "2" },
      { id: "5", ref: "INT-1048", site: "1", team: "3" },
    ],
  },
  sites: {
    name: "sites", title: "nom",
    columns: [{ key: "nom", label: { en: "name", fr: "nom" } }, { key: "ville", label: { en: "city", fr: "ville" } }, { key: "client", label: "client_id", to: "clients" }],
    rows: [
      { id: "1", nom: { en: "Library", fr: "Bibliothèque" }, ville: "New York", client: "1" }, { id: "2", nom: "Station", ville: "New York", client: "1" },
      { id: "3", nom: "Ordos", ville: "Ordos", client: "3" }, { id: "4", nom: "Precinct 8", ville: "New York", client: "2" },
    ],
  },
  clients: {
    name: "clients", title: "nom",
    columns: [{ key: "nom", label: { en: "name", fr: "nom" } }, { key: "secteur", label: { en: "industry", fr: "secteur" } }, { key: "contact", label: "contact_id", to: "contacts" }],
    rows: [
      { id: "1", nom: "IFT", secteur: { en: "Software", fr: "Logiciel" }, contact: "1" }, { id: "2", nom: "Thornhill", secteur: "Services", contact: "3" },
      { id: "3", nom: "Decima", secteur: { en: "Consulting", fr: "Conseil" }, contact: "2" },
    ],
  },
  equipes: {
    name: { en: "teams", fr: "equipes" }, title: "nom",
    columns: [{ key: "nom", label: { en: "name", fr: "nom" } }, { key: "vehicle", label: { en: "vehicle_id", fr: "vehicule_id" }, to: "vehicules" }, { key: "lead", label: { en: "lead_id", fr: "chef_id" }, to: "contacts" }],
    rows: [
      { id: "1", nom: "Reese", vehicle: "2", lead: "4" }, { id: "2", nom: "Shaw", vehicle: "1", lead: "5" },
      { id: "3", nom: "Carter", vehicle: "3", lead: "6" },
    ],
  },
  vehicules: {
    name: { en: "vehicles", fr: "vehicules" }, title: "nom",
    columns: [{ key: "nom", label: { en: "name", fr: "nom" } }, { key: "type", label: "type" }, { key: "km", label: "km" }],
    rows: [
      { id: "1", nom: { en: "Van 07", fr: "Fourgon 07" }, type: { en: "Electric", fr: "Électrique" }, km: { en: "41,200", fr: "41 200" } }, { id: "2", nom: { en: "Van 11", fr: "Fourgon 11" }, type: "Diesel", km: { en: "98,640", fr: "98 640" } },
      { id: "3", nom: { en: "Truck 02", fr: "Camion 02" }, type: "Diesel", km: { en: "150,310", fr: "150 310" } },
    ],
  },
  contacts: {
    name: "contacts", title: "nom",
    columns: [{ key: "nom", label: { en: "name", fr: "nom" } }, { key: "company", label: { en: "company", fr: "entreprise" } }, { key: "poste", label: { en: "extension", fr: "poste" } }],
    rows: [
      { id: "1", nom: "H. Finch", company: "IFT", poste: "314" }, { id: "2", nom: "J. Greer", company: "Decima", poste: "108" },
      { id: "3", nom: "E. Thornhill", company: "Thornhill", poste: "331" }, { id: "4", nom: "J. Reese", company: "IFT", poste: "120" },
      { id: "5", nom: "S. Shaw", company: "IFT", poste: "121" }, { id: "6", nom: "J. Carter", company: "NYPD", poste: "208" },
    ],
  },
};

type Step = { table: string; row?: string; via?: string };
const START: Step[] = [
  { table: "interventions" },
  { table: "sites", row: "1", via: "1:site" },
  { table: "clients", row: "1", via: "1:client" },
  { table: "contacts", row: "1", via: "1:contact" },
];
const labelOf = (table: string, id: string) => {
  const target = TABLES[table];
  return target.rows.find((row) => row.id === id)?.[target.title] ?? id;
};

export default function LinksDemo() {
  const { lang, t } = useLang();
  const [trail, setTrail] = useState(START);
  const [paths, setPaths] = useState<string[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    setPaths(trail.slice(1).flatMap((step, index) => {
      // From the edge of the row that holds the link, so that the line crosses no text.
      const from = root.querySelector(`[data-cell="${index}:${step.via}"]`)?.closest("tr")?.getBoundingClientRect();
      const to = root.querySelector(`[data-row="${index + 1}:${step.row}"]`)?.getBoundingClientRect();
      if (!from || !to || to.left < from.right) return [];
      const x1 = from.right - box.left, y1 = from.top + from.height / 2 - box.top;
      const x2 = to.left - box.left, y2 = to.top + to.height / 2 - box.top, middle = (x1 + x2) / 2;
      return [`M${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`];
    }));
  }, [trail]);

  // Names of another length change the width of the columns.
  useLayoutEffect(measure, [measure, lang]);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const resizer = new ResizeObserver(measure);
    resizer.observe(root);
    void document.fonts?.ready.then(measure);
    return () => resizer.disconnect();
  }, [measure]);

  const follow = (depth: number, rowId: string, column: Column, value: string) =>
    setTrail((current) => [...current.slice(0, depth + 1), { table: column.to!, row: value, via: `${rowId}:${column.key}` }]);

  return (
    <div ref={rootRef} className="lp-links">
      <svg aria-hidden="true">{paths.map((path) => <path key={path} d={path} />)}</svg>
      {trail.map((step, depth) => {
        const table = TABLES[step.table];
        return (
          <div key={`${depth}:${step.table}`} className="lp-sheet">
            <table>
              <caption>{t(table.name)}</caption>
              <thead><tr>{table.columns.map((column) => <th key={column.key} scope="col">{t(column.label)}</th>)}</tr></thead>
              <tbody>
                {table.rows.map((row) => (
                  <tr key={row.id} data-row={`${depth}:${row.id}`} data-hit={row.id === step.row} data-from={trail[depth + 1]?.via?.startsWith(`${row.id}:`)}>
                    {table.columns.map((column) => (
                      <td key={column.key}>
                        {column.to ? (
                          <button
                            type="button"
                            data-cell={`${depth}:${row.id}:${column.key}`}
                            aria-pressed={trail[depth + 1]?.via === `${row.id}:${column.key}`}
                            title={`${t({ en: "Open the linked row in", fr: "Ouvrir la ligne liée dans" })} ${t(TABLES[column.to].name)}`}
                            onClick={() => follow(depth, row.id, column, row[column.key] as string)}
                          >
                            {t(labelOf(column.to, row[column.key] as string))}
                          </button>
                        ) : t(row[column.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
