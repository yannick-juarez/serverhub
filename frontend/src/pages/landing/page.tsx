import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Polarstar from "../../components/Polarstar";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import ScrollArea from "../../ui/ScrollArea";
import Cloud from "./Cloud";
import Connectors from "./Connectors";
import GraphDemo from "./GraphDemo";
import Join from "./Join";
import LinksDemo from "./LinksDemo";
import Morph from "./Morph";
import Screens from "./Screens";
import Star3D from "./Star3D";
import { LANGS, setLang, useLang } from "./lang";
import UseCases from "./UseCases";
import "./landing.css";

const CONTROL = [
  { title: { en: "On your server", fr: "Sur votre serveur" }, text: { en: "Polarstar installs on your own machine. You choose where your data lives and who manages it.", fr: "Polarstar s’installe sur votre propre machine. Vous choisissez où vivent vos données et qui les administre." } },
  { title: { en: "One environment per team", fr: "Un environnement par équipe" }, text: { en: "Each environment has its own members, apps and data, kept separate from the others.", fr: "Chaque environnement a ses membres, ses applications et ses données, séparés de ceux des autres." } },
  { title: { en: "Encrypted credentials", fr: "Des accès chiffrés" }, text: { en: "Your database credentials are encrypted with AES-256-GCM and never go back to the browser. The connection can run through an SSH tunnel.", fr: "Les identifiants de vos bases sont chiffrés en AES-256-GCM et ne reviennent jamais au navigateur. La connexion peut passer par un tunnel SSH." } },
  { title: { en: "The AI you choose", fr: "L’IA de votre choix" }, text: { en: "Connect Claude, an OpenAI-compatible model, or a local model running on your server with Ollama.", fr: "Branchez Claude, un modèle compatible OpenAI, ou un modèle local avec Ollama qui tourne sur votre serveur." } },
];

export default function LandingPage() {
  const { lang, t } = useLang();
  useDocumentTitle(t({ en: "Polarstar, the operational hub for your data", fr: "Polarstar, le hub opérationnel de vos données" }));
  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => { document.documentElement.lang = previous; };
  }, [lang]);

  // The large name at the end takes over from the one in the header.
  const signatureRef = useRef<HTMLParagraphElement>(null);
  const [signed, setSigned] = useState(false);
  useEffect(() => {
    if (!signatureRef.current) return;
    const watcher = new IntersectionObserver(([entry]) => setSigned(entry.isIntersecting), { threshold: 0.35 });
    watcher.observe(signatureRef.current);
    return () => watcher.disconnect();
  }, []);

  return (
    <ScrollArea label={t({ en: "About Polarstar", fr: "Présentation de Polarstar" })} inertia={false} className="lp h-[100dvh]">
      <header className="lp-top">
        <a href="#data" className="lp-brand" data-away={signed}><Polarstar size={22} thickness={2} />Polarstar</a>
        <nav aria-label="Sections">
          <a href="#graph">Graph</a>
          <a href="#connectors">{t({ en: "Connectors", fr: "Connecteurs" })}</a>
          <a href="#screens">{t({ en: "Screenshots", fr: "Écrans" })}</a>
          <a href="#links">{t({ en: "Databases", fr: "Bases de données" })}</a>
          <a href="#use-cases">{t({ en: "Use cases", fr: "Usages" })}</a>
          <a href="#control">{t({ en: "Control", fr: "Contrôle" })}</a>
        </nav>
        <div className="lp-side">
          <Link to="/login" className="lp-login">{t({ en: "Sign in", fr: "Se connecter" })}</Link>
          <div className="lp-lang" role="group" aria-label={t({ en: "Language", fr: "Langue" })}>
            {LANGS.map(({ id, short, name }) => (
              <button key={id} type="button" lang={id} aria-label={name} title={name} aria-pressed={lang === id} onClick={() => setLang(id)}>{short}</button>
            ))}
          </div>
        </div>
      </header>

      <main>
        <Morph contact={<><a className="lp-button" href="#contact">{t({ en: "Book a demo", fr: "Demander une démo" })}</a><a className="lp-button lp-quiet" href="#graph">{t({ en: "Try Graph", fr: "Essayer le Graph" })}</a></>} />

        <section id="graph" className="lp-section">
          <div className="lp-intro">
            <h2>{t({ en: "Connect once. Everything else follows.", fr: "Reliez une fois. Tout le reste suit." })}</h2>
            <p>{t({ en: "In Graph, you plug in your sources, join them, filter them, and the result lands in your team’s apps. Change the filter below or move a block: it is a real computation, on the 360 jobs you have just seen.", fr: "Dans Graph, vous branchez vos sources, vous croisez, vous filtrez, et le résultat arrive dans les applications de votre équipe. Changez le filtre ci-dessous ou déplacez un bloc : c’est un vrai calcul, sur les 360 interventions que vous venez de voir." })}</p>
          </div>
          <GraphDemo />
        </section>

        <section id="connectors" className="lp-section lp-day">
          <div className="lp-intro">
            <h2>{t({ en: "Your tools finally talk to each other.", fr: "Vos outils parlent enfin entre eux." })}</h2>
            <p>{t({ en: "Stores, databases, mailboxes, APIs, files: each connector becomes a block in Graph. Join a Shopify order with a PostgreSQL table and a message received this morning, then send the result to your apps.", fr: "Boutiques, bases, boîtes mail, API, fichiers : chaque connecteur devient un bloc dans Graph. Vous croisez une commande Shopify avec une table PostgreSQL et un message reçu ce matin, puis le résultat part vers vos applications." })}</p>
          </div>
          <Connectors />
        </section>

        <section id="screens" className="lp-section">
          <Screens />
        </section>

        <section id="links" className="lp-section lp-day">
          <div className="lp-intro">
            <h2>{t({ en: "A database is mostly links.", fr: "Une base de données, c’est surtout des liens." })}</h2>
            <p>{t({ en: "The explorer reads foreign keys and replaces ids with names. Click an underlined value: the linked row opens, then the next one. You get from a job to its client without writing any SQL.", fr: "L’explorateur lit les clés étrangères et remplace les identifiants par des noms. Cliquez sur une valeur soulignée : la ligne liée s’ouvre, puis la suivante. D’une intervention, on remonte au client sans écrire de SQL." })}</p>
          </div>
          <LinksDemo />
        </section>

        <section id="use-cases" className="lp-section">
          <div className="lp-intro">
            <h2>{t({ en: "One hub, set up for your line of work.", fr: "Un même hub, réglé pour votre métier." })}</h2>
            <p>{t({ en: "You only turn on the apps your team needs. Here are three starting points.", fr: "Vous n’activez que les applications utiles à votre équipe. Voici trois points de départ." })}</p>
          </div>
          <UseCases />
        </section>

        <section id="control" className="lp-section lp-control">
          <div className="lp-intro">
            <h2>{t({ en: "On your premises, under your control.", fr: "Chez vous, sous votre contrôle." })}</h2>
          </div>
          <dl>{CONTROL.map((item) => <div key={item.title.en}><dt>{t(item.title)}</dt><dd>{t(item.text)}</dd></div>)}</dl>
        </section>

        <section id="contact" className="lp-end">
          <Cloud />
          <p ref={signatureRef} className="lp-signature"><Star3D />Polarstar</p>
          <Join />
        </section>
      </main>

      <footer className="lp-foot">
        <span>© {new Date().getFullYear()} Polarstar. {t({ en: "All rights reserved.", fr: "Tous droits réservés." })}</span>
      </footer>
    </ScrollArea>
  );
}
