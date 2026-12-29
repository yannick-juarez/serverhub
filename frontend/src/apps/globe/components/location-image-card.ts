import type { LocationImageStyle } from "../../../api/graphs";
import { coverCrop, pictureSize } from "../location-images";

const FRAME = 3;
const POINTER = 8;
/** Room around the frame for its shadow and the count. */
const MARGIN = 12;
const CAPTION = 17;
const MAX_CARDS = 400;

export type Card = { id: string; canvas: HTMLCanvasElement; width: number; height: number };
const cards = new Map<string, Card>();
/** Sharper than twice the screen's pixels is not seen, and fills the memory of the GPU. */
export const cardScale = () => Math.min(window.devicePixelRatio || 1, 2);

function fitText(context: CanvasRenderingContext2D, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  let end = text.length;
  while (end > 1 && context.measureText(`${text.slice(0, end)}…`).width > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** A framed image whose tip, at the middle of the bottom edge, points at the location. */
export function imageCard(url: string, image: HTMLImageElement, style: LocationImageStyle, count: number, caption: string): Card {
  const scale = cardScale();
  const id = JSON.stringify([url, style.shape, style.size, count, caption, scale]);
  const cached = cards.get(id);
  if (cached) {
    // Last used, last dropped.
    cards.delete(id);
    cards.set(id, cached);
    return cached;
  }
  const picture = pictureSize(style);
  const round = style.shape === "circle";
  const frameWidth = picture.width + FRAME * 2;
  const frameHeight = picture.height + FRAME * 2 + (caption && !round ? CAPTION : 0);
  const width = frameWidth + MARGIN * 2;
  const height = frameHeight + MARGIN + POINTER;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const card = { id: `card|${id}`, canvas, width, height };
  const context = canvas.getContext("2d");
  if (!context) return card;
  context.scale(scale, scale);
  const [left, top, middle] = [MARGIN, MARGIN, width / 2];

  const outline = new Path2D();
  if (round) outline.arc(middle, top + frameHeight / 2, frameWidth / 2, 0, Math.PI * 2);
  else outline.roundRect(left, top, frameWidth, frameHeight, 6);
  const pointer = new Path2D();
  pointer.moveTo(middle - POINTER, height - POINTER - 1.5);
  pointer.lineTo(middle + POINTER, height - POINTER - 1.5);
  pointer.lineTo(middle, height);
  pointer.closePath();
  context.fillStyle = "#ffffff";
  context.save();
  context.shadowColor = "rgba(0,0,0,0.55)";
  context.shadowBlur = 6 * scale;
  context.fill(outline);
  context.restore();
  context.fill(pointer);

  context.save();
  const inner = new Path2D();
  if (round) inner.arc(middle, top + frameHeight / 2, picture.width / 2, 0, Math.PI * 2);
  else inner.roundRect(left + FRAME, top + FRAME, picture.width, picture.height, 4);
  context.clip(inner);
  context.fillStyle = "#1f2937";
  context.fillRect(left, top, frameWidth, frameHeight);
  const crop = coverCrop({ width: image.naturalWidth, height: image.naturalHeight }, picture);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, left + FRAME, top + FRAME, picture.width, picture.height);
  context.restore();

  context.textBaseline = "middle";
  context.textAlign = "center";
  if (caption) {
    context.font = "600 11px system-ui, sans-serif";
    const text = fitText(context, caption, picture.width - (round ? 4 : 2));
    if (round) {
      const pill = Math.min(context.measureText(text).width + 10, frameWidth + 4);
      context.fillStyle = "rgba(0,0,0,0.8)";
      context.beginPath();
      context.roundRect(middle - pill / 2, top + frameHeight - CAPTION, pill, CAPTION - 1, 8);
      context.fill();
      context.fillStyle = "#ffffff";
      context.fillText(text, middle, top + frameHeight - CAPTION / 2);
    } else {
      context.fillStyle = "#111827";
      context.fillText(text, middle, top + FRAME + picture.height + CAPTION / 2 + 0.5);
    }
  }
  if (count > 1) {
    const text = `+${count - 1 > 999 ? "999" : count - 1}`;
    context.font = "700 11px system-ui, sans-serif";
    const badge = Math.max(context.measureText(text).width + 10, 20);
    // On the corner of the frame, or on the edge of the circle.
    const right = round ? middle + frameWidth * 0.36 + badge / 2 : Math.min(left + frameWidth + 8, width - 1);
    const badgeTop = round ? top + frameHeight * 0.14 - 9 : 3;
    context.fillStyle = "#2563eb";
    context.strokeStyle = "#ffffff";
    context.lineWidth = 1.5;
    context.beginPath();
    context.roundRect(right - badge, badgeTop, badge, 18, 9);
    context.fill();
    context.stroke();
    context.fillStyle = "#ffffff";
    context.fillText(text, right - badge / 2, badgeTop + 9.5);
  }
  if (cards.size >= MAX_CARDS) cards.delete(cards.keys().next().value!);
  cards.set(id, card);
  return card;
}
