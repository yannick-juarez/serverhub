import type { NextFunction, Request, Response } from 'express';
import {
  EnvironmentError,
  getEnvironmentAccess,
  resolveRequestEnvironment,
  type EnvironmentAccess,
} from '../modules/environments/environments.service';
import { appLevel, isAppEnabled, levelAllows, type AppLevel, type SettingsArea } from '../modules/environments/permissions';

declare global {
  namespace Express {
    interface Request {
      environment?: EnvironmentAccess;
    }
  }
}

export const ENVIRONMENT_HEADER = 'x-environment-id';

function sendEnvironmentError(res: Response, error: EnvironmentError): void {
  res.status(error.statusCode).json({ success: false, error: error.message, code: error.code });
}

/**
 * Resolves the active environment from the `X-Environment-Id` header (falling back to the first accessible one)
 * and verifies that the authenticated user can access it. Must run after `requireAuth`.
 */
export function requireEnvironment(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ success: false, error: 'Authentication required.' });
    return;
  }
  try {
    const requested = req.header(ENVIRONMENT_HEADER)?.trim();
    req.environment = resolveRequestEnvironment(req.user, requested || undefined);
    next();
  } catch (error) {
    if (error instanceof EnvironmentError) sendEnvironmentError(res, error);
    else next(error);
  }
}

/**
 * `router.param` handler for routes that carry the environment in their path (e.g. `/workspaces/:workspaceId`):
 * validates access to that environment and that `appId` is enabled in it.
 */
export function environmentParam(appId: string) {
  const appGuard = requireEnvironmentApp(appId);
  return (req: Request, res: Response, next: NextFunction, environmentId: string): void => {
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Authentication required.' });
      return;
    }
    try {
      req.environment = getEnvironmentAccess(req.user, environmentId);
    } catch (error) {
      if (error instanceof EnvironmentError) sendEnvironmentError(res, error);
      else next(error);
      return;
    }
    appGuard(req, res, next);
  };
}

/**
 * Requests that change nothing although they are not GETs, or only what the reader sees of the data (read marks):
 * open to a read-only member. Matched against the path under /api.
 */
const READ_REQUESTS: RegExp[] = [
  /^\/files\/archive\/download$/, /^\/media\/ticket\//, /^\/calendar\/plan\/preview$/,
  /^\/messages\/workspaces\/[^/]+\/conversations\/[^/]+\/[^/]+\/read$/,
  /^\/mail\/accounts\/[^/]+\/flags$/, /^\/mail\/graph-state$/,
  // Names of the rows other tables point to.
  /^\/db\/sources\/[^/]+\/labels$/,
  // Runs the graph as it is saved, whatever document is sent (see graphs.controller).
  /^\/graphs\/(run|export)$/, /^\/graphs\/[^/]+\/outputs\/[^/]+\/match$/,
];

/** The level a request needs in the app it belongs to. */
function neededLevel(req: Request): AppLevel {
  if (req.method === 'GET' || req.method === 'HEAD') return 'read';
  const path = req.originalUrl.split('?')[0].replace(/^\/api(?=\/)/, '').replace(/\/+$/, '');
  return READ_REQUESTS.some((pattern) => pattern.test(path)) ? 'read' : 'write';
}

/** True when the member may make this request in one of these apps. */
export function allowsRequest(req: Request, ...appIds: string[]): boolean {
  const { environment } = req;
  return Boolean(environment && appIds.some((id) => levelAllows(appLevel(environment, id), neededLevel(req))));
}

/** Refuses a request to an app the environment does not have, or that the member's group does not open to it. */
export function refuseApp(req: Request, res: Response, appId: string): void {
  const environment = req.environment!;
  const [code, error] = !isAppEnabled(environment, appId)
    ? ['APP_DISABLED', `The app “${appId}” is not available in the environment “${environment.name}”.`]
    : appLevel(environment, appId) === 'none'
      ? ['APP_FORBIDDEN', `Your group has no access to the app “${appId}” in “${environment.name}”.`]
      : ['APP_READ_ONLY', 'You have read-only access to this app.'];
  res.status(403).json({ success: false, code, error });
}

export function requireEnvironmentApp(appId: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.environment || allowsRequest(req, appId)) next();
    else refuseApp(req, res, appId);
  };
}

export const canSet = (req: Request, area: SettingsArea): boolean => req.environment?.permissions.settings.includes(area) === true;

/** Environment id of a request handled behind `requireEnvironment`. */
export function environmentIdOf(req: Request): string {
  if (!req.environment) throw new EnvironmentError('Environnement actif requis.', 400, 'ENVIRONMENT_REQUIRED');
  return req.environment.id;
}
