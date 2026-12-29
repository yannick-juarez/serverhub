import { HiArrowUpRight, HiDocument, HiFolder, HiOutlineGlobeAlt, HiOutlineQuestionMarkCircle } from "react-icons/hi2";
import type { DesktopItem } from "../../api/desktop";
import { TILE_COLORS, appOf, hostOf } from "./shortcuts";

const DEFAULT_TILE = "border-white/15 bg-white/[0.07] text-gray-100";

/** Extension shown on a file glyph, like a desktop file manager does. */
function extensionOf(path: string): string {
  const match = /\.([a-z0-9]{1,5})$/i.exec(path.split("/").pop() ?? "");
  return match ? match[1].toUpperCase() : "";
}

/** Tint of the application's icon on the sheet of a graph. */
const GRAPH_INK: Record<string, string> = {
  graph: "text-violet-700", globe: "text-emerald-700", contacts: "text-amber-700", calendar: "text-red-700",
  orders: "text-pink-700", mail: "text-sky-700", folders: "text-blue-700",
};

/** Small corner arrow marking a shortcut to something that lives elsewhere (a server folder). */
function ShortcutBadge() {
  return <span className="absolute bottom-[8%] left-[4%] flex h-[34%] w-[34%] items-center justify-center rounded-[22%] bg-gray-100 text-gray-900 shadow">
    <HiArrowUpRight className="h-[70%] w-[70%]" />
  </span>;
}

/**
 * Glyph of a shortcut, `size` pixels square. Apps and websites get a tile, as they are applications; files, folders
 * and graphs (a sheet marked with the application that opens it) are drawn as plain glyphs, as on a desktop.
 */
export default function ShortcutIcon({ item, size, className = "" }: { item: DesktopItem; size: number; className?: string }) {
  const color = item.color ? TILE_COLORS[item.color] : undefined;

  if (item.kind === "group" || item.kind === "folder" || item.kind === "file") {
    const tint = color?.glyph ?? (item.kind === "folder" ? "text-sky-200/90" : "text-gray-200");
    const extension = item.kind === "file" ? extensionOf(item.target) : "";
    return (
      <span aria-hidden="true" style={{ width: size, height: size }} className={`relative flex shrink-0 items-center justify-center ${className}`}>
        {item.kind === "file"
          ? <HiDocument className={`h-full w-[86%] drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)] ${tint}`} />
          : <HiFolder className={`h-full w-full drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)] ${tint}`} />}
        {extension && <span className="absolute bottom-[22%] max-w-[70%] truncate font-bold leading-none text-gray-700" style={{ fontSize: Math.max(8, size * 0.17) }}>{extension}</span>}
        {item.kind === "folder" && <ShortcutBadge />}
      </span>
    );
  }

  const app = appOf(item);
  if (item.kind === "graph") {
    return (
      <span aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.36 }} className={`relative flex shrink-0 items-center justify-center ${className}`}>
        <HiDocument className={`h-full w-[86%] drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)] ${color?.glyph ?? "text-gray-200"}`} />
        <span className={`absolute bottom-[17%] flex [&>svg]:h-[1em] [&>svg]:w-[1em] ${GRAPH_INK[app?.id ?? ""] ?? "text-gray-700"}`}>
          {app?.icon ?? <HiOutlineQuestionMarkCircle />}
        </span>
      </span>
    );
  }
  const tile = color?.tile ?? (item.kind === "app" ? (app ? `${app.color.idle.border} ${app.color.background} text-white` : DEFAULT_TILE) : TILE_COLORS.emerald.tile);
  const letter = item.kind === "link" ? hostOf(item.target).charAt(0).toUpperCase() : "";
  const glyph = item.kind === "app"
    ? app?.icon ?? <HiOutlineQuestionMarkCircle />
    : /[A-Z0-9]/.test(letter) ? <span className="font-semibold leading-none" style={{ fontSize: "0.55em" }}>{letter}</span> : <HiOutlineGlobeAlt />;
  return (
    <span aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.5 }}
      className={`relative flex shrink-0 items-center justify-center rounded-[22%] border shadow-lg shadow-black/40 [&>svg]:h-[0.9em] [&>svg]:w-[0.9em] ${tile} ${item.kind === "app" && !app ? "opacity-50" : ""} ${className}`}>
      {glyph}
      {item.kind === "link" && <HiOutlineGlobeAlt className="absolute -bottom-1 -right-1 !h-4 !w-4 rounded-full bg-black p-0.5 text-gray-300" />}
    </span>
  );
}
