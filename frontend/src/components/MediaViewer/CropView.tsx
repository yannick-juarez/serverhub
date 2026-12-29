import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Button from "../../ui/Button";

/** Crop area in fractions (0–1) of the displayed image, which the server auto-orients the same way. */
export type CropBox = { x: number; y: number; width: number; height: number };

type Handle = "move" | "nw" | "ne" | "sw" | "se" | "new";
type Drag = { handle: Handle; startX: number; startY: number; start: CropBox };

const MIN = 0.02;
const RATIOS: Array<{ label: string; value: number | "original" | null }> = [
  { label: "Free", value: null },
  { label: "Original", value: "original" },
  { label: "1:1", value: 1 },
  { label: "4:3", value: 4 / 3 },
  { label: "16:9", value: 16 / 9 },
  { label: "3:4", value: 3 / 4 },
];

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** Largest centred box of pixel ratio `ratio` within 80% of the image. */
function fitBox(ratio: number, natural: { width: number; height: number }): CropBox {
  const fractionRatio = ratio * (natural.height / natural.width);
  let width = 0.8;
  let height = width / fractionRatio;
  if (height > 0.8) { height = 0.8; width = height * fractionRatio; }
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

export default function CropView({ url, name, busy, onCancel, onApply }: {
  url: string;
  name: string;
  busy: boolean;
  onCancel: () => void;
  onApply: (box: CropBox) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [display, setDisplay] = useState<{ width: number; height: number } | null>(null);
  const [box, setBox] = useState<CropBox>({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
  const [ratioIndex, setRatioIndex] = useState(0);

  const ratioSetting = RATIOS[ratioIndex].value;
  const pixelRatio = ratioSetting === "original" ? (natural ? natural.width / natural.height : null) : ratioSetting;

  // The image is laid out at an exact "contain" size, so the overlay can sit on its pixels.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !natural) return;
    const measure = () => {
      const scale = Math.min(container.clientWidth / natural.width, container.clientHeight / natural.height, 1);
      setDisplay({ width: Math.round(natural.width * scale), height: Math.round(natural.height * scale) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [natural]);

  useEffect(() => {
    if (natural && pixelRatio) setBox(fitBox(pixelRatio, natural));
  }, [pixelRatio, natural]);

  const pointer = (event: { clientX: number; clientY: number }) => {
    const rect = frameRef.current!.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / rect.width, 0, 1), y: clamp((event.clientY - rect.top) / rect.height, 0, 1) };
  };

  const begin = (handle: Handle) => (event: ReactPointerEvent) => {
    if (busy || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    frameRef.current?.setPointerCapture(event.pointerId);
    const point = pointer(event);
    drag.current = { handle, startX: point.x, startY: point.y, start: handle === "new" ? { x: point.x, y: point.y, width: 0, height: 0 } : box };
  };

  const onMove = (event: ReactPointerEvent) => {
    const current = drag.current;
    if (!current || !natural) return;
    const point = pointer(event);
    const { start } = current;
    if (current.handle === "move") {
      setBox({
        ...start,
        x: clamp(start.x + point.x - current.startX, 0, 1 - start.width),
        y: clamp(start.y + point.y - current.startY, 0, 1 - start.height),
      });
      return;
    }
    // Corner (or a fresh drag): the opposite corner stays put.
    const anchor = current.handle === "new" ? { x: current.startX, y: current.startY } : {
      x: current.handle.includes("w") ? start.x + start.width : start.x,
      y: current.handle.includes("n") ? start.y + start.height : start.y,
    };
    let width = Math.abs(point.x - anchor.x);
    let height = Math.abs(point.y - anchor.y);
    if (pixelRatio) {
      const fractionRatio = pixelRatio * (natural.height / natural.width);
      if (width / Math.max(height, 1e-6) > fractionRatio) width = height * fractionRatio;
      else height = width / fractionRatio;
    }
    setBox({
      x: point.x < anchor.x ? anchor.x - width : anchor.x,
      y: point.y < anchor.y ? anchor.y - height : anchor.y,
      width, height,
    });
  };

  const onUp = () => {
    drag.current = null;
    // A click without a drag would leave an empty box: fall back to the whole image.
    setBox((prev) => (prev.width < MIN || prev.height < MIN ? (natural && pixelRatio ? fitBox(pixelRatio, natural) : { x: 0, y: 0, width: 1, height: 1 }) : prev));
  };

  // Arrow keys nudge the box (Shift for bigger steps); Enter saves.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter") { event.preventDefault(); onApply(box); return; }
      const step = event.shiftKey ? 0.05 : 0.005;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      setBox((prev) => ({ ...prev, x: clamp(prev.x + delta[0], 0, 1 - prev.width), y: clamp(prev.y + delta[1], 0, 1 - prev.height) }));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [box, onApply]);

  const pixels = natural ? `${Math.round(box.width * natural.width)} × ${Math.round(box.height * natural.height)} px` : "";
  const corner = "absolute h-3.5 w-3.5 rounded-sm border-2 border-black bg-white shadow";

  return (
    <div className="flex h-full w-full flex-col gap-3">
      <div ref={containerRef} className="relative flex min-h-0 flex-1 items-center justify-center">
        <img src={url} alt="" className="hidden" onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        {display && (
          <div ref={frameRef} className="relative touch-none select-none overflow-hidden" style={{ width: display.width, height: display.height }}
            onPointerDown={begin("new")} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <img src={url} alt={name} draggable={false} className="pointer-events-none h-full w-full" />
            <div className="absolute cursor-move border border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.62)]" onPointerDown={begin("move")}
              style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}>
              {/* Rule of thirds */}
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/35" />
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/35" />
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/35" />
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/35" />
              <span className={`${corner} -left-[7px] -top-[7px] cursor-nwse-resize`} onPointerDown={begin("nw")} />
              <span className={`${corner} -right-[7px] -top-[7px] cursor-nesw-resize`} onPointerDown={begin("ne")} />
              <span className={`${corner} -bottom-[7px] -left-[7px] cursor-nesw-resize`} onPointerDown={begin("sw")} />
              <span className={`${corner} -bottom-[7px] -right-[7px] cursor-nwse-resize`} onPointerDown={begin("se")} />
            </div>
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-center gap-2">
        <div role="radiogroup" aria-label="Aspect ratio" className="flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
          {RATIOS.map((ratio, index) => (
            <button key={ratio.label} type="button" role="radio" aria-checked={index === ratioIndex} disabled={busy}
              onClick={() => setRatioIndex(index)}
              className={`rounded-md px-2.5 py-1 text-xs transition ${index === ratioIndex ? "bg-white text-black" : "text-gray-300 hover:bg-white/10"}`}>
              {ratio.label}
            </button>
          ))}
        </div>
        <span className="w-32 text-center text-xs tabular-nums text-gray-400">{pixels}</span>
        <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button size="sm" loading={busy} onClick={() => onApply(box)}>Save cropped copy</Button>
      </div>
    </div>
  );
}
