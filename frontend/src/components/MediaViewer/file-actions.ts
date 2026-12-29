import { compressServerEntries, deleteServerEntry, duplicateServerEntry, renameServerEntry } from "../../api/files";
import { compressStorageEntries, deleteStorageEntries, duplicateStorageEntries, renameStorageEntry } from "../../api/monitoring";
import type { MediaSource } from "../../api/media";

/** File operations behind the viewer, routed to the module that owns each source. */
export type FileActions = {
  remove: (path: string) => Promise<void>;
  /** Returns the new path, in the same form as the input. */
  rename: (path: string, name: string) => Promise<string>;
  /** Copies next to the original ("name copy.ext") and returns the copy's path. */
  duplicate: (path: string) => Promise<string>;
  /** Returns the archive's path. */
  compress: (path: string, archiveName: string) => Promise<string>;
};

const parentOf = (path: string) => {
  const slash = path.lastIndexOf("/");
  return slash > 0 ? path.slice(0, slash) : slash === 0 ? "/" : "";
};
const join = (parent: string, name: string) => (parent ? `${parent.replace(/\/$/, "")}/${name}` : name);

export const FILE_ACTIONS: Record<MediaSource, FileActions> = {
  files: {
    remove: (path) => deleteServerEntry(path),
    rename: async (path, name) => {
      await renameServerEntry(path, name);
      return join(parentOf(path), name);
    },
    duplicate: (path) => duplicateServerEntry(path),
    compress: async (path, archiveName) => (await compressServerEntries([path], archiveName)).archivePath,
  },
  storage: {
    remove: async (path) => {
      const result = await deleteStorageEntries([path]);
      if (result.failed.length) throw new Error(result.failed[0].error);
    },
    rename: async (path, name) => (await renameStorageEntry(path, name)).path,
    duplicate: async (path) => {
      const result = await duplicateStorageEntries([path]);
      if (!result.created.length) throw new Error(result.failed[0]?.error ?? "Could not duplicate.");
      return result.created[0];
    },
    compress: async (path, archiveName) => (await compressStorageEntries([path], archiveName)).path,
  },
};
