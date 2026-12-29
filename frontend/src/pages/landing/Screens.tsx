import { useEffect, useRef, useState } from "react";
import ScrollArea from "../../ui/ScrollArea";
import { APPS } from "./apps";
import { useLang, type Text } from "./lang";
import adsb from "./shots/adsb.webp";
import globe from "./shots/globe.webp";
import graph from "./shots/graph.webp";
import links from "./shots/links.webp";
import planning from "./shots/planning.webp";
import sql from "./shots/sql.webp";
import starlink from "./shots/starlink.webp";
import tasks from "./shots/tasks.webp";
import wind from "./shots/wind.webp";

type Screen = {
  id: string; app: keyof typeof APPS; label: string | Text; image: string;
  /** What is shown is built with Graph for this example, not a feature that comes with the app. */
  study?: boolean;
  title: Text; text: Text;
  /** What the picture shows comes from public sources, named in `credit`; elsewhere it is fictional. */
  live?: boolean; credit?: Text;
};
/** Screenshots of the real apps. */
const SCREENS: Screen[] = [
  {
    id: "globe", app: "globe", label: "Globe", image: globe, study: true, title: { en: "Tracking operations across continents", fr: "Suivre une activité sur plusieurs continents" },
    text: { en: "A company keeps its jobs and flights in CSV files. Graph reads the coordinates and times, then sends everything to Globe: each flight moves along its path, each site lights up when its time comes. By dragging the timeline, the team replays the morning or prepares what comes next. Delivery rounds, building sites or technicians all follow the same recipe.", fr: "Une entreprise tient ses interventions et ses vols dans des fichiers CSV. Graph lit les coordonnées et les horaires, puis envoie le tout vers Globe : chaque vol avance sur sa trajectoire, chaque site s’allume à son heure. En déplaçant la chronologie, l’équipe revoit la matinée ou prépare la suite. Tournées, chantiers ou techniciens suivent la même recette." },
    credit: { en: "Satellite imagery © Esri", fr: "Imagerie satellite © Esri" },
  },
  {
    id: "wind", app: "globe", label: { en: "Vectors", fr: "Vectoriel" }, image: wind, study: true, live: true, title: { en: "Reading a global wind forecast", fr: "Lire une prévision de vent mondiale" },
    text: { en: "It starts as a public file of several megabytes, unreadable as it is: one position, one time and two wind components per row. Four blocks in Graph are enough to turn it into arrows, pointing with the wind and coloured by speed, that you step through hour by hour. Ocean currents, rain or temperature: any grid of measurements can become a layer.", fr: "Au départ, un fichier public de plusieurs mégaoctets, illisible tel quel : une position, une heure et deux composantes de vent par ligne. Quatre blocs dans Graph suffisent à en faire des flèches, orientées et colorées selon la vitesse, que l’on parcourt heure par heure. Courants marins, pluie ou température : toute grille de mesures peut devenir une couche." },
    credit: { en: "Wind: NOAA GFS via PacIOOS. Satellite imagery © Esri", fr: "Vent : NOAA GFS via PacIOOS. Imagerie satellite © Esri" },
  },
  {
    id: "adsb", app: "globe", label: { en: "Objects", fr: "Objets" }, image: adsb, study: true, live: true, title: { en: "Finding an A380 in mid-flight", fr: "Retrouver un A380 en plein vol" },
    text: { en: "Three public APIs, brought together in one graph: the first gives the positions, the second the aircraft, its photo and its route, the third the path flown so far. Search for a model, click a plane, and its details fill in. Replace these APIs with the one behind your trackers, and your trucks, boats or machines appear instead.", fr: "Trois API publiques, réunies dans un seul graph : la première donne les positions, la deuxième l’appareil, sa photo et sa route, la troisième le chemin parcouru. On cherche un modèle, on clique sur un avion, et sa fiche se remplit. Remplacez ces API par celle de vos balises, et ce sont vos camions, vos bateaux ou vos engins qui apparaissent." },
    credit: { en: "Positions: adsb.lol. Aircraft, photo and route: hexdb.io. Path: OpenSky Network. Satellite imagery © Esri", fr: "Positions : adsb.lol. Appareil, photo et route : hexdb.io. Trajectoire : OpenSky Network. Imagerie satellite © Esri" },
  },
  {
    id: "starlink", app: "globe", label: { en: "Orbits", fr: "Orbites" }, image: starlink, study: true, live: true, title: { en: "Watching the Starlink constellation", fr: "Observer la constellation Starlink" },
    text: { en: "A public file describes the orbits of more than eleven thousand satellites, without giving a single position. Graph reads it and links it to Globe, which works out where each one is at any moment and draws its path. You can search for a satellite, follow it, move forward in time. The example is about space, but the idea works anywhere: start from raw data, end with a picture you understand.", fr: "Un fichier public décrit l’orbite de plus de onze mille satellites, sans donner une seule position. Graph le lit et le relie à Globe, qui calcule où se trouve chacun à chaque instant et dessine sa trajectoire. On peut chercher un satellite, le suivre, avancer dans le temps. L’exemple est spatial, l’idée vaut partout : partir de données brutes, arriver à une image que l’on comprend." },
    credit: { en: "Orbits: CelesTrak. Satellite imagery © Esri", fr: "Orbites : CelesTrak. Imagerie satellite © Esri" },
  },
  {
    id: "graph", app: "graph", label: "Graph", image: graph, study: true, title: { en: "Six files, one circuit", fr: "Six fichiers, un seul circuit" },
    text: { en: "Jobs, sites, teams, clients, people and flights arrive in six separate files. The graph joins them, picks out the emergencies, keeps the last fifty rows, then feeds six outputs: two Globe layers, a schedule, a report, a directory and routes. Each block shows its row count, and changing any setting immediately reruns everything after it.", fr: "Interventions, sites, équipes, clients, personnes et vols arrivent dans six fichiers séparés. Le graph les croise, isole les urgences, garde les cinquante dernières lignes, puis alimente six sorties : deux couches du Globe, un planning, un rapport, un annuaire et des trajets. Chaque bloc affiche son nombre de lignes, et le moindre réglage modifié relance la suite aussitôt." },
  },
  {
    id: "sql", app: "table", label: "Tables", image: sql, title: { en: "Your database, with a real SQL console", fr: "Votre base, avec une vraie console SQL" },
    text: { en: "Connect a PostgreSQL, MySQL or MariaDB database: its tables appear on the left, ready to browse, filter and edit. The console completes table and column names as you type, and keeps a history of your queries. In the results, dates, numbers, links and colours are shown for what they are. Here, one query brings five tables together.", fr: "Connectez une base PostgreSQL, MySQL ou MariaDB : ses tables s’affichent à gauche, prêtes à être parcourues, filtrées et corrigées. La console complète les noms de tables et de colonnes pendant la frappe, et garde l’historique de vos requêtes. Dans les résultats, les dates, les nombres, les liens et les couleurs s’affichent pour ce qu’ils sont. Ici, une requête réunit cinq tables." },
  },
  {
    id: "links", app: "table", label: { en: "Links", fr: "Relations" }, image: links, title: { en: "Ids become names", fr: "Les identifiants deviennent des noms" },
    text: { en: "Table reads the foreign keys in your database. Instead of a number, you see the person, city, team or status it stands for, without writing a join. One click opens the linked row, and the arrows take you back. You can answer a question about a case without knowing the schema, or bothering the person who designed it.", fr: "Table lit les clés étrangères de votre base. À la place d’un numéro, vous voyez la personne, la ville, l’équipe ou le statut qu’il désigne, sans écrire une jointure. Un clic ouvre la ligne liée, et les flèches vous ramènent en arrière. De quoi répondre à une question sur un dossier sans connaître le schéma, ni déranger la personne qui l’a conçu." },
  },
  {
    id: "tasks", app: "tasks", label: { en: "Tasks", fr: "Tâches" }, image: tasks, title: { en: "A board for every team", fr: "Un tableau pour chaque équipe" },
    text: { en: "Lists set up your way, cards to move around, labels, deadlines, checklists, members and comments. A limit on each list keeps you from opening too many topics at once. When it is time to get organized, Polarstar places the tasks in the schedule, in the free hours. And Graph can create or move cards on its own.", fr: "Des listes à votre façon, des cartes à déplacer, des étiquettes, des échéances, des listes à cocher, des membres et des commentaires. Une limite par liste évite d’ouvrir trop de sujets à la fois. Quand vient le moment de s’organiser, Polarstar place les tâches dans le planning, aux heures libres. Et Graph peut créer ou déplacer des cartes tout seul." },
  },
  {
    id: "planning", app: "planning", label: "Planning", image: planning, title: { en: "Several calendars, a single week", fr: "Plusieurs calendriers, une seule semaine" },
    text: { en: "Field work, deliveries, emergencies, meetings, maintenance: each calendar has its own colour and overlays the others, by day, week or month. Labels filter, masks mark out the working hours. Your appointments sit alongside the tasks to schedule and the events Graph draws from your databases or stores.", fr: "Terrain, livraisons, urgences, réunions, maintenance : chaque calendrier a sa couleur et se superpose aux autres, au jour, à la semaine ou au mois. Les étiquettes filtrent, les masques délimitent les heures utiles. Vos rendez-vous cohabitent avec les tâches à placer et avec les événements que Graph tire de vos bases ou de vos boutiques." },
  },
];

