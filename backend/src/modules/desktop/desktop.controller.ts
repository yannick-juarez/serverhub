import type { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import * as service from './desktop.service';

const { DesktopError, DESKTOP_LIMITS: limits } = service;
const KINDS: service.DesktopItemKind[] = ['link', 'app', 'file', 'folder', 'graph', 'group'];
const COLORS = ['slate', 'sky', 'blue', 'violet', 'rose', 'orange', 'amber', 'emerald'];

function actor(req: Request): service.DesktopActor {
  if (!req.user) throw new DesktopError('Authentication required.', 401);
  return { username: req.user.username, environmentId: environmentIdOf(req) };
}
function object(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DesktopError(`${what} must be a JSON object.`);
  return value as Record<string, unknown>;
}
function text(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new DesktopError(`${what} must have 1 to ${max} characters.`);
  return value.trim();
}
function integer(value: unknown, what: string, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw new DesktopError(`${what} must be an integer from 0 to ${max}.`);
  return value;
}
function coordinate(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > limits.coordinate) throw new DesktopError(`${what} must be from 0 to ${limits.coordinate}.`);
  return Math.round(value);
}

function target(kind: service.DesktopItemKind, value: unknown): string {
  if (kind === 'group') {
    if (value !== '' && value !== undefined) throw new DesktopError('A desktop folder has no target.');
    return '';
  }
  const raw = text(value, 'Target', limits.target);
  if (kind === 'link') {
    let url: URL;
    try { url = new URL(raw); } catch { throw new DesktopError('A link needs a full URL, such as https://example.com.'); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new DesktopError('A link must use http or https.');
    return url.toString();
  }
  if (kind === 'app') {
    if (!/^[a-z0-9-]{1,64}$/.test(raw)) throw new DesktopError('Invalid application.');
    return raw;
  }
  if (kind === 'graph') {
    if (!/^[A-Za-z0-9_-]{1,64}(:[a-z0-9-]{1,64}:([A-Za-z0-9_-]{1,64}|\*))?$/.test(raw)) throw new DesktopError('Invalid graph.');
    return raw;
  }
  if (!raw.startsWith('/') || raw.includes('\0')) throw new DesktopError('A file or folder needs an absolute path.');
  return raw;
}

function item(value: unknown, index: number): service.DesktopItem {
  const body = object(value, `Shortcut ${index + 1}`);
  if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(body.id)) throw new DesktopError('Invalid shortcut id.');
  if (typeof body.kind !== 'string' || !KINDS.includes(body.kind as service.DesktopItemKind)) throw new DesktopError('Invalid shortcut type.');
  const kind = body.kind as service.DesktopItemKind;
  if (body.color !== null && body.color !== undefined && (typeof body.color !== 'string' || !COLORS.includes(body.color))) throw new DesktopError('Invalid color.');
  if (body.parentId !== null && body.parentId !== undefined && (typeof body.parentId !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(body.parentId))) {
    throw new DesktopError('Invalid folder.');
  }
  const grid = object(body.grid, 'Grid position');
  const free = object(body.free, 'Free position');
  return {
    id: body.id, kind, label: text(body.label, 'Name', limits.label), target: target(kind, body.target),
    color: typeof body.color === 'string' ? body.color : null,
    parentId: typeof body.parentId === 'string' ? body.parentId : null,
    grid: { col: integer(grid.col, 'Column', limits.cell), row: integer(grid.row, 'Row', limits.cell) },
    free: { x: coordinate(free.x, 'X'), y: coordinate(free.y, 'Y') },
  };
}

function settings(value: unknown): service.DesktopSettings {
  const body = object(value, 'Desktop');
  if (body.layout !== 'grid' && body.layout !== 'free') throw new DesktopError('Layout must be grid or free.');
  if (body.iconSize !== 'sm' && body.iconSize !== 'md' && body.iconSize !== 'lg') throw new DesktopError('Invalid icon size.');
  const rawItems = body.items ?? [];
  if (!Array.isArray(rawItems) || rawItems.length > limits.items) throw new DesktopError(`A desktop holds at most ${limits.items} shortcuts.`);
  const items = rawItems.map(item);
  if (new Set(items.map((entry) => entry.id)).size !== items.length) throw new DesktopError('Shortcut ids must be unique.');
  // Every parent is a desktop folder of this desktop, and folders never end up inside themselves.
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  for (const entry of items) {
    const seen = new Set([entry.id]);
    for (let parentId = entry.parentId; parentId; parentId = byId.get(parentId)?.parentId ?? null) {
      if (byId.get(parentId)?.kind !== 'group') throw new DesktopError('A shortcut can only be placed in a desktop folder.');
      if (seen.has(parentId)) throw new DesktopError('A folder cannot contain itself.');
      seen.add(parentId);
    }
  }
  return { name: text(body.name, 'Name', limits.label), layout: body.layout, iconSize: body.iconSize, items };
}

export async function list(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.list(actor(req)) });
}
export async function create(req: Request, res: Response): Promise<void> {
  const body = object(req.body, 'Desktop');
  res.status(201).json({ success: true, data: service.create(actor(req), settings({ layout: 'grid', iconSize: 'md', items: [], ...body })) });
}
export async function update(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.update(actor(req), req.params.id, settings(req.body)) });
}
export async function remove(req: Request, res: Response): Promise<void> {
  service.remove(actor(req), req.params.id);
  res.json({ success: true, data: null });
}
