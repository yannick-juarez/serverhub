import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { IconType } from "react-icons";
import { FaAndroid, FaApple } from "react-icons/fa";
import { HiArrowLeft, HiArrowRight } from "react-icons/hi2";
import { LuAppWindow, LuBot, LuBox, LuBraces, LuBrainCircuit, LuContainer, LuDatabase, LuGlobe, LuHandshake, LuLayers, LuPenTool, LuServer, LuShieldCheck, LuTable2 } from "react-icons/lu";
import { ApiError } from "../../api/http";
import { sendLead, type LeadKind } from "../../api/leads";
import { useLang, type Text } from "./lang";
import { revealInScrollArea } from "../../ui/scrollArea";

type Field = { name: string; label: Text; type?: string; autoComplete?: string; placeholder?: string; optional?: boolean; max: number };
const NAME: Field = { name: "name", label: { en: "Name", fr: "Nom" }, autoComplete: "name", max: 120 };
const EMAIL: Field = { name: "email", label: { en: "Email", fr: "E-mail" }, type: "email", autoComplete: "email", max: 200 };

const WAYS: { kind: LeadKind; tab: Text; title: Text; text: string | Text; fields: Field[]; action: Text; sent: string | Text }[] = [
  {
    kind: "demo", tab: { en: "Book a demo", fr: "Demander une démo" }, title: { en: "Let’s look at your data together", fr: "Voyons vos données ensemble" }, text: { en: "We show you Polarstar, with a case close to yours.", fr: "On vous montre Polarstar, avec un cas proche du vôtre." },
    fields: [NAME, EMAIL], action: { en: "Book a demo", fr: "Demander une démo" }, sent: { en: "Request sent. We will write to you to arrange a time.", fr: "Demande envoyée. Nous vous écrirons pour convenir d’un moment." },
  },
  {
    kind: "access", tab: { en: "Sign up", fr: "S’inscrire" }, title: { en: "Open an account", fr: "Ouvrir un compte" }, text: { en: "Your name, an email address and a password. You then create your first environment and invite your team to it.", fr: "Votre nom, une adresse e-mail et un mot de passe. Vous créez ensuite votre premier environnement et y invitez votre équipe." },
    fields: [], action: { en: "Create my account", fr: "Créer mon compte" }, sent: "",
  },
  {
    kind: "career", tab: { en: "Join the team", fr: "Rejoindre l’équipe" }, title: { en: "Join the team", fr: "Rejoindre l’équipe" }, text: "",
    fields: [NAME, EMAIL, { name: "link", label: { en: "Link to your résumé (optional)", fr: "Lien vers votre CV (facultatif)" }, type: "url", placeholder: "https://", optional: true, max: 500 }],
    action: { en: "Apply", fr: "Postuler" }, sent: { en: "Application sent. Thank you, we will read it carefully.", fr: "Candidature envoyée. Merci, nous la lirons avec attention." },
  },
];

const PLACES = { en: "Paris, Lyon or remote", fr: "Paris, Lyon ou Remote" };
/** One colour per field: web, mobile, 3D, data, AI, infrastructure, design, customers. */
const JOBS: { title: string; Icon: IconType; color: string; text: string | Text }[] = [
  { title: "Senior Backend Engineer", Icon: LuServer, color: "#6F7DF2", text: "Node.js, TypeScript, PostgreSQL" },
  { title: "Senior Frontend Engineer", Icon: LuAppWindow, color: "#6F7DF2", text: "React, TypeScript, Canvas" },
  { title: "JavaScript Engineer, Graph", Icon: LuBraces, color: "#6F7DF2", text: { en: "Computation engine, Web Workers", fr: "Moteur de calcul, Web Workers" } },
  { title: "Full-Stack Web Engineer", Icon: LuLayers, color: "#6F7DF2", text: { en: "React, Node.js, REST APIs", fr: "React, Node.js, API REST" } },
  { title: "iOS Engineer", Icon: FaApple, color: "#ec4899", text: "Swift, SwiftUI, MapKit" },
  { title: "Android Engineer", Icon: FaAndroid, color: "#ec4899", text: "Kotlin, Jetpack Compose" },
  { title: "3D Graphics Engineer", Icon: LuBox, color: "#06b6d4", text: "WebGL, Three.js, CesiumJS" },
  { title: "Geospatial Engineer", Icon: LuGlobe, color: "#06b6d4", text: { en: "PostGIS, imagery, trajectories", fr: "PostGIS, imagerie, trajectoires" } },
  { title: "Data Engineer", Icon: LuDatabase, color: "#eab308", text: { en: "SQL, Python, real-time streams", fr: "SQL, Python, flux temps réel" } },
  { title: "Data Analyst", Icon: LuTable2, color: "#eab308", text: { en: "SQL, modelling, visualization", fr: "SQL, modélisation, visualisation" } },
  { title: "Machine Learning Engineer", Icon: LuBrainCircuit, color: "#8b5cf6", text: "PyTorch, ONNX, vision" },
  { title: "Applied AI Engineer", Icon: LuBot, color: "#8b5cf6", text: { en: "Agents, LLMs, evaluation", fr: "Agents, LLM, évaluation" } },
  { title: "DevOps Engineer", Icon: LuContainer, color: "#22c55e", text: { en: "Linux, CI/CD, monitoring", fr: "Linux, CI/CD, supervision" } },
  { title: "Security Engineer", Icon: LuShieldCheck, color: "#22c55e", text: { en: "Audits, encryption, access", fr: "Audit, chiffrement, accès" } },
  { title: "Product Designer, UI/UX", Icon: LuPenTool, color: "#f97316", text: { en: "Figma, design systems, research", fr: "Figma, design system, recherche" } },
  { title: "Forward Deployed Engineer", Icon: LuHandshake, color: "#ef4444", text: { en: "Integration at customer sites", fr: "Intégration chez les clients" } },
];

