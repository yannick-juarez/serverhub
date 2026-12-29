import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Button from "../../ui/Button";
import { resizePresets, type Size } from "./resize-presets";

export default function ResizeView({ url, name, busy, onCancel, onApply }: {
  url: string;
  name: string;
  busy: boolean;
  onCancel: () => void;
  onApply: (width: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [frame, setFrame] = useState<Size | null>(null);
  const presets = useMemo(() => (natural ? resizePresets(natural) : []), [natural]);
  const [width, setWidth] = useState<number | null>(null);
  const [custom, setCustom] = useState("");

  // Start on the middle preset once the image size is known.
  useEffect(() => {
    if (presets.length && width === null) setWidth(presets[Math.min(1, presets.length - 1)].width);
  }, [presets, width]);

  // "Contain" box of the original image, used as the 100% reference outline.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !natural) return;
    const measure = () => {
      const scale = Math.min(container.clientWidth / natural.width, container.clientHeight / natural.height, 1);
      setFrame({ width: natural.width * scale, height: natural.height * scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [natural]);

  const valid = natural !== null && width !== null && width >= 1 && width < natural.width;
  const height = natural && width ? Math.max(1, Math.round((natural.height / natural.width) * width)) : 0;
  const ratio = natural && width ? Math.min(1, width / natural.width) : 1;
  const presetIndex = presets.findIndex((preset) => preset.width === width);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !valid || busy || width === null) return;
      event.preventDefault();
      onApply(width);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [valid, busy, width, onApply]);

  return (
    <div className="flex h-full w-full flex-col gap-3">
      <div ref={containerRef} className="relative flex min-h-0 flex-1 items-center justify-center">
        <img src={url} alt="" className="hidden" onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        {frame && (
          // Dashed outline: the original size. Inside, the image shrinks to the chosen size, at the same scale.
          <div className="relative flex items-center justify-center rounded-sm border border-dashed border-white/25" style={{ width: frame.width, height: frame.height }}>
            <img src={url} alt={name} draggable={false}
              className="rounded-sm shadow-[0_0_0_1px_rgba(255,255,255,0.6)] transition-[width,height] duration-300 ease-out motion-reduce:transition-none"
              style={{ width: frame.width * ratio, height: frame.height * ratio }} />
            {natural && <span className="absolute right-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] tabular-nums text-gray-400">
              Original {natural.width} × {natural.height}
            </span>}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-stretch justify-center gap-2">
        {natural && presets.length === 0 && <p className="self-center text-xs text-gray-400">This image is already very small.</p>}
        <div role="radiogroup" aria-label="Size" className="flex flex-wrap gap-1.5">
          {presets.map((preset, index) => (
            <button key={preset.label} type="button" role="radio" aria-checked={index === presetIndex} disabled={busy}
              onClick={() => { setWidth(preset.width); setCustom(""); }}
              className={`flex min-w-24 flex-col items-start rounded-lg border px-3 py-1.5 text-left transition ${index === presetIndex
                ? "border-white bg-white text-black" : "border-white/10 bg-white/[0.03] text-gray-200 hover:bg-white/10"}`}>
              <span className="text-xs font-semibold">{preset.label}</span>
              <span className={`text-[11px] tabular-nums ${index === presetIndex ? "text-black/70" : "text-gray-400"}`}>
                {preset.width} × {preset.height} · {preset.percent}%
              </span>
            </button>
          ))}
        </div>
        <label className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${presetIndex < 0 && width !== null ? "border-white" : "border-white/10"} bg-white/[0.03]`}>
          <span className="text-gray-400">Custom</span>
          <input type="number" inputMode="numeric" min={1} max={natural ? natural.width - 1 : undefined} placeholder="width"
            value={custom} disabled={busy || !natural}
            onChange={(event) => { setCustom(event.target.value); const value = Number(event.target.value); setWidth(Number.isFinite(value) && value > 0 ? Math.round(value) : null); }}
            className="w-20 rounded border border-white/10 bg-black px-2 py-1 tabular-nums text-white focus:outline-none focus:ring-2 focus:ring-white/30"
            aria-label="Custom width in pixels" />
          <span className="tabular-nums text-gray-400">× {custom && height ? height : "…"} px</span>
        </label>
        <div className="flex items-center gap-2">
          {custom && natural && width !== null && !valid && <span className="text-xs text-[#eb6263]">Must be under {natural.width} px</span>}
          <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button size="sm" loading={busy} disabled={!valid} onClick={() => width !== null && onApply(width)}>
            Save {valid ? `${width} × ${height}` : "resized"} copy
          </Button>
        </div>
      </div>
    </div>
  );
}
