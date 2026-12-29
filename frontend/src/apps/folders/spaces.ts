import type { FileSpaceSource } from "../../api/files";

/** What Files opens: Assets, or a server added in Sources. Everything it shows is inside one of them. */
export type FileSpace = { path: string; name: string; protocol?: FileSpaceSource["protocol"] };

export const isInside = (space: string, target: string): boolean => target === space || target.startsWith(`${space}/`);

export const spaceOf = (spaces: FileSpace[], path: string): FileSpace | null => spaces.find((space) => isInside(space.path, path)) ?? null;

/** The path inside a space, as typed in the path bar: "/" is the space itself. */
export const innerPath = (space: FileSpace, path: string): string => path.slice(space.path.length) || "/";

export function normalizePath(input: string): string {
  return `/${input.replace(/\\/g, "/").split("/").filter(Boolean).join("/")}`;
}

/** The full path of one typed in the path bar of a space. */
export const fullPath = (space: FileSpace, inner: string): string => normalizePath(`${space.path}/${inner}`);

/** A path as people read it: "Assets/models", "Production/www", without the id of a source. */
export function displayPath(spaces: FileSpace[], path: string): string {
  const space = spaceOf(spaces, path);
  return space ? `${space.name}${path.slice(space.path.length)}` : path;
}
