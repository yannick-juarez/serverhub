import { parseImage } from '../accounts/profiles.service';
import type { Request, Response } from 'express';
import * as service from './environments.service';
import * as groups from './groups.service';
import { parsePermissions } from './permissions';
import type { EnvironmentActor, EnvironmentBanner, EnvironmentInput, EnvironmentRole, EnvironmentVisibility } from './environments.service';
import { createWorkspaceChannel } from '../messages/messages.service';
import { createCalendar } from '../calendar/calendar.service';

const { EnvironmentError } = service;
const APP_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new EnvironmentError('A JSON object is required.');
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max: number, required = false): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new EnvironmentError(`${field}: ${required ? 'non-empty text' : 'text'} required (maximum ${max} characters).`);
  }
  return value.trim();
}

function parseBanner(value: unknown): EnvironmentBanner | null {
  if (value === null) return null;
  const banner = object(value);
  const parsed = {
    label: text(banner.label, 'Banner text', 200, true),
    background: text(banner.background, 'Banner background', 40, true),
    foreground: text(banner.foreground, 'Banner foreground', 40, true),
  };
  if (!/^bg-[a-z]+(-\d{2,3})?$/.test(parsed.background) || !/^text-[a-z]+(-\d{2,3})?$/.test(parsed.foreground)) {
    throw new EnvironmentError('Invalid banner colors.');
  }
  return parsed;
}

function parseApps(value: unknown): string[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > 100) throw new EnvironmentError('Invalid application list.');
  const apps = value.map((item) => {
    if (typeof item !== 'string' || !APP_ID_PATTERN.test(item)) throw new EnvironmentError('Invalid application ID.');
    return item;
  });
  return [...new Set(apps)];
}

function parseVisibility(value: unknown): EnvironmentVisibility {
  if (value !== 'private' && value !== 'public') throw new EnvironmentError('Invalid visibility (private or public).');
  return value;
}

/** The apps chosen at creation, as the preferences the Apps page edits afterwards. */
function parseAppPreferences(body: unknown): Record<string, unknown> {
  const value = object(body);
  const preferences: Record<string, unknown> = {};
  for (const [key, list] of [['appEnabledById', value.uninstalledApps], ['appVisibilityById', value.hiddenApps]] as const) {
    const ids = parseApps(list ?? []) ?? [];
    if (ids.length) preferences[key] = Object.fromEntries(ids.map((id) => [id, false]));
  }
  return preferences;
}

function parseColor(value: unknown): string {
  const color = text(value, 'Color', 7, true).toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(color)) throw new EnvironmentError('A hexadecimal color (#rrggbb) is required.');
  return color;
}

function parseGroup(body: unknown): Partial<groups.GroupInput> {
  const value = object(body);
  const patch: Partial<groups.GroupInput> = {};
  if ('name' in value) patch.name = text(value.name, 'Group name', 40, true);
  if ('description' in value) patch.description = text(value.description, 'Group description', 200);
  if ('color' in value) patch.color = parseColor(value.color);
  if ('permissions' in value) {
    const permissions = parsePermissions(value.permissions);
    if (!permissions) throw new EnvironmentError('Invalid permissions.');
    patch.permissions = permissions;
  }
  return patch;
}

function parseNewGroup(body: unknown): groups.GroupInput {
  const { name, description = '', color = '#6b7280', permissions } = parseGroup(body);
  if (!name || !permissions) throw new EnvironmentError('A group needs a name and permissions.');
  return { name, description, color, permissions };
}

/** Absent or null: the default group. */
export function parseGroupId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value) throw new EnvironmentError('Invalid group.');
  return value;
}

function parseEnvironmentPatch(body: unknown): Partial<EnvironmentInput> {
  const value = object(body);
  const patch: Partial<EnvironmentInput> = {};
  if ('name' in value) patch.name = text(value.name, 'Name', 60, true);
  if ('description' in value) patch.description = text(value.description, 'Description', 500);
  if ('color' in value) patch.color = parseColor(value.color);
  if ('icon' in value) patch.icon = value.icon === null ? null : parseImage(value.icon);
  if ('visibility' in value) patch.visibility = parseVisibility(value.visibility);
  if ('serverAccess' in value) {
    if (typeof value.serverAccess !== 'boolean') throw new EnvironmentError('serverAccess must be true or false.');
    patch.serverAccess = value.serverAccess;
  }
  if ('banner' in value) patch.banner = parseBanner(value.banner);
  if ('apps' in value) patch.apps = parseApps(value.apps);
  return patch;
}