/** How much smaller the monitor is on the last screenshot than on the first. */
const RECOIL = 0.1;

/** A monitor held in place while the page scrolls: scrolling changes the screenshot and moves the monitor away. */
export default function Screens() {
  const { t } = useLang();
  const trackRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const monitorRef = useRef<HTMLDivElement>(null);
  const storiesRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const screen = SCREENS[active];

  useEffect(() => {
    const track = trackRef.current, stage = stageRef.current;
    const scroller = track?.closest<HTMLElement>(".ui-scroll-area");
    if (!track || !stage || !scroller) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    const update = () => {
      frame = 0;
      const gone = stage.getBoundingClientRect().top - track.getBoundingClientRect().top;
      const progress = Math.min(1, Math.max(0, gone / Math.max(1, track.offsetHeight - stage.offsetHeight)));
      const at = progress * SCREENS.length;
      setActive(Math.min(SCREENS.length - 1, Math.floor(at)));
      const monitor = monitorRef.current;
      if (monitor && storiesRef.current && !still) {
        // The monitor shrinks towards the tabs, and the text follows its foot.
        monitor.style.transform = `scale(${1 - RECOIL * progress})`;
        storiesRef.current.style.transform = `translateY(${-RECOIL * progress * monitor.offsetHeight}px)`;
      }
      tabsRef.current?.querySelectorAll<HTMLElement>("b").forEach((bar, index) => {
        bar.style.transform = `scaleX(${Math.min(1, Math.max(0, at - index))})`;
      });
    };
    const request = () => { frame ||= requestAnimationFrame(update); };
    update();
    scroller.addEventListener("scroll", request, { passive: true });
    const resizer = new ResizeObserver(request);
    resizer.observe(stage);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", request);
      resizer.disconnect();
    };
  }, []);

  const goTo = (index: number) => {
    const track = trackRef.current, stage = stageRef.current;
    const scroller = track?.closest<HTMLElement>(".ui-scroll-area");
    if (!track || !stage || !scroller) return;
    const start = scroller.scrollTop + track.getBoundingClientRect().top - scroller.getBoundingClientRect().top - parseFloat(getComputedStyle(stage).top);
    scroller.scrollTo({ top: start + (track.offsetHeight - stage.offsetHeight) * (index + 0.5) / SCREENS.length });
  };

  return (
    <div ref={trackRef} className="lp-screens">
      <div ref={stageRef} className="lp-screens-stage">
        <div className="lp-screens-bar">
          <h2>{t({ en: "Screenshots", fr: "Captures d’écran" })}</h2>
          <div ref={tabsRef} className="lp-tabs" role="group" aria-label={t({ en: "Choose a screenshot", fr: "Choisir une capture" })}>
            {SCREENS.map((item, index) => (
              <button key={item.id} type="button" aria-pressed={index === active} onClick={() => goTo(index)}>{t(item.label)}<i aria-hidden="true"><b /></i></button>
            ))}
          </div>
        </div>
        <div ref={monitorRef} className="lp-monitor">
          <div className="lp-bezel">
            <p className="lp-banner" data-live={screen.live}>POLARSTAR // DEMO // {screen.live ? "PUBLIC DATA" : "NOTIONAL DATA"}</p>
            {/* On small screens the picture keeps a readable size and scrolls sideways. */}
            <ScrollArea label={`${t({ en: "Screenshot:", fr: "Capture :" })} ${t(screen.label)}`} inertia={false} hideScrollbar className="lp-shot">
              <div>
                {SCREENS.map((item, index) => (
                  <img key={item.id} src={item.image} width={2000} height={1250} loading="lazy" decoding="async" data-on={index === active}
                    alt={index === active ? t(item.label) + t(item.live
                      ? { en: " in Polarstar, with public data", fr: " dans Polarstar, avec des données publiques" }
                      : { en: " in Polarstar, with fictional data", fr: " dans Polarstar, avec des données fictives" }) : ""} aria-hidden={index !== active} />
                ))}
              </div>
            </ScrollArea>
          </div>
          <div className="lp-stand" aria-hidden="true"><i /><b /></div>
        </div>
        {/* All in the same cell: the longest one sets the height, so that nothing jumps. They overlap the foot of the monitor. */}
        <div ref={storiesRef} className="lp-stories">
          {SCREENS.map((item, index) => {
            const { name, Icon, color } = APPS[item.app];
            return (
              <div key={item.id} data-on={index === active} aria-hidden={index !== active}>
                <div>
                  <p className="lp-app" style={{ color }}><i style={{ borderColor: color, background: `linear-gradient(${color}40, ${color}40), #000` }}><Icon aria-hidden="true" /></i>{t(name)}</p>
                  <h3><span>{t(item.study ? { en: "Case study", fr: "Étude de cas" } : { en: "In the app", fr: "Dans l’application" })}</span>{t(item.title)}</h3>
                </div>
                <p>{t(item.text)}</p>
              </div>
            );
          })}
        </div>
        <p className="lp-credit">
          {t(screen.live
            ? { en: "Screenshots of the app, with real public data.", fr: "Captures de l’application, données publiques réelles." }
            : { en: "Screenshots of the app, with fictional data.", fr: "Captures de l’application, données fictives." })}
          {screen.credit ? ` ${t(screen.credit)}.` : ""}
        </p>
      </div>
    </div>
  );
}
