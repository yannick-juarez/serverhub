import type { DesktopItem, DesktopItemKind } from "../../api/desktop";
import { apps } from "../index";
import { parseGraphTarget } from "./graphs";

/** Colors a shortcut can take: the tile of an app or link, the glyph of a file or folder (literal classes, for Tailwind). */
export const TILE_COLORS: Record<string, { label: string; tile: string; glyph: string; swatch: string }> = {
  slate: { label: "Slate", tile: "border-slate-400/30 bg-slate-500/20 text-slate-100", glyph: "text-slate-300", swatch: "bg-slate-400" },
  sky: { label: "Sky", tile: "border-sky-400/30 bg-sky-500/20 text-sky-100", glyph: "text-sky-300", swatch: "bg-sky-400" },
  blue: { label: "Blue", tile: "border-blue-400/30 bg-blue-500/20 text-blue-100", glyph: "text-blue-300", swatch: "bg-blue-400" },
  violet: { label: "Violet", tile: "border-violet-400/30 bg-violet-500/20 text-violet-100", glyph: "text-violet-300", swatch: "bg-violet-400" },
  rose: { label: "Rose", tile: "border-rose-400/30 bg-rose-500/20 text-rose-100", glyph: "text-rose-300", swatch: "bg-rose-400" },
  orange: { label: "Orange", tile: "border-orange-400/30 bg-orange-500/20 text-orange-100", glyph: "text-orange-300", swatch: "bg-orange-400" },
  amber: { label: "Amber", tile: "border-amber-400/30 bg-amber-500/20 text-amber-100", glyph: "text-amber-300", swatch: "bg-amber-400" },
  emerald: { label: "Emerald", tile: "border-emerald-400/30 bg-emerald-500/20 text-emerald-100", glyph: "text-emerald-300", swatch: "bg-emerald-400" },
};
/** The application an app shortcut is, or the one a graph opens in. */
export function appOf(item: DesktopItem) {
  const id = item.kind === "app" ? item.target : item.kind === "graph" ? parseGraphTarget(item.target).appId ?? "graph" : null;
  return id ? apps.find((app) => app.id === id) : undefined;
}

export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** Turns what the user typed into a target the server accepts, or explains why it cannot. */
export function normalizeTarget(kind: DesktopItemKind, value: string): { target: string } | { error: string } {
  const raw = value.trim();
  if (!raw) return { error: kind === "app" ? "Choose an application." : kind === "link" ? "Enter an address." : kind === "graph" ? "Choose a graph." : "Choose a path." };
  if (kind === "link") {
    const candidate = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    try {
      const url = new URL(candidate);
      if (url.protocol !== "http:" && url.protocol !== "https:") return { error: "Only http and https links are supported." };
      return { target: url.toString() };
    } catch { return { error: "This address is not valid." }; }
  }
  if ((kind === "file" || kind === "folder") && !raw.startsWith("/")) return { error: "The path must be absolute (start with /)." };
  return { target: raw };
}
