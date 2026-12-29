import type { Request, Response } from 'express';
import {
  createUser,
  deleteUser,
  listUsers,
  renameUser,
  updateUserRole,
  updateUserStatus,
} from './users.service';
import { setPassword } from '../accounts/accounts.service';
import { assertEmailFree, forgetAccount, listProfiles, parseProfile, requireProfile, retireUsername, saveProfile } from '../accounts/profiles.service';
import {
  ensureMembership,
  getPrimaryEnvironmentId,
  removeUserMemberships,
} from '../environments/environments.service';

export async function handleListUsers(_req: Request, res: Response): Promise<void> {
  const workspaceId = typeof _req.query.workspace_id === 'string' ? _req.query.workspace_id : undefined;
  const profiles = new Map(listProfiles().map((profile) => [profile.userId, profile]));
  const data = (await listUsers(workspaceId)).map((user) => ({ ...user, profile: profiles.get(user.user_id) ?? null }));
  res.json({ success: true, data });
}

export async function handleCreateUser(req: Request, res: Response): Promise<void> {
  try {
    const { username, password, workspace_id, profile } = req.body as {
      profile?: unknown;
      username?: string;
      password?: string;
      workspace_id?: string;
    };
    if (!username || !password) {
      res.status(400).json({ success: false, error: 'username and password are required' });
      return;
    }

    const environmentId = workspace_id?.trim() || getPrimaryEnvironmentId();
    const details = parseProfile(profile);
    if (details.email) assertEmailFree(details.email);
    const data = await createUser(username, password, environmentId);
    saveProfile(data.user_id, details);
    ensureMembership(environmentId, data.user_id);
    res.status(201).json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to create user';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleUpdatePassword(req: Request, res: Response): Promise<void> {
  try {
    const username = req.params.username;
    const { password } = req.body as { password?: string };

    if (!password) {
      res.status(400).json({ success: false, error: 'password is required' });
      return;
    }

    // The person is signed out everywhere: a password is changed for them when it was lost or stolen.
    await setPassword(username, password);
    res.json({ success: true, message: 'password updated' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to update password';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleUpdateStatus(req: Request, res: Response): Promise<void> {
  try {
    const username = req.params.username;
    const { is_active: isActive } = req.body as { is_active?: boolean };
    const actorUsername = req.user?.username ?? '';

    if (typeof isActive !== 'boolean') {
      res.status(400).json({ success: false, error: 'is_active boolean is required' });
      return;
    }

    const data = await updateUserStatus(username, isActive, actorUsername);
    res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to update status';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleRenameUser(req: Request, res: Response): Promise<void> {
  try {
    const username = req.params.username;
    const { username: nextUsername } = req.body as { username?: string };
    const actorUsername = req.user?.username ?? '';

    if (!nextUsername) {
      res.status(400).json({ success: false, error: 'username is required' });
      return;
    }

    const data = await renameUser(username, nextUsername, actorUsername);
    retireUsername(username);
    res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to rename user';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleUpdateRole(req: Request, res: Response): Promise<void> {
  try {
    const username = req.params.username;
    const { is_admin: isAdmin } = req.body as { is_admin?: boolean };
    const actorUsername = req.user?.username ?? '';

    if (typeof isAdmin !== 'boolean') {
      res.status(400).json({ success: false, error: 'is_admin boolean is required' });
      return;
    }

    const data = await updateUserRole(username, isAdmin, actorUsername);
    res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to update role';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleDeleteUser(req: Request, res: Response): Promise<void> {
  try {
    const username = req.params.username;

    const target = (await listUsers()).find((user) => user.username.toLowerCase() === username.trim().toLowerCase());
    await deleteUser(username);
    if (target) {
      removeUserMemberships(target.user_id);
      forgetAccount(target.user_id, target.username);
    }
    res.json({ success: true, message: 'user deleted' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unable to delete user';
    res.status(400).json({ success: false, error: message });
  }
}

export async function handleUpdateProfile(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: saveProfile(requireProfile(req.params.username).userId, parseProfile(req.body)) });
}
