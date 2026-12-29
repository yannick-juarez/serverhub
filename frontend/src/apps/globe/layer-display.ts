import type { GlobeLayer } from "./layers";

/** How a layer with directions (wind, currents) is drawn. */
export type LayerDisplay = "vectors" | "heatmap" | "both";
const LAYER_DISPLAYS: LayerDisplay[] = ["vectors", "heatmap", "both"];

const STORAGE_KEY = "globeLayerDisplay";
const isLayerDisplay = (value: unknown): value is LayerDisplay => LAYER_DISPLAYS.includes(value as LayerDisplay);

/** The choice made in Globe, or else the one of the graph's output. Without directions there is only a heat map. */
export const layerDisplay = (layer: Pick<GlobeLayer, "vectors" | "style">, chosen: LayerDisplay | undefined): LayerDisplay =>
  layer.vectors ? chosen ?? layer.style.display : "heatmap";

/** Choices by layer (graph:node); those never touched follow their graph. */
export function readLayerDisplays(storage: Pick<Storage, "getItem"> | undefined): Record<string, LayerDisplay> {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "{}");
    return stored && typeof stored === "object" ? Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, LayerDisplay] => isLayerDisplay(entry[1]))) : {};
  } catch { return {}; }
}
export function saveLayerDisplays(storage: Pick<Storage, "setItem"> | undefined, displays: Record<string, LayerDisplay>): void {
  storage?.setItem(STORAGE_KEY, JSON.stringify(displays));
}
