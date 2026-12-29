import fs from 'node:fs/promises';
import path from 'node:path';
import { ASSETS_PATH, checkAssetsSpace, environmentAssets, isInsideFolder, readableLocations, resolveFilePath, virtualPath } from '../files/files.service';
import { forgetRemoteFiles, moveRemoteFiles, mutateRemoteFiles } from '../files/remote-files.service';
import { asText, canWrite, runGraph, type RunContext } from './graphs.engine';
import { GraphError, getGraph } from './graphs.store';

/**
 * Bulk actions on the files a graph node lists (Find files, List files, a filter of them…): they act on the
 * original files, not on links. The graph is run again on the server, so what is changed is what the node lists now.
 */
export type FileAction = 'delete' | 'move' | 'copy';
export type FileActionInput = {
  action: FileAction;
  /** Move / copy: destination folder, in Assets. */
  folder?: string;
  /** Move / copy: one subfolder per value of this column. */
  groupBy?: string;
  /** Distinct files the user saw and confirmed: the action is refused when the list changed since. */
  expectedCount: number;
};
export type FileActionResult = {
  action: FileAction;
  done: number;
  skipped: number;
  /** Bytes deleted, moved or copied. */
  size: number;
  failed: { key: string; error: string }[];
  folder?: string;
};

const MAX_FAILURES = 50;
const ACTIONS: FileAction[] = ['delete', 'move', 'copy'];

export function parseFileAction(body: unknown): FileActionInput {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const action = input.action as FileAction;
  if (!ACTIONS.includes(action)) throw new GraphError('action must be delete, move or copy.');
  const expectedCount = Number(input.expectedCount);
  if (!Number.isInteger(expectedCount) || expectedCount < 0) throw new GraphError('expectedCount is required: the number of files you confirmed.');
  const folder = typeof input.folder === 'string' ? input.folder.trim() : '';
  if (action !== 'delete' && !folder) throw new GraphError('Choose the destination folder.');
  const groupBy = typeof input.groupBy === 'string' && input.groupBy.trim() ? input.groupBy.trim() : undefined;
  return { action, expectedCount, ...(folder ? { folder } : {}), ...(groupBy ? { groupBy } : {}) };
}