/** The three ways in, as tabs above the cloud: a demo, an account, or a job to pick first. The form floats on the right; a job's replaces the list. */
export default function Join() {
  const { t } = useLang();
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [kind, setKind] = useState<LeadKind>("demo");
  const [job, setJob] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<Text | null>(null);
  const way = WAYS.find((item) => item.kind === kind)!;
  const career = kind === "career";

  // The form takes the place of the job just pressed: the keyboard focus and the view follow.
  useEffect(() => {
    if (!job) return;
    panelRef.current?.focus({ preventScroll: true });
    revealInScrollArea(panelRef.current);
  }, [job]);

  const choose = (next: LeadKind, nextJob: string | null = null) => { setKind(next); setJob(nextJob); setStatus("idle"); setError(null); };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value)]));
    setStatus("sending");
    setError(null);
    try {
      await sendLead({ ...values, ...(job ? { role: job } : {}), kind });
      setStatus("sent");
    } catch (reason) {
      setStatus("idle");
      const code = reason instanceof ApiError ? reason.status : 0;
      setError(code === 429 ? { en: "Too many requests from your connection. Try again in an hour.", fr: "Trop d’envois depuis votre connexion. Réessayez dans une heure." }
        : code !== 400 ? { en: "Your request could not be sent. Try again in a moment.", fr: "L’envoi n’a pas abouti. Réessayez dans un instant." }
          : career ? { en: "Check the email address and the link, then send again.", fr: "Vérifiez l’adresse e-mail et le lien, puis renvoyez." }
            : { en: "Check the email address, then send again.", fr: "Vérifiez l’adresse e-mail, puis renvoyez." });
    }
  };

  return (
    <div className="lp-join">
      <div className="lp-tabs" role="group" aria-label={t({ en: "What would you like to do?", fr: "Que souhaitez-vous faire ?" })}>
        {WAYS.map((item) => (
          <button key={item.kind} type="button" aria-pressed={item.kind === kind} disabled={status === "sending"} onClick={() => choose(item.kind)}>{t(item.tab)}<i aria-hidden="true"><b /></i></button>
        ))}
      </div>
      <div className="lp-ways">
        {career && !job && (
          <div className="lp-openings">
            <h3>{t({ en: "Open positions", fr: "Postes à pourvoir" })}</h3>
            <div className="lp-jobs" role="group" aria-label={t({ en: "Choose a position", fr: "Choisir un poste" })}>
              {JOBS.map((item) => (
                <button key={item.title} type="button" style={{ "--tint": item.color } as CSSProperties} onClick={() => choose("career", item.title)}>
                  <i aria-hidden="true"><item.Icon /></i>
                  <strong>{item.title}</strong><span>{t(item.text)}</span><em>{t(PLACES)}<HiArrowRight aria-hidden="true" /></em>
                </button>
              ))}
            </div>
          </div>
        )}
        {(!career || job) && (
          <div ref={panelRef} key={career ? "career" : "contact"} className="lp-panel" tabIndex={-1}>
            {job && <button type="button" className="lp-back" disabled={status === "sending"} onClick={() => choose("career")}><HiArrowLeft aria-hidden="true" />{t({ en: "All positions", fr: "Tous les postes" })}</button>}
            <h3>{job ?? t(way.title)}</h3>
            {kind === "access" ? <>
              <p>{t(way.text)}</p>
              <p><Link to="/signup" className="lp-button">{t(way.action)}</Link></p>
              <small>{t({ en: "Got an invitation by email? Open its link instead.", fr: "Une invitation reçue par e-mail ? Ouvrez plutôt son lien." })}</small>
            </> : status === "sent" ? <p role="status">{t(way.sent)}</p> : (
              <form onSubmit={(event) => void submit(event)} aria-label={job ? `${t({ en: "Apply:", fr: "Postuler :" })} ${job}` : t(way.tab)}>
                <p>{job ? `${t(JOBS.find((item) => item.title === job)?.text ?? "")}. ${t(PLACES)}.` : t(way.text)}</p>
                {way.fields.map((field) => {
                  const props = { id: `${id}-${field.name}`, name: field.name, required: !field.optional, maxLength: field.max, autoComplete: field.autoComplete, placeholder: field.placeholder };
                  return (
                    <div key={field.name} className="lp-field">
                      <label htmlFor={props.id}>{t(field.label)}</label>
                      <input {...props} type={field.type ?? "text"} />
                    </div>
                  );
                })}
                {/* A trap for robots: hidden from everyone else. */}
                <input className="lp-trap" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
                <button type="submit" className="lp-button" disabled={status === "sending"}>{t(status === "sending" ? { en: "Sending…", fr: "Envoi…" } : way.action)}</button>
                <small role={error ? "alert" : undefined}>{t(error ?? { en: "Your details are only used to reply to you.", fr: "Vos informations servent seulement à vous répondre." })}</small>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
