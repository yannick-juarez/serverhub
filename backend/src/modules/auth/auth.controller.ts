import { Request, Response } from 'express';
import { authenticate } from './auth.service';
import type { ApiResponse } from '../../types';

export async function handleLogin(req: Request, res: Response): Promise<void> {
  const { username, password } = req.body as { username?: string; password?: string };

  // `username` may also be the email address of the account.
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    const resp: ApiResponse = { success: false, error: 'username and password are required' };
    res.status(400).json(resp);
    return;
  }

  const session = await authenticate(username, password);

  if (!session) {
    const resp: ApiResponse = { success: false, error: 'Invalid credentials' };
    res.status(401).json(resp);
    return;
  }

  const resp: ApiResponse<{ token: string; username: string }> = {
    success: true,
    data: session,
  };
  res.json(resp);
}

export function handleMe(req: Request, res: Response): void {
  // Le middleware auth a déjà validé et attaché req.user
  const resp: ApiResponse<{ username: string; is_admin: boolean }> = {
    success: true,
    data: {
      username: (req as Request & { user?: { username: string; is_admin: boolean } }).user?.username ?? '',
      is_admin: (req as Request & { user?: { username: string; is_admin: boolean } }).user?.is_admin ?? false,
    },
  };
  res.json(resp);
}