/** A column value as one safe folder name. */
function groupFolderName(value: unknown): string {
  const name = asText(Array.isArray(value) ? value[0] : value)
    .replace(/[/\\]+/g, ' - ').replace(/[\u0000-\u001f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100)
    .replace(/^\.+/, '').trim();
  return name || '(none)';
}

/** A free name in `directory` for `base` ("photo.jpg", then "photo-2.jpg"…), never an existing entry. */
export async function freeName(directory: string, base: string, taken: Set<string>): Promise<string> {
  const parsed = path.parse(base);
  for (let index = 1; index < 10_000; index++) {
    const name = index === 1 ? parsed.base : `${parsed.name}-${index}${parsed.ext}`;
    const full = path.join(directory, name);
    if (taken.has(full.toLowerCase())) continue;
    if (!(await fs.lstat(full).catch(() => null))) { taken.add(full.toLowerCase()); return full; }
  }
  throw new Error('No free name in the destination folder.');
}

async function moveFile(source: string, destination: string): Promise<void> {
  try {
    await fs.rename(source, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    // Another disk: copy, then remove the original only once the copy is complete.
    await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    await fs.unlink(source);
  }
}

/** The real destination folder: in Assets, created if needed. */
export async function destinationFolder(environmentId: string, input: string): Promise<string> {
  const refused = () => new GraphError('The destination must be a folder of Assets.', 403);
  const target = await resolveFilePath(environmentId, input).catch(() => { throw refused(); });
  await fs.mkdir(target, { recursive: true });
  const real = await fs.realpath(target);
  if (!isInsideFolder(await environmentAssets(environmentId), real)) throw refused();
  return real;
}

/** Deletes, moves or copies one original file (`real`: its real path). Null when it is already in the destination folder. */
export async function changeFile(action: FileAction, real: string, options: {
  environmentId: string; sources: string[]; folder?: string; group?: unknown; grouped?: boolean; taken: Set<string>;
}): Promise<{ size: number; destination: string | null } | null> {
  const stat = await fs.lstat(real).catch(() => null);
  if (!stat) throw new Error('File not found (already moved or deleted?).');
  if (!stat.isFile()) throw new Error('Not a regular file.');
  if (!options.sources.some((source) => isInsideFolder(source, real))) throw new Error('Outside Assets and the folders of Sources.');
  if (action === 'delete') {
    await mutateRemoteFiles([real], async () => { await fs.unlink(real); forgetRemoteFiles(real); });
    return { size: stat.size, destination: null };
  }
  if (action === 'copy' || !isInsideFolder(await environmentAssets(options.environmentId), real)) await checkAssetsSpace(options.environmentId, stat.size);
  const directory = options.grouped ? path.join(options.folder!, groupFolderName(options.group)) : options.folder!;
  if (path.dirname(real) === directory) return null;
  await fs.mkdir(directory, { recursive: true });
  const destination = await freeName(directory, path.basename(real), options.taken);
  if (action === 'copy') await fs.copyFile(real, destination, fs.constants.COPYFILE_EXCL);
  else await mutateRemoteFiles([real, destination], async () => { await moveFile(real, destination); moveRemoteFiles(real, destination); });
  return { size: stat.size, destination };
}

export async function runFileAction(environment: RunContext, graphId: string, nodeId: string, input: FileActionInput): Promise<FileActionResult> {
  if (!canWrite(environment, 'folders')) throw new GraphError('The Files app is disabled, or you cannot change files.', 403);
  const graph = getGraph(environment.environmentId, graphId);
  if (!graph.document.nodes.some((node) => node.id === nodeId)) throw new GraphError('Node not found.', 404);
  const run = await runGraph(graph.document, environment, nodeId);
  const status = run.nodes[nodeId];
  if (status?.status !== 'ok') throw new GraphError(status?.error ?? 'The graph did not reach this node.');
  const data = run.values.get(nodeId);
  if (!data || !('rows' in data) || data.type !== 'files') throw new GraphError('This node does not list files.');

  const { environmentId } = environment;
  const sources = await readableLocations(environmentId);

  // Distinct originals: a file listed on several rows (after a join), or through a link, is acted on once.
  const files = new Map<string, { row: Record<string, unknown>; label: string }>();
  const result: FileActionResult = { action: input.action, done: 0, skipped: 0, size: 0, failed: [] };
  const fail = (key: string, error: string) => { if (result.failed.length < MAX_FAILURES) result.failed.push({ key, error }); };
  /** Distinct listed paths, counted like the preview's total, to compare with what the user confirmed. */
  const listedPaths = new Set<string>();
  for (const row of data.rows) {
    const listed = asText(row.path);
    if (!listed) continue;
    listedPaths.add(listed);
    const real = await fs.realpath(listed).catch(() => null);
    const label = asText(row.name) || listed;
    if (!real) { if (!files.has(listed)) { files.set(listed, { row, label }); } continue; }
    if (!files.has(real)) files.set(real, { row, label });
  }
  if (listedPaths.size !== input.expectedCount) {
    throw new GraphError(`The list changed since the preview: it now holds ${listedPaths.size.toLocaleString('en')} files, not ${input.expectedCount.toLocaleString('en')}. Run the graph again and check before confirming.`, 409);
  }

  const folder = input.action === 'delete' ? undefined : await destinationFolder(environmentId, input.folder ?? '');
  if (folder) result.folder = await virtualPath(environmentId, folder) ?? ASSETS_PATH;
  const taken = new Set<string>();
  for (const [real, { row, label }] of files) {
    try {
      const changed = await changeFile(input.action, real, { environmentId, sources, folder, group: input.groupBy ? row[input.groupBy] : undefined, grouped: !!input.groupBy, taken });
      if (!changed) { result.skipped++; continue; }
      result.done++;
      result.size += changed.size;
    } catch (error) {
      fail(label, (error as Error).message);
    }
  }
  return result;
}
