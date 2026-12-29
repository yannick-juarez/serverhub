import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useEnvironments } from "./context";
import { EnvironmentSetupPanel } from "./EnvironmentSetup";
import PublicEnvironments from "./PublicEnvironments";
import { environmentHomePath } from "./apps";
import { inEnvironment } from "./permissions";
import { SplashHold } from "../../splash/Splash";

const Shell = ({ children, dotGrid = false }: { children: ReactNode; dotGrid?: boolean }) => (
  <div
    className="flex h-screen w-screen items-center justify-center bg-black/40 p-6 text-white"
    style={dotGrid ? {
      backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)",
      backgroundSize: "26px 26px",
    } : undefined}
  >
    <div className="w-full max-w-md rounded-2xl border border-white/10 bg-black/60 p-6 shadow-2xl backdrop-blur-lg">{children}</div>
  </div>
);

export const EnvironmentLoading = () => (
  <div className="flex h-screen w-screen items-center justify-center text-sm text-white/60"><SplashHold />Chargement de l'environnement…</div>
);

export const EnvironmentLoadError = ({ message, onRetry }: { message: string | null; onRetry: () => void }) => (
  <Shell dotGrid>
    <div className="relative overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-52 w-52 rounded-full bg-rose-500/10 blur-3xl" />
      <div className="relative">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-400/10 text-rose-200">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5">
            <path d="M12 8v4m0 4h.01M10.3 3.9 1.8 18.6A1.6 1.6 0 0 0 3.2 21h17.6a1.6 1.6 0 0 0 1.4-2.4L13.7 3.9a1.9 1.9 0 0 0-3.4 0Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>

        <h1 className="mt-6 text-2xl font-semibold tracking-tight">Environnements indisponibles</h1>
        <p className="mt-3 text-sm leading-6 text-white/65">
          Le serveur n’a pas pu récupérer vos environnements. Vous pouvez réessayer maintenant ; si le problème persiste,
          contactez votre administrateur.
        </p>

        <div role="alert" className="mt-5 rounded-xl border border-white/10 bg-white/[0.04] p-4">
          <p className="text-xs font-medium text-white/45">Détail technique</p>
          <p className="mt-1.5 break-words font-mono text-sm text-white/80">{message ?? "Une erreur est survenue."}</p>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-white/40">Vos espaces seront de nouveau accessibles dès que le service répondra.</p>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
              <path d="M16.25 8.25A6.5 6.5 0 0 0 4.8 5.2L3.25 6.75m0 0V3.5m0 3.25H6.5m-2.75 2A6.5 6.5 0 0 0 15.2 14.8l1.55-1.55m0 0v3.25m0-3.25H13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Réessayer
          </button>
        </div>
      </div>
    </div>
  </Shell>
);

/** Shown when the user belongs to no environment yet: join a public one, or create the first. */
export const EnvironmentOnboarding = () => {
  const { activateEnvironment } = useEnvironments();
  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-black p-4 text-white">
      <EnvironmentSetupPanel />
      <PublicEnvironments onJoined={activateEnvironment} className="w-full max-w-xl" />
    </div>
  );
};

export const AppDisabledPanel = ({ appId }: { appId: string }) => {
  const { active, canSet, isAppEnabled } = useEnvironments();
  const forbidden = Boolean(active && inEnvironment(active, appId));
  return (
    <div className="flex h-full w-full items-center justify-center p-6 text-white">
      <div className="max-w-md text-center">
        <h1 className="text-lg font-semibold">Application indisponible</h1>
        <p className="mt-2 text-sm text-white/60">
          {forbidden
            ? `Votre groupe${active?.group ? ` (${active.group.name})` : ""} n’a pas accès à cette application dans « ${active?.name} ». Demandez-le à une personne qui administre l’environnement.`
            : `Cette application n’est pas activée dans l’environnement « ${active?.name} ».`}
          {!forbidden && canSet("apps") ? " Vous pouvez l'activer dans les réglages de l'environnement." : ""}
        </p>
        <div className="mt-4 flex justify-center gap-2 text-sm">
          <Link to={environmentHomePath(active, isAppEnabled)} className="rounded-md border border-white/15 px-3 py-1.5 hover:bg-white/10">
            Retour
          </Link>
          {!forbidden && canSet("apps") ? (
            <Link to="/settings/applications" className="rounded-md bg-white px-3 py-1.5 font-semibold text-black">
              Gérer les applications
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
};
