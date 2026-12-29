import { useId, type ReactNode } from "react";

import type { LocationDisplay } from "../location-display";

/** Made-up points for the previews: a dense group, a smaller one and a few strays. */
const SAMPLE: [number, number][] = [
  [20, 16], [23, 13], [17, 19], [25, 18], [21, 21], [18, 14], [26, 15], [22, 24], [15, 16], [24, 21], [19, 11], [28, 19],
  [55, 30], [58, 33], [52, 32], [57, 27], [60, 30],
  [40, 9], [66, 12], [35, 38], [70, 40], [10, 36],
];

function Backdrop({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 80 48" className="block h-12 w-full" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
    <rect width="80" height="48" fill="#0b1324" />
    <path d="M4 30 Q14 22 26 26 T48 20 Q60 16 76 24 L76 48 L4 48 Z" fill="#14233d" />
    <path d="M30 6 Q40 2 50 8 Q46 14 36 12 Z" fill="#14233d" />
    {[16, 32].map((y) => <line key={y} x1="0" x2="80" y1={y} y2={y} stroke="#ffffff" strokeOpacity="0.06" strokeWidth="0.5" />)}
    {[20, 40, 60].map((x) => <line key={x} x1={x} x2={x} y1="0" y2="48" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="0.5" />)}
    {children}
  </svg>;
}

const Dot = ({ x, y }: { x: number; y: number }) => <circle cx={x} cy={y} r="1.6" fill="#fb923c" stroke="#ffffff" strokeWidth="0.6" />;

function DotsPreview() {
  return <Backdrop>{SAMPLE.map(([x, y], index) => <Dot key={index} x={x} y={y} />)}</Backdrop>;
}

function Bubble({ x, y, count, r }: { x: number; y: number; count: number; r: number }) {
  return <g>
    <circle cx={x} cy={y} r={r + 1.5} fill="#fb923c" fillOpacity="0.25" />
    <circle cx={x} cy={y} r={r} fill="#fb923c" stroke="#ffffff" strokeWidth="0.8" />
    <text x={x} y={y + 0.2} textAnchor="middle" dominantBaseline="middle" fontSize={r * 0.95} fontWeight="700" fill="#ffffff" fontFamily="system-ui, sans-serif">{count}</text>
  </g>;
}

function GatherPreview() {
  return <Backdrop>
    <Bubble x={21} y={17} r={7} count={12} />
    <Bubble x={56} y={30} r={5} count={5} />
    {SAMPLE.slice(17).map(([x, y], index) => <Dot key={index} x={x} y={y} />)}
  </Backdrop>;
}

function HeatmapPreview() {
  const id = useId();
  return <Backdrop>
    <defs>
      <radialGradient id={`${id}-hot`}>
        <stop offset="0" stopColor="#ef4444" stopOpacity="0.95" />
        <stop offset="0.3" stopColor="#facc15" stopOpacity="0.85" />
        <stop offset="0.6" stopColor="#84cc16" stopOpacity="0.6" />
        <stop offset="0.8" stopColor="#06b6d4" stopOpacity="0.4" />
        <stop offset="1" stopColor="#2563eb" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-warm`}>
        <stop offset="0" stopColor="#84cc16" stopOpacity="0.8" />
        <stop offset="0.5" stopColor="#06b6d4" stopOpacity="0.5" />
        <stop offset="1" stopColor="#2563eb" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="21" cy="17" rx="15" ry="12" fill={`url(#${id}-hot)`} />
    <ellipse cx="56" cy="30" rx="10" ry="8" fill={`url(#${id}-warm)`} />
  </Backdrop>;
}

const OPTIONS: { value: LocationDisplay; label: string; description: string; preview: () => ReactNode }[] = [
  { value: "dots", label: "Dots", description: "Every location as a point", preview: DotsPreview },
  { value: "gather", label: "Gather", description: "Nearby points merge into count bubbles", preview: GatherPreview },
  { value: "heatmap", label: "Heatmap", description: "Dense groups as a heat map, instead of points", preview: HeatmapPreview },
];

/** How locations are drawn on the globe, chosen from small previews as for the tile providers. */
export default function LocationDisplayPicker({ value, onChange }: { value: LocationDisplay; onChange: (value: LocationDisplay) => void }) {
  return <div role="radiogroup" aria-label="Location display" className="grid grid-cols-3 gap-1.5">
    {OPTIONS.map(({ value: option, label, description, preview: Preview }) => {
      const active = option === value;
      return <button key={option} type="button" role="radio" aria-checked={active} title={description} onClick={() => onChange(option)}
        className={`overflow-hidden rounded-lg border-2 text-left transition ${active ? "border-green-500" : "border-gray-700 hover:border-gray-500"}`}>
        <Preview />
        <span className={`block px-1.5 py-0.5 text-[11px] font-semibold ${active ? "bg-green-500/15 text-white" : "bg-black/40 text-slate-300"}`}>{label}</span>
      </button>;
    })}
  </div>;
}
