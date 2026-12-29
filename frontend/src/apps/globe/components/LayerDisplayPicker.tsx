import { useId } from "react";
import type { LayerDisplay } from "../layer-display";

/** Made-up wind for the previews: place, angle and colour of each arrow. */
const ARROWS: [x: number, y: number, angle: number, color: string][] = [
  [12, 12, 70, "#38bdf8"], [30, 10, 85, "#34d399"], [48, 12, 105, "#facc15"], [66, 15, 125, "#f97316"],
  [14, 26, 60, "#38bdf8"], [32, 24, 80, "#34d399"], [50, 26, 110, "#f97316"], [67, 30, 140, "#e11d48"],
  [12, 39, 50, "#38bdf8"], [30, 38, 75, "#34d399"], [48, 40, 115, "#facc15"], [65, 42, 145, "#f97316"],
];

function Preview({ display }: { display: LayerDisplay }) {
  const id = useId();
  return <svg viewBox="0 0 80 48" className="block h-12 w-full" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
    <rect width="80" height="48" fill="#0b1324" />
    <path d="M4 30 Q14 22 26 26 T48 20 Q60 16 76 24 L76 48 L4 48 Z" fill="#14233d" />
    {display !== "vectors" && <>
      <defs><linearGradient id={id} x1="0" y1="0.2" x2="1" y2="0.8">
        <stop offset="0" stopColor="#38bdf8" /><stop offset="0.35" stopColor="#34d399" /><stop offset="0.6" stopColor="#facc15" />
        <stop offset="0.8" stopColor="#f97316" /><stop offset="1" stopColor="#e11d48" />
      </linearGradient></defs>
      <rect width="80" height="48" fill={`url(#${id})`} fillOpacity="0.75" />
    </>}
    {display !== "heatmap" && ARROWS.map(([x, y, angle, color], index) =>
      <path key={index} d="M0 5 L0 -5 M-3 -1.5 L0 -5 L3 -1.5" transform={`translate(${x} ${y}) rotate(${angle})`} fill="none"
        stroke={display === "both" ? "#ffffff" : color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />)}
  </svg>;
}

const OPTIONS: { value: LayerDisplay; label: string; description: string }[] = [
  { value: "vectors", label: "Vectors", description: "Arrows: direction and speed" },
  { value: "heatmap", label: "Heatmap", description: "Speed as colours, without direction" },
  { value: "both", label: "Both", description: "White arrows over the heat map of their speed" },
];

/** How a layer with directions is drawn, chosen from small previews as for the location display. */
export default function LayerDisplayPicker({ name, value, onChange }: { name: string; value: LayerDisplay; onChange: (value: LayerDisplay) => void }) {
  return <div role="radiogroup" aria-label={`Display of ${name}`} className="grid grid-cols-3 gap-1.5">
    {OPTIONS.map((option) => {
      const active = option.value === value;
      return <button key={option.value} type="button" role="radio" aria-checked={active} title={option.description} onClick={() => onChange(option.value)}
        className={`overflow-hidden rounded-lg border-2 text-left transition ${active ? "border-sky-400" : "border-gray-700 hover:border-gray-500"}`}>
        <Preview display={option.value} />
        <span className={`block truncate px-1.5 py-0.5 text-[11px] font-semibold ${active ? "bg-sky-500/15 text-white" : "bg-black/40 text-gray-300"}`}>{option.label}</span>
      </button>;
    })}
  </div>;
}