export function parseRole(value: unknown): EnvironmentRole {
  if (value !== 'admin' && value !== 'member') throw new EnvironmentError('Invalid role (admin or member).');
  return value;
}

export function actor(req: Request): EnvironmentActor {
  if (!req.user) throw new EnvironmentError('Authentication required.', 401);
  return req.user;
}

export async function list(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.listEnvironments(actor(req)) });
}

export async function get(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.getEnvironmentAccess(actor(req), req.params.environmentId) });
}

export async function create(req: Request, res: Response): Promise<void> {
  const patch = parseEnvironmentPatch(req.body);
  if (!patch.name) throw new EnvironmentError('Name: non-empty text required.');
  const initialGroups = object(req.body).groups ?? [];
  if (!Array.isArray(initialGroups)) throw new EnvironmentError('Invalid groups.');
  const environment = service.createEnvironment(actor(req), {
    name: patch.name,
    description: patch.description ?? '',
    color: patch.color ?? '#6366f1',
    icon: patch.icon ?? null,
    visibility: patch.visibility ?? 'private',
    banner: patch.banner ?? null,
    apps: patch.apps ?? null,
  }, parseAppPreferences(req.body), initialGroups.map(parseNewGroup));
  await createWorkspaceChannel(environment.id, 'general', `Discussion générale de ${environment.name}`);
  await createCalendar({ name: environment.name, color: environment.color, description: null }, environment.id);
  res.status(201).json({ success: true, data: environment });
}

export async function update(req: Request, res: Response): Promise<void> {
  const data = service.updateEnvironment(actor(req), req.params.environmentId, parseEnvironmentPatch(req.body));
  res.json({ success: true, data });
}

export async function remove(req: Request, res: Response): Promise<void> {
  service.deleteEnvironment(actor(req), req.params.environmentId);
  res.json({ success: true, message: 'Environnement supprimé.' });
}

export async function listPublic(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.listPublicEnvironments(actor(req)) });
}

export async function joinPublic(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: service.joinPublicEnvironment(actor(req), req.params.environmentId) });
}

export async function listMembers(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.listMembers(actor(req), req.params.environmentId) });
}

export async function listInvitableUsers(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.listInvitableUsers(actor(req), req.params.environmentId) });
}

export async function addMember(req: Request, res: Response): Promise<void> {
  const body = object(req.body);
  const data = service.addMember(actor(req), req.params.environmentId, text(body.username, 'User', 64, true), parseRole(body.role ?? 'member'), parseGroupId(body.groupId));
  res.status(201).json({ success: true, data });
}

export async function updateMember(req: Request, res: Response): Promise<void> {
  const body = object(req.body);
  const data = service.updateMember(actor(req), req.params.environmentId, req.params.userId, parseRole(body.role), parseGroupId(body.groupId));
  res.json({ success: true, data });
}

export async function removeMember(req: Request, res: Response): Promise<void> {
  const data = service.removeMember(actor(req), req.params.environmentId, req.params.userId);
  res.json({ success: true, data });
}

// ── Permission groups ────────────────────────────────────────────────────────

export async function listGroups(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: groups.listGroups(actor(req), req.params.environmentId) });
}
export async function createGroup(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: groups.createGroup(actor(req), req.params.environmentId, parseNewGroup(req.body)) });
}
export async function updateGroup(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: groups.updateGroup(actor(req), req.params.environmentId, req.params.groupId, parseGroup(req.body)) });
}
export async function deleteGroup(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: groups.deleteGroup(actor(req), req.params.environmentId, req.params.groupId) });
}

/** Loaded by <img> without a session header, also on the page of an invitation: its unguessable address is the permission. */
export function icon(req: Request, res: Response): void {
  const image = service.readIcon(req.params.id);
  if (!image) { res.status(404).end(); return; }
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(image.mime).send(image.data);
}
