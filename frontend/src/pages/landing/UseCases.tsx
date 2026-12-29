import { APPS } from "./apps";
import { useLang, type Text } from "./lang";

type Item = { app: keyof typeof APPS; title: Text; text: Text };
const CASES: { name: Text; who: Text; more?: Text; items: Item[] }[] = [
  {
    name: { en: "Venues", fr: "Établissement" }, who: { en: "Restaurant, hotel, event space, practice, school.", fr: "Restaurant, hôtel, salle, cabinet, école." },
    items: [
      { app: "inventory", title: { en: "Stock management", fr: "Gestion des stocks" }, text: { en: "Storerooms, shelves, boxes: every item has its place and its quantity.", fr: "Réserves, étagères, cartons : chaque article a sa place et sa quantité." } },
      { app: "planning", title: { en: "Staff schedule", fr: "Planning des employés" }, text: { en: "One calendar per team, overlaid to spot the gaps.", fr: "Un calendrier par équipe, superposés pour repérer les trous." } },
      { app: "planning", title: { en: "Booking schedule", fr: "Planning des réservations" }, text: { en: "Function rooms, bedrooms or tables, next to the hours of the people who prepare them.", fr: "Salles, chambres ou tables, à côté des horaires de ceux qui les préparent." } },
      { app: "messages", title: { en: "Internal messaging", fr: "Messagerie interne" }, text: { en: "Channels for each department and private messages, without using personal phones.", fr: "Des canaux par service et des messages privés, sans passer par les téléphones personnels." } },
      { app: "table", title: { en: "Results analysis", fr: "Analyse des résultats" }, text: { en: "Your figures for the month, queried and sorted without exporting anything.", fr: "Vos chiffres du mois, interrogés et triés sans exporter quoi que ce soit." } },
    ],
  },
  {
    name: { en: "Retail", fr: "Commerce" }, who: { en: "Shop, brand, online store, retail chain.", fr: "Boutique, marque, vente en ligne, réseau de magasins." }, more: { en: "Everything a venue uses, plus:", fr: "Tout ce qui sert à un établissement, et en plus :" },
    items: [
      { app: "orders", title: { en: "Order management", fr: "Gestion des commandes" }, text: { en: "Shopify and PrestaShop in a single list, with the details and the customer.", fr: "Shopify et PrestaShop réunis dans une seule liste, avec le détail et le client." } },
      { app: "graph", title: { en: "Sales", fr: "Ventes" }, text: { en: "What sells, what sits and what to reorder, recalculated on every run.", fr: "Ce qui part, ce qui dort et ce qu’il faut recommander, recalculé à chaque passage." } },
      { app: "globe", title: { en: "Logistics and supply", fr: "Logistique et approvisionnement" }, text: { en: "Suppliers, warehouses and deliveries on the same map, with their dates.", fr: "Fournisseurs, entrepôts et livraisons sur la même carte, avec leurs dates." } },
      { app: "contacts", title: { en: "Customers and suppliers", fr: "Clients et fournisseurs" }, text: { en: "One record per person, fed by your stores and your databases.", fr: "Une fiche par personne, alimentée par vos boutiques et vos bases." } },
    ],
  },
  {
    name: { en: "Software", fr: "Développement" }, who: { en: "Software company, agency, product or engineering team.", fr: "Éditeur, agence, équipe produit ou technique." },
    items: [
      { app: "contacts", title: { en: "User management", fr: "Gestion des utilisateurs" }, text: { en: "Your product’s accounts, read from your database and linked to their activity.", fr: "Les comptes de votre produit, lus dans votre base et reliés à leur activité." } },
      { app: "monitoring", title: { en: "Traffic and server", fr: "Trafic et serveur" }, text: { en: "Network throughput, CPU, memory, disks, Docker and PM2, live.", fr: "Débit réseau, processeur, mémoire, disques, Docker et PM2, en direct." } },
      { app: "table", title: { en: "Databases", fr: "Bases de données" }, text: { en: "Browse, edit, follow links and keep your SQL queries at hand.", fr: "Explorer, corriger, suivre les liens et garder ses requêtes SQL sous la main." } },
      { app: "graph", title: { en: "Usage metrics", fr: "Mesure d’usage" }, text: { en: "Sign-ups, activity, retention: one query, and the result stays up to date.", fr: "Inscriptions, activité, rétention : une requête, et le résultat reste à jour." } },
      { app: "tasks", title: { en: "Work tracking", fr: "Suivi du travail" }, text: { en: "One board per project, with tasks that fit into the schedule.", fr: "Un tableau par projet, dont les tâches se placent dans le planning." } },
    ],
  },
];

export default function UseCases() {
  const { t } = useLang();
  return (
    <div className="lp-cases">
      {CASES.map((item) => (
        <article key={item.name.en}>
          <header>
            <h3>{t(item.name)}</h3>
            <p>{t(item.who)}</p>
          </header>
          <div>
            {item.more && <p>{t(item.more)}</p>}
            <ul>
              {item.items.map(({ app, title, text }) => {
                const { name, Icon, color } = APPS[app];
                return (
                  <li key={title.en}>
                    <span style={{ borderColor: color, background: `${color}40` }}><Icon aria-hidden="true" /></span>
                    <div><h4>{t(title)}</h4><p>{t(text)}</p></div>
                    <em>{t(name)}</em>
                  </li>
                );
              })}
            </ul>
          </div>
        </article>
      ))}
    </div>
  );
}
