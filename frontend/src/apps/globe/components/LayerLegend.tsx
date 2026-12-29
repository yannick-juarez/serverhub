import { LuLoaderCircle, LuX } from "react-icons/lu";
import { describePeriod } from "../event-timeline";
import { layerPeriod } from "../layers";
import type { LayerState } from "../useGlobeLayers";
import { SourceWarnings } from "./SourceWarnings";

const number = (value: number) => value.toLocaleString("en", { maximumSignificantDigits: 3 });

/** The layers on the globe: what their colours mean, and the period they cover when the timeline is out of it. */
export default function LayerLegend({ layers, cursorMs, onSeek, onHide }: {
  layers: { key: string; name: string; state?: LayerState }[];
  cursorMs: number;
  onSeek: (ms: number) => void;
  onHide: (key: string) => void;
}) {
  if (!layers.length) return null;
  return <div role="group" aria-label="Layers on the globe"
    className="pointer-events-auto absolute bottom-[calc(var(--globe-bottom,0px)+0.5rem)] left-[calc(var(--globe-left,0px)+0.5rem)] z-30 w-60 max-w-[calc(100%-1rem-var(--globe-left,0px))] space-y-2.5 rounded-lg border border-white/10 bg-black/75 p-2.5 text-[11px] text-gray-300 backdrop-blur-md">
    {layers.map(({ key, name, state }) => {
      const { layer, error, warnings } = state ?? {};
      const period = layer && layerPeriod(layer);
      const outside = period && (cursorMs < period.start || cursorMs > period.end);
      return <section key={key} aria-label={name}>
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-gray-100" title={name}>{name}</h3>
          <button type="button" onClick={() => onHide(key)} aria-label={`Hide ${name}`} title="Hide this layer"
            className="shrink-0 rounded p-0.5 text-gray-400 transition hover:bg-white/10 hover:text-white"><LuX className="h-3.5 w-3.5" /></button>
        </div>
        {!layer && !error && <p role="status" className="mt-1 flex items-center gap-1.5 text-gray-400">
          <LuLoaderCircle className="h-3 w-3 animate-spin" />Loading… A first download can take a minute.
        </p>}
        {error && <p role="alert" className="mt-1 break-words text-amber-300">{error}</p>}
        {layer && <>
          <div className="mt-1.5 h-2 rounded-sm" style={{ background: `linear-gradient(to right, ${layer.style.colors.join(", ")})` }} />
          <div className="mt-0.5 flex justify-between tabular-nums text-gray-400">
            <span>{number(layer.style.min)}</span>
            <span>{number((layer.style.min + layer.style.max) / 2)}</span>
            <span>{number(layer.style.max)}{layer.style.unit && ` ${layer.style.unit}`}</span>
          </div>
          {outside && <button type="button" onClick={() => onSeek(cursorMs < period.start ? period.start : period.end)}
            className="mt-1 w-full rounded border border-amber-400/30 bg-amber-500/10 px-1.5 py-1 text-left text-amber-100 hover:bg-amber-500/20">
            No data at this time. Go to {describePeriod(period)}
          </button>}
          <SourceWarnings source={key} warnings={warnings} className="mt-1" />
        </>}
      </section>;
    })}
  </div>;
}
