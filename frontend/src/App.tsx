import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import AppLoading from "./components/AppLoading";
import { apps } from "./apps/index";
import SettingsPage from "./core/settings/page";
import UpdatingPage from "./pages/Updating";
import { getPreferences, type PreferencesResponse } from "./api/settings";
import { APP_PREFERENCES_UPDATED_EVENT, getAppEnabledMap, isAppEnabled, type AppFlagMap } from "./core/applications/preferences";
import Viewer from "./pages/Viewer";
const FlirPage = lazy(() => import("./apps/feeds/flir-page"));
import AccountProvider from "./core/account/AccountProvider";
import { EnvironmentProvider } from "./core/environments/EnvironmentProvider";
import ToasterProvider from "./ui/Toaster";
import CopilotProvider from "./core/copilot/CopilotProvider";
import { useEnvironments } from "./core/environments/context";
import { environmentHomePath } from "./core/environments/apps";
import { SplashHold, SplashReady } from "./splash/Splash";
import InvitePage from "./core/environments/InvitePage";

const EnvironmentHome = ({ enabledMap }: { enabledMap: AppFlagMap }) => {
  const { active, isAppEnabled: isOpen } = useEnvironments();
  return <Navigate to={environmentHomePath(active, (appId) => isOpen(appId) && isAppEnabled(appId, enabledMap))} replace />;
};

/** The login, the landing page and the sign-up are a separate bundle (site.tsx), the only one served without a session: load it. */
function PublicPage() {
  useEffect(() => window.location.reload(), []);
  return <SplashHold />;
}

/** Old app URLs (bookmarks, last visited page) keep working: same query and hash, new path. */
function RenamedRoute({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

/** The Database app became Table: /database/:sourceId keeps opening the same source. */
function DatabaseToTable() {
  const { sourceId } = useParams<{ sourceId?: string }>();
  return <RenamedRoute to={sourceId ? `/table/${encodeURIComponent(sourceId)}` : "/table"} />;
}

/** Routes of the active environment: which apps are installed is its own choice. */
function EnvironmentRoutes() {
  const { active } = useEnvironments();
  const environmentId = active?.id;
  const [preferences, setPreferences] = useState<PreferencesResponse | null>(null);

  useEffect(() => {
    if (!environmentId) return;
    let cancelled = false;

    const loadPreferences = async () => {
      try {
        const data = await getPreferences();
        if (!cancelled) {
          setPreferences(data);
        }
      } catch {
        if (!cancelled) {
          setPreferences(null);
        }
      }
    };

    void loadPreferences();
    // Installing or uninstalling an app in Apps adds or removes its routes right away.
    const onUpdated = (event: Event) => setPreferences((event as CustomEvent<PreferencesResponse>).detail);
    window.addEventListener(APP_PREFERENCES_UPDATED_EVENT, onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(APP_PREFERENCES_UPDATED_EVENT, onUpdated);
    };
  }, [environmentId]);

  const enabledMap = useMemo(() => getAppEnabledMap(preferences), [preferences]);

  const appRoutes = apps.flatMap((app) => {
    if (!isAppEnabled(app.id, enabledMap)) {
      return [];
    }

    const AppPage = app.page;
    const routes = app.routes?.length ? app.routes : [app.to];

    return routes.map((path) => ({
      key: `${app.id}:${path}`,
      path,
      element: app.requiresAuth === false ? (
        <Suspense fallback={<AppLoading key={app.id} app={app} />}>
          <AppPage />
        </Suspense>
      ) : (
        <ProtectedRoute appId={app.native ? undefined : app.id} native={app.native}>
          <Suspense fallback={<AppLoading key={app.id} app={app} />}>
            <AppPage />
          </Suspense>
        </ProtectedRoute>
      ),
    }));
  });

  return (
    <Routes key={environmentId ?? "no-environment"}>
        {["/login", "/landing", "/signup", "/forgot-password", "/reset/:token", "/verify/:token", "/open-app/:challenge"].map((path) => <Route key={path} path={path} element={<PublicPage />} />)}
        {/* Outside ProtectedRoute: the person invited may not belong to any environment yet. */}
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route path="/folders" element={<RenamedRoute to="/files" />} />
        {/* Camera is now the local webcam source inside Feeds. */}
        <Route path="/cam" element={<Navigate to="/feeds?source=webcam" replace />} />
        {/* Monitoring is now a Settings sub-app; scheduled jobs (cron) are one of its sections. */}
        <Route path="/monitoring" element={<RenamedRoute to="/settings/monitoring" />} />
        <Route path="/cron" element={<Navigate to="/settings/monitoring?section=tasks" replace />} />
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <EnvironmentHome enabledMap={enabledMap} />
            </ProtectedRoute>
          }
        />
        {/* Apps (installed apps and catalogue) left Settings: it is an app of the shell, at /apps. */}
        <Route path="/applications" element={<RenamedRoute to="/apps" />} />
        <Route path="/settings/apps" element={<RenamedRoute to="/apps" />} />
        {/* Environments was split into Environment, Users and Applications. */}
        <Route path="/settings/environments" element={<RenamedRoute to="/settings/environment" />} />
        <Route
          path="/settings"
          element={
            <ProtectedRoute>
              <SettingsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings/:section"
          element={
            <ProtectedRoute>
              <SettingsPage />
            </ProtectedRoute>
          }
        />
        {["/viewer", "/viewer/:dossierId"].map((path) => (
          <Route
            key={path}
            path={path}
            element={
              <ProtectedRoute>
                <Viewer />
              </ProtectedRoute>
            }
          />
        ))}
        <Route path="/updating" element={<UpdatingPage />} />
        <Route path="/calendar" element={<Navigate to="/planning" replace />} />
        {/* Sources was part of Settings before it became an app. */}
        <Route path="/settings/sources" element={<RenamedRoute to="/sources" />} />
        <Route path="/data-sources" element={<Navigate to="/sources" replace />} />
        <Route path="/database" element={<DatabaseToTable />} />
        <Route path="/database/:sourceId" element={<DatabaseToTable />} />
        <Route
          path="/flir"
          element={
            <ProtectedRoute appId="feeds" standalone>
              <Suspense fallback={<div className="fixed inset-0 bg-black" role="status" aria-label="Loading FLIR view"><SplashHold /></div>}>
                <FlirPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        {appRoutes.map((appRoute) => (
          <Route key={appRoute.key} path={appRoute.path} element={appRoute.element} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function App() {
  return (
    <AccountProvider>
      <SplashReady />
      <ToasterProvider>
        <EnvironmentProvider>
          <CopilotProvider>
            <EnvironmentRoutes />
          </CopilotProvider>
        </EnvironmentProvider>
      </ToasterProvider>
    </AccountProvider>
  );
}

export default App;