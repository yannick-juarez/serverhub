export type Size = { width: number; height: number };
export type ResizePreset = { label: string; width: number; height: number; percent: number };

/** Common screen and web sizes: a computed preset close to one of them snaps to it. */
const STANDARD_EDGES = [3840, 2560, 1920, 1600, 1280, 1024, 800, 640, 480, 320, 240, 160];
const SCALES = [
  { label: "Large", factor: 0.75 },
  { label: "Medium", factor: 0.5 },
  { label: "Small", factor: 0.33 },
  { label: "Thumbnail", factor: 0.18 },
];
const MIN_EDGE = 16;

function niceEdge(value: number): number {
  const standard = STANDARD_EDGES.find((edge) => Math.abs(edge - value) / value <= 0.08);
  if (standard) return standard;
  const step = value >= 2000 ? 50 : value >= 200 ? 10 : 2;
  return Math.max(MIN_EDGE, Math.round(value / step) * step);
}

/**
 * Presets follow the image: always smaller than it, as fractions of its long edge snapped to tidy values.
 * A 600px image gets 450 / 320 / 200 / 110, a 6000px photo 4500 / 3000 / 1920 / 1080.
 */
export function resizePresets(size: Size): ResizePreset[] {
  const longEdge = Math.max(size.width, size.height);
  const seen = new Set<number>();
  const presets: ResizePreset[] = [];
  for (const scale of SCALES) {
    const edge = niceEdge(longEdge * scale.factor);
    if (edge >= longEdge || edge < MIN_EDGE || seen.has(edge)) continue;
    seen.add(edge);
    const ratio = edge / longEdge;
    const width = Math.max(1, Math.round(size.width * ratio));
    presets.push({ label: scale.label, width, height: Math.max(1, Math.round(size.height * ratio)), percent: Math.round(ratio * 100) });
  }
  return presets;
}
