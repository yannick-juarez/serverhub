import { mapProviders } from "../map-view/providers";

export type ImageryKind = "satellite" | "map" | "layer";

function imageryKind(name: string): ImageryKind {
  return name.startsWith("WMT:") ? "layer" : name.startsWith("SAT ") ? "satellite" : "map";
}

export const globeImagery = mapProviders
  .filter(({ name }) => name !== "DARK" && name !== "LGHT")
  .map((provider) => ({
    ...provider,
    type: imageryKind(provider.name),
  }));

export const placeLabels = {
  url: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
  attribution: "Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS user community",
  maxZoom: 23,
};

export function toggleLayer(active: string[], name: string): string[] {
  return active.includes(name) ? active.filter((item) => item !== name) : [...active, name];
}
