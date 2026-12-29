import type { Request, Response } from 'express';
import { canSet, environmentIdOf } from '../../middleware/environment';
import * as service from './situations.service';

function kind(value: string): service.CategoryKind {
  if (value !== 'priority' && value !== 'status' && value !== 'tag') throw new service.SituationError('Invalid category type.');
  return value;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new service.SituationError('A JSON object is required.');
  return value as Record<string, unknown>;
}
function input(value: unknown, categoryKind: service.CategoryKind): service.CategoryInput {
  const body = object(value);
  if (typeof body.label !== 'string' || !body.label.trim() || body.label.trim().length > 80) throw new service.SituationError('A name of 1 to 80 characters is required.');
  const colors: service.CategoryColor[] = ['rose', 'orange', 'amber', 'blue', 'violet', 'emerald', 'neutral'];
  if (typeof body.color !== 'string' || !colors.some((color) => color === body.color)) throw new service.SituationError('Invalid color.');
  if (typeof body.closed !== 'boolean' || (categoryKind !== 'status' && body.closed)) throw new service.SituationError('Invalid closed state.');
  return { label: body.label.trim(), color: body.color as service.CategoryColor, closed: body.closed };
}
function manager(req: Request): void {
  if (!canSet(req, 'apps')) throw new service.SituationError('You are not allowed to change the settings of this environment.', 403);
}
export async function list(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.list(environmentIdOf(req)) });
}
export async function create(req: Request, res: Response): Promise<void> {
  manager(req);
  const categoryKind = kind(req.params.kind);
  res.status(201).json({ success: true, data: service.create(environmentIdOf(req), categoryKind, input(req.body, categoryKind)) });
}
export async function update(req: Request, res: Response): Promise<void> {
  manager(req);
  const categoryKind = kind(req.params.kind);
  res.json({ success: true, data: service.update(environmentIdOf(req), categoryKind, req.params.id, input(req.body, categoryKind)) });
}
export async function remove(req: Request, res: Response): Promise<void> {
  manager(req);
  const categoryKind = kind(req.params.kind);
  const body = object(req.body);
  if (body.targetId !== undefined && (typeof body.targetId !== 'string' || !body.targetId.trim())) throw new service.SituationError('Invalid replacement.');
  const targetId = typeof body.targetId === 'string' ? body.targetId : undefined;
  const newTarget = body.newTarget === undefined ? undefined : input(body.newTarget, categoryKind);
  res.json({ success: true, data: service.remove(environmentIdOf(req), categoryKind, req.params.id, targetId, newTarget) });
}
