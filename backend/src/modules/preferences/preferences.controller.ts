import type { Request, Response } from 'express';
import { ENVIRONMENT_HEADER } from '../../middleware/environment';
import {
  ENVIRONMENT_PREFERENCE_KEYS,
  EnvironmentError,
  readEnvironmentPreferences,
  resolveRequestEnvironment,
  writeEnvironmentPreferences,
  type EnvironmentAccess,
} from '../environments/environments.service';
import { readStorage, type PlatformPreferences } from '../storage/storage.service';
import { displayNames } from '../accounts/profiles.service';
import { getPreferences, patchPreferences } from './preferences.service';

const isEnvironmentKey = (key: string): boolean => ENVIRONMENT_PREFERENCE_KEYS.includes(key);

const requestEnvironment = (req: Request): EnvironmentAccess =>
  resolveRequestEnvironment(req.user!, req.header(ENVIRONMENT_HEADER)?.trim() || undefined);

/** Platform preferences are also read without a (valid) environment, e.g. before joining a first one. */
function readableEnvironmentId(req: Request): string | null {
  try {
    return requestEnvironment(req).id;
  } catch (error) {
    if (error instanceof EnvironmentError) return null;
    throw error;
  }
}

/**
 * The platform preferences, with those of the environment in place of the values once shared by all of them. Only
 * administrators see everything: the others get what the shell needs, their own entries and the names of people they know.
 */
async function visiblePreferences(req: Request, platform: PlatformPreferences, environmentId: string | null): Promise<Record<string, unknown>> {
  const admin = req.user!.is_admin;
  const own = new Map(await Promise.all(Object.keys(platform).map(async (key) => [key, key.startsWith('messages.') ? await isOwnKey(key, req) : false] as const)));
  const shown = Object.entries(platform).filter(([key]) => !isEnvironmentKey(key)
    && (admin || (key.startsWith('messages.') ? own.get(key) : !['filesRoot', 'filesExtraRoots'].includes(key))));
  return {
    ...Object.fromEntries(shown),
    ...(environmentId ? readEnvironmentPreferences(environmentId) : {}),
    userDisplayNames: displayNames(req.user!),
  };
}

export async function handleGetPreferences(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await visiblePreferences(req, await getPreferences(), readableEnvironmentId(req)) });
}

/** The only platform preferences people keep for themselves: `messages.returnToSend.<their id>.<environment>`. */
async function isOwnKey(key: string, req: Request): Promise<boolean> {
  const user = (await readStorage()).users.find((item) => item.username.toLowerCase() === req.user!.username.toLowerCase());
  return Boolean(user) && key.startsWith(`messages.returnToSend.${encodeURIComponent(user!.user_id)}.`);
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** What the request may change of the environment's preferences: its apps with that permission, the dock order for oneself. */
function environmentPatchOf(req: Request, environment: EnvironmentAccess, entries: [string, unknown][]): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (key === 'sideDockNavOrderByUser') {
      const username = req.user!.username.toLowerCase();
      const order = isRecord(value) ? value[username] : undefined;
      if (!Array.isArray(order) || order.length > 200 || order.some((id) => typeof id !== 'string' || id.length > 100)) throw new EnvironmentError('Invalid dock order.');
      const saved = readEnvironmentPreferences(environment.id)[key];
      patch[key] = { ...(isRecord(saved) ? saved : {}), [username]: order };
    } else if (environment.permissions.settings.includes('apps')) patch[key] = value;
    else throw new EnvironmentError('Your group cannot change the apps of this environment.', 403, 'ENVIRONMENT_PERMISSION');
  }
  return patch;
}

export async function handlePatchPreferences(req: Request, res: Response): Promise<void> {
  const entries = Object.entries((req.body ?? {}) as Record<string, unknown>);
  const environmentEntries = entries.filter(([key]) => isEnvironmentKey(key));
  const platformEntries = entries.filter(([key]) => !isEnvironmentKey(key));
  if (!req.user?.is_admin) {
    for (const [key, value] of platformEntries) {
      if (typeof value === 'boolean' && await isOwnKey(key, req)) continue;
      res.status(403).json({ success: false, error: 'Only a platform administrator can change these settings.' });
      return;
    }
  }

  let environmentId: string | null;
  let environmentPatch: Record<string, unknown> = {};
  try {
    if (environmentEntries.length) {
      const environment = requestEnvironment(req);
      environmentPatch = environmentPatchOf(req, environment, environmentEntries);
      environmentId = environment.id;
    } else environmentId = readableEnvironmentId(req);
  } catch (error) {
    if (!(error instanceof EnvironmentError)) throw error;
    res.status(error.statusCode).json({ success: false, error: error.message, code: error.code });
    return;
  }
  const platform = platformEntries.length ? await patchPreferences(Object.fromEntries(platformEntries)) : await getPreferences();
  if (environmentId && environmentEntries.length) writeEnvironmentPreferences(environmentId, environmentPatch);
  res.json({ success: true, data: await visiblePreferences(req, platform, environmentId) });
}
