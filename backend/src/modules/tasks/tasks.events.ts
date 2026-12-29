import { AsyncLocalStorage } from 'node:async_hooks';
import type { StoredTask } from '../storage/storage.service';

/** What happened to a task, told once it is saved. `before` is null for a new one. */
export type TaskChange = {
  environmentId: string;
  before: StoredTask | null;
  after: StoredTask;
  actor: string;
  /** The automations (`graph:node`) this change comes from, outermost first; empty when a person made it. */
  chain: string[];
};

const automationChain = new AsyncLocalStorage<string[]>();
/** Runs `action` on behalf of automations: the changes it makes carry their chain. */
export const withinChain = <T>(chain: string[], action: () => T): T => automationChain.run(chain, action);

const listeners = new Set<(change: TaskChange) => void>();
export function onTaskChange(listener: (change: TaskChange) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function emitTaskChange(before: StoredTask | null, after: StoredTask, actor: string): void {
  if (!after.environment_id) return;
  touchTasks(after.environment_id);
  const change: TaskChange = { environmentId: after.environment_id, before, after, actor, chain: automationChain.getStore() ?? [] };
  for (const listener of listeners) {
    try { listener(change); } catch (error) { console.error('[tasks] change listener failed', error); }
  }
}

// ─── Revision ─────────────────────────────────────────────────────────────────
// Lets an open board notice that something changed (another member, an automation) without reading everything again.

const startedAt = Date.now().toString(36);
const revisions = new Map<string, number>();
export function touchTasks(environmentId: string): void {
  revisions.set(environmentId, (revisions.get(environmentId) ?? 0) + 1);
}
export const tasksRevision = (environmentId: string): string => `${startedAt}-${revisions.get(environmentId) ?? 0}`;
