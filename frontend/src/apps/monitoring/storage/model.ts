import type { FileCategory, FolderTree, LargeFile } from "../../../api/monitoring";
import { OTHER_COLOR, SERIES_COLORS, type TreemapItem } from "../treemap-layout";

export type StorageTool = "explorer" | "cleanup" | "large";
export type MinSize = "50" | "100" | "500" | "1024";
export type DeleteTarget = { path: string; name: string; size: number };

/** Large-file categories folded into eight groups; colour follows the group, never its rank. */
export const CATEGORY_GROUPS: Array<{ id: string; label: string; color: string; categories: FileCategory[] }> = [
  { id: "media", label: "Media", color: SERIES_COLORS[0], categories: ["video", "audio", "image"] },
  { id: "archive", label: "Archives", color: SERIES_COLORS[1], categories: ["archive"] },
  { id: "disk-image", label: "Disk images", color: SERIES_COLORS[2], categories: ["disk-image"] },
  { id: "database", label: "Databases", color: SERIES_COLORS[3], categories: ["database"] },
  { id: "log", label: "Logs", color: SERIES_COLORS[4], categories: ["log"] },
  { id: "backup", label: "Backups", color: SERIES_COLORS[5], categories: ["backup"] },
  { id: "code", label: "Binaries & builds", color: SERIES_COLORS[6], categories: ["code"] },
  { id: "other", label: "Other", color: OTHER_COLOR, categories: ["document", "other"] },
];

export const groupOf = (category: FileCategory) =>
  CATEGORY_GROUPS.find((g) => g.categories.includes(category)) ?? CATEGORY_GROUPS[CATEGORY_GROUPS.length - 1];

export function groupFiles(files: LargeFile[]) {
  return CATEGORY_GROUPS.map((group) => {
    const matching = files.filter((file) => groupOf(file.category).id === group.id);
    return { ...group, size: matching.reduce((sum, f) => sum + f.size, 0), count: matching.length };
  }).filter((group) => group.count > 0);
}

/** Below this share of the folder, an entry is folded into the "Other" block (it stays in the side list). */
export const TREEMAP_MIN_SHARE = 0.01;
/** The largest entries always get a block, even under the share threshold (a folder of many photos, for instance). */
export const TREEMAP_MIN_BLOCKS = 12;

/**
 * Blocks for the folder treemap: the 12 largest entries, plus any other entry holding at least 1% of the folder,
 * up to `limit`. Everything else becomes one grey "Other" block.
 * The first eight folders get a series colour; files stay grey.
 */
export function treemapItemsFor(tree: FolderTree, limit = 40): TreemapItem[] {
  let slot = 0;
  const minSize = tree.size * TREEMAP_MIN_SHARE;
  // Entries arrive sorted by size, largest first.
  const shown = tree.entries.filter((entry, index) => index < TREEMAP_MIN_BLOCKS || entry.size >= minSize).slice(0, limit);
  const shownPaths = new Set(shown.map((entry) => entry.path));
  const items: TreemapItem[] = shown.map((entry) => {
    const colored = entry.kind === "directory" && slot < SERIES_COLORS.length;
    return {
      id: entry.path,
      label: entry.name,
      value: entry.size,
      color: colored ? SERIES_COLORS[slot++] : OTHER_COLOR,
      interactive: entry.kind === "directory",
    };
  });
  const folded = tree.entries.filter((entry) => !shownPaths.has(entry.path));
  const otherCount = folded.length + tree.otherCount;
  const otherSize = folded.reduce((sum, e) => sum + e.size, 0) + tree.otherSize;
  if (otherSize > 0) {
    items.push({ id: "__other", label: `Other · ${otherCount} items`, value: otherSize, color: OTHER_COLOR, interactive: false });
  }
  return items;
}
