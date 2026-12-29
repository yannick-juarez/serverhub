import type { Request, Response } from 'express';
import * as service from './globe.service';

const enabled = (value: unknown) => typeof value === 'string' && ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
export async function satellites(req: Request, res: Response): Promise<void> {
  const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
  if (!query || query.length > 80) throw new service.GlobeError('A satellite query of 1 to 80 characters is required.', 400);
  const result = await service.searchSatellites(query, enabled(req.query.skipCache));
  res.json({ success: true, data: { items: result.value, cache: result.cache } });
}
export async function tle(req: Request, res: Response): Promise<void> {
  if (!/^\d{1,9}$/.test(req.params.id)) throw new service.GlobeError('Invalid NORAD id.', 400);
  const result = await service.satelliteTle(req.params.id, enabled(req.query.skipCache));
  res.json({ success: true, data: result.value });
}
