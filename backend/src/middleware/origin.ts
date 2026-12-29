import type { Request } from 'express';

/** The address the person sees the platform at; browsers send it with every POST. */
export function requestOrigin(req: Request): string {
  const origin = req.get('origin');
  if (origin && /^https?:\/\/[^/\s"'<>]+$/.test(origin) && URL.canParse(origin)) return origin;
  return `${req.protocol}://${req.get('host')}`;
}
