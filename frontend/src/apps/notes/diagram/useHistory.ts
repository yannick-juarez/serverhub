import { useCallback, useRef, useState } from 'react';

const LIMIT = 200;
const COALESCE_MS = 1000;

/**
 * Undo / redo over immutable snapshots. `commit` records a step; steps sharing a `coalesce` key within a second
 * (typing in a field) merge into one. `preview` changes the value without recording, for drags in progress.
 */
export function useHistory<T>(initial: T) {
  const [present, setPresent] = useState(initial);
  const presentRef = useRef(initial);
  const past = useRef<T[]>([]);
  const future = useRef<T[]>([]);
  const last = useRef<{ key: string; at: number } | null>(null);
  /** The value before a preview started, so the whole drag undoes as one step. */
  const previewBase = useRef<T | null>(null);
  const [, setVersion] = useState(0);

  const set = useCallback((value: T) => { presentRef.current = value; setPresent(value); setVersion((version) => version + 1); }, []);

  const commit = useCallback((value: T, coalesce?: string) => {
    const base = previewBase.current ?? presentRef.current;
    previewBase.current = null;
    if (value === base) { set(value); return; }
    const now = Date.now();
    const merge = coalesce && last.current?.key === coalesce && now - last.current.at < COALESCE_MS && past.current.length > 0;
    if (!merge) past.current = [...past.current.slice(-(LIMIT - 1)), base];
    last.current = coalesce ? { key: coalesce, at: now } : null;
    future.current = [];
    set(value);
  }, [set]);

  const preview = useCallback((value: T) => {
    if (previewBase.current === null) previewBase.current = presentRef.current;
    set(value);
  }, [set]);

  const cancelPreview = useCallback(() => {
    if (previewBase.current !== null) { set(previewBase.current); previewBase.current = null; }
  }, [set]);

  const undo = useCallback(() => {
    if (!past.current.length) return null;
    const previous = past.current[past.current.length - 1];
    past.current = past.current.slice(0, -1);
    future.current = [presentRef.current, ...future.current];
    last.current = null;
    set(previous);
    return previous;
  }, [set]);

  const redo = useCallback(() => {
    if (!future.current.length) return null;
    const next = future.current[0];
    future.current = future.current.slice(1);
    past.current = [...past.current, presentRef.current];
    last.current = null;
    set(next);
    return next;
  }, [set]);

  /** Replaces the value and forgets the history (another version of the note was loaded). */
  const reset = useCallback((value: T) => {
    past.current = []; future.current = []; last.current = null; previewBase.current = null;
    set(value);
  }, [set]);

  return { present, presentRef, commit, preview, cancelPreview, undo, redo, reset,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
