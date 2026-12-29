import { Cartesian2, Color } from "cesium";

export const LABEL_BACKGROUND = Color.fromCssColorString("rgba(0,0,0,0.7)");
export const POINT_OFFSET = new Cartesian2(12, -18);
export const IMAGE_OFFSET = new Cartesian2(0, -20);

export function locationColor(value: unknown): Color {
  if (typeof value === "string" && value.trim()) {
    try { return Color.fromCssColorString(value) ?? Color.ORANGE; } catch { return Color.ORANGE; }
  }
  return Color.ORANGE;
}

/** Points closer than this on screen gather into one bubble. */
export const CLUSTER_PIXEL_RANGE = 40;
const bubbleCache = new Map<string, { id: string; canvas: HTMLCanvasElement }>();
const bubbleUrls = new Map<string, string>();

const formatCount = (count: number) => count >= 10_000 ? `${Math.round(count / 1000)}k` : count >= 1000 ? `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(count);

/** A round count bubble in the points' colour, drawn once per colour and count. */
export function bubbleCanvas(count: number, color: Color): { id: string; canvas: HTMLCanvasElement } {
  const text = formatCount(count);
  const css = color.toCssColorString();
  const id = `${css}|${text}`;
  const cached = bubbleCache.get(id);
  if (cached) return cached;
  const size = Math.round(Math.min(52, 26 + Math.log10(count) * 9));
  const scale = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (size + 8) * scale;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const drawn = { id: `bubble|${id}`, canvas };
  if (!context) return drawn;
  context.scale(scale, scale);
  const center = (size + 8) / 2;
  context.beginPath();
  context.arc(center, center, size / 2 + 3, 0, Math.PI * 2);
  context.fillStyle = color.withAlpha(0.25).toCssColorString();
  context.fill();
  context.beginPath();
  context.arc(center, center, size / 2, 0, Math.PI * 2);
  context.fillStyle = css;
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = "#ffffff";
  context.stroke();
  context.fillStyle = "#ffffff";
  context.font = `600 ${text.length > 3 ? 11 : 12}px system-ui, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.shadowColor = "rgba(0,0,0,0.45)";
  context.shadowBlur = 2;
  context.fillText(text, center, center + 0.5);
  bubbleCache.set(id, drawn);
  return drawn;
}

/** The same bubble as an image address, for entities. Encoding it is slow: many bubbles at once take the canvas. */
export function bubble(count: number, color: Color): string {
  const { id, canvas } = bubbleCanvas(count, color);
  let url = bubbleUrls.get(id);
  if (url === undefined) bubbleUrls.set(id, url = canvas.toDataURL());
  return url;
}
