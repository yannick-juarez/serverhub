import { Navigate, useLocation } from "react-router-dom";
import Cookies from "js-cookie";

import { useEffect, type ReactNode } from "react";

import Header from "./Header";
import SideDock from "./SideDock";
import Footer from "./Footer";
import AppHeaderProvider from "./Header/AppHeaderProvider";
import MediaViewerProvider from "./MediaViewer/MediaViewer";
import DisplaySettingsProvider from "../core/DisplaySettingsProvider";

import { useEnvironments } from "../core/environments/context";
import { bannerInTitleBar, useTitleBarBanner } from "../core/titleBarBanner";
import { saveLastVisitedPath } from "../core/lastVisitedPath";
import {
  AppDisabledPanel,
  EnvironmentLoadError,
  EnvironmentLoading,
  EnvironmentOnboarding,
} from "../core/environments/EnvironmentScreens";

type ProtectedRouteProps = {
  children: ReactNode;
  opaque?: boolean;
  /** Application rendered by this route; it is replaced by a notice when disabled in the active environment. */
  appId?: string;
  standalone?: boolean;
  /** Part of the shell (the Desktop): a status bar without app title or menus, filling the screen, never disabled. */
  native?: boolean;
};

const ProtectedRoute = ({ children, opaque = true, appId, standalone = false, native = false }: ProtectedRouteProps) => {
  opaque = opaque ?? true;

  const token = Cookies.get("token");
  const { status, error, active, refresh, isAppEnabled } = useEnvironments();
  const { pathname, search, hash } = useLocation();
  const environmentBanner = active?.banner ?? null;
  const selectedBanner = bannerInTitleBar ? null : environmentBanner;
  useTitleBarBanner(token && status === "ready" && !standalone ? environmentBanner : null);

  const isFooterVisible = false;
  const isContained = native || ["situations", "map", "sat", "graph", "feeds", "globe"].includes(appId ?? "");
  const canVisit = Boolean(token && status === "ready" && active && (!appId || isAppEnabled(appId)));

  useEffect(() => {
    if (canVisit) {
      saveLastVisitedPath(Cookies.get("user") ?? "", pathname + search + hash);
    }
  }, [canVisit, pathname, search, hash]);

  if (!token) {
    return <Navigate to="/login" />;
  }

  // Nothing environment-scoped may load before the active environment is known.
  if (status === "idle" || status === "loading") return <EnvironmentLoading />;
  if (status === "error") return <EnvironmentLoadError message={error} onRetry={() => void refresh()} />;
  if (!active) return <EnvironmentOnboarding />;
  if (standalone) return appId && !isAppEnabled(appId) ? <AppDisabledPanel appId={appId} /> : <>{children}</>;

  return <DisplaySettingsProvider><AppHeaderProvider><MediaViewerProvider><div className="h-screen w-screen">
    <div className="flex flex-col gap-0 h-full w-screen">
      { selectedBanner &&
        <div data-app-chrome="banner" className={`w-full ${selectedBanner.background} z-50 text-xs text-center fixed ${selectedBanner.foreground}`}>
            {selectedBanner.label}
        </div>
      }
      <div className="flex h-full min-h-0 w-full flex-row">
        <SideDock className={selectedBanner ? "mt-4 h-[calc(100vh-1rem)]" : "h-screen"} />
        <div className={`flex h-full min-h-0 min-w-0 w-full flex-col ${selectedBanner ? "pt-4" : ""}`}>
          <Header opaque={opaque} statusOnly={native} />
          <div className={`min-h-0 flex-1 ${isContained ? "overflow-hidden" : "overflow-y-auto"}`}>
            {appId && !isAppEnabled(appId) ? <AppDisabledPanel appId={appId} /> : children}
          </div>
          {isFooterVisible && <Footer />}
        </div>
      </div>
    </div>
  </div></MediaViewerProvider></AppHeaderProvider></DisplaySettingsProvider>;
}

export default ProtectedRoute;