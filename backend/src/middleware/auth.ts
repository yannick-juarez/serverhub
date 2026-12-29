import { Request, Response, NextFunction } from 'express';
import { resolveSession } from '../modules/auth/auth.service';

declare global {
  namespace Express {
    interface Request {
      user?: { username: string; is_admin: boolean };
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ success: false, error: 'Missing or malformed Authorization header' });
    return;
  }

  const session = resolveSession(authHeader.slice(7));
  if (!session) {
    res.status(401).json({ success: false, error: 'Invalid or expired token' });
    return;
  }
  req.user = session;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user?.is_admin) {
    res.status(403).json({ success: false, error: 'Admin role is required.' });
    return;
  }

  next();
}
