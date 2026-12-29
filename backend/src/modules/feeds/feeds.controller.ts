import type { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import * as service from './feeds.service';

export function parseFeed(value: unknown): service.FeedInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new service.FeedError('A feed object is required.');
  const body = value as Record<string, unknown>;
  if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 200) throw new service.FeedError('A name of 1 to 200 characters is required.');
  if (typeof body.m3uUrl !== 'string' || body.m3uUrl.trim().length > 4096) throw new service.FeedError('A valid HTTP(S) feed URL is required.');
  let url: URL;
  try { url = new URL(body.m3uUrl.trim()); } catch { throw new service.FeedError('A valid HTTP(S) feed URL is required.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new service.FeedError('A valid HTTP(S) feed URL is required.');
  if (body.type !== 'tv' && body.type !== 'cctv' && body.type !== 'feed') throw new service.FeedError('Invalid feed type.');
  const optional = (item: unknown): string | null => {
    if (item === undefined || item === null || item === '') return null;
    if (typeof item !== 'string' || item.trim().length > 100) throw new service.FeedError('Invalid feed category or country.');
    return item.trim() || null;
  };
  return { name: body.name.trim(), m3uUrl: body.m3uUrl.trim(), type: body.type, country: optional(body.country), category: optional(body.category) };
}
export async function list(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.list(environmentIdOf(req)) });
}
export async function create(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: service.create(environmentIdOf(req), parseFeed(req.body)) });
}
export async function update(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.update(environmentIdOf(req), req.params.id, parseFeed(req.body)) });
}
export async function remove(req: Request, res: Response): Promise<void> {
  service.remove(environmentIdOf(req), req.params.id);
  res.json({ success: true });
}
