import { assetHref, rowMatches, type AssetBinding } from "../../api/assets";
import type { OrbitItem } from "./components/OrbitObjects";

type Row = Record<string, unknown>;

/** Whether a binding applies to a source (graphId:nodeId): a binding without a source applies to every source. */
export const sourceMatches = (binding: AssetBinding, sourceKey: string) => !binding.graphId || `${binding.graphId}:${binding.nodeId}` === sourceKey;

/** What is drawn on an object: the fields of a binding that matter, whether it comes from Graph or from Files → Assets. */
export type Drawn = Pick<AssetBinding, "id" | "kind" | "size" | "scale" | "triangles"> & {
  href: string;
  /** For messages: the file, or the binding's name. */
  name: string;
  /** Above this many objects, it is drawn only on the active and tracked ones. */
  max: number;
};

/** Models and images drawn on objects in orbit at most, all together: entities, then triangles (same budget as graphs.models.ts). */
export const ATTACHED_LIMIT = 200;
export const TRIANGLE_BUDGET = 2_000_000;
/** For bindings of Files → Assets; Attach 3D model nodes have their own setting. */
const DEFAULT_MAX = 64;

/** The model an "Attach 3D model" node of Graph gave to an object, if any. */
const graphModel = ({ row }: OrbitItem): Drawn | null => row.modelUrl
  ? { id: `graph:${row.model}:${row.modelMax}`, kind: "model", name: row.model ?? "3D model", max: row.modelMax ?? DEFAULT_MAX, triangles: row.modelTriangles ?? null,
       size: row.modelSize ?? 64, scale: row.modelScale ?? 1, href: assetHref({ url: row.modelUrl }) } : null;

/**
 * The model or image drawn on an object in orbit, given its item id (sourceKey|rowKey): the model attached in Graph,
 * else the first usable binding of Files → Assets that matches.
 */
export function orbitBinding(bindings: AssetBinding[], item: OrbitItem, kind: "model" | "image"): Drawn | null {
  const attached = kind === "model" ? graphModel(item) : null;
  if (attached) return attached;
  const binding = bindings.find((candidate) => candidate.kind === kind && candidate.target === "orbits" && !candidate.missing && candidate.url
    && sourceMatches(candidate, item.id.split("|")[0]) && rowMatches(item.row as unknown as Row, candidate));
  return binding ? { ...binding, name: binding.label || binding.asset, max: kind === "model" ? DEFAULT_MAX : ATTACHED_LIMIT, href: assetHref({ url: binding.url! }) } : null;
}

export type OrbitAttachment = { item: OrbitItem; drawn: Drawn };
/** A model or image too numerous to be drawn everywhere. */
export type LimitedModel = { id: string; name: string; count: number; triangles: number };

/**
 * What to draw on the objects in orbit shown: one model and one image each. A model on more objects than its maximum, or
 * that would exceed what the scene can hold, is drawn on the active object only (tracked ones, `tracked`, draw their
 * own) and reported in `limited`: never on an arbitrary part of them. The rarest are placed first, so that one ISS keeps
 * its model among thousands of Starlink.
 */
export function orbitAttachments(bindings: AssetBinding[], items: OrbitItem[], activeId: string | null, tracked: ReadonlySet<string>): { shown: OrbitAttachment[]; limited: LimitedModel[] } {
  const groups = new Map<string, OrbitAttachment[]>();
  for (const item of items) {
    for (const kind of ["model", "image"] as const) {
      const drawn = orbitBinding(bindings, item, kind);
      if (!drawn) continue;
      const group = groups.get(drawn.id);
      if (group) group.push({ item, drawn }); else groups.set(drawn.id, [{ item, drawn }]);
    }
  }
  const shown: OrbitAttachment[] = [];
  const limited: LimitedModel[] = [];
  let instances = 0, triangles = 0;
  for (const [id, group] of [...groups].sort((a, b) => a[1].length - b[1].length)) {
    const { drawn } = group[0];
    const cost = group.length * (drawn.triangles ?? 0);
    const fits = group.length <= drawn.max && instances + group.length <= ATTACHED_LIMIT && triangles + cost <= TRIANGLE_BUDGET;
    if (fits) { instances += group.length; triangles += cost; }
    else limited.push({ id, name: drawn.name, count: group.length, triangles: cost });
    for (const entry of group) if (!tracked.has(entry.item.id) && (fits || entry.item.id === activeId)) shown.push(entry);
  }
  return { shown, limited };
}

const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
export const limitedMessage = ({ name, count, triangles }: LimitedModel) =>
  `${name}: ${count.toLocaleString("en")} instances${triangles ? ` (${short.format(triangles)} triangles)` : ""} is too many. Only the active and tracked objects are shown in 3D, the others as points.`;
