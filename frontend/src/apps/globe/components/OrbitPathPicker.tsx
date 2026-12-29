import type { ReactNode } from "react";
import type { OrbitPathMode } from "../orbits";

/** Made-up objects for the previews: dots around a small Earth. */
const DOTS: [number, number, string][] = [[14, 12, "#22d3ee"], [64, 30, "#22d3ee"], [58, 9, "#facc15"], [22, 38, "#e879f9"], [70, 18, "#fb923c"], [10, 26, "#22d3ee"]];

function Backdrop({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 80 48" className="block h-10 w-full" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
    <rect width="80" height="48" fill="#070b16" />
    <circle cx="40" cy="24" r="9" fill="#14233d" stroke="#2c4a75" strokeWidth="0.8" />
    {children}
    {DOTS.map(([x, y, color], index) => <circle key={index} cx={x} cy={y} r="1.4" fill={color} />)}
  </svg>;
}

const Orbit = ({ rx, ry, rotate, color, opacity = 0.55, width = 0.6 }: { rx: number; ry: number; rotate: number; color: string; opacity?: number; width?: number }) =>
  <ellipse cx="40" cy="24" rx={rx} ry={ry} transform={`rotate(${rotate} 40 24)`} fill="none" stroke={color} strokeOpacity={opacity} strokeWidth={width} />;

const OPTIONS: { value: OrbitPathMode; label: string; description: string; preview: ReactNode }[] = [
  { value: "none", label: "None", description: "Objects only, no orbit drawn", preview: <Backdrop>{null}</Backdrop> },
  {
    value: "active", label: "Active", description: "The orbit of the selected object only",
    preview: <Backdrop><Orbit rx={30} ry={10} rotate={-18} color="#22d3ee" opacity={1} width={1.1} /><circle cx="68" cy="16" r="2.2" fill="#ffffff" /></Backdrop>,
  },
  {
    value: "all", label: "All (filtered)", description: "The orbits of every object the filters keep",
    preview: <Backdrop>
      <Orbit rx={30} ry={10} rotate={-18} color="#22d3ee" />
      <Orbit rx={22} ry={14} rotate={35} color="#22d3ee" />
      <Orbit rx={36} ry={18} rotate={5} color="#facc15" />
      <Orbit rx={16} ry={12} rotate={-60} color="#22d3ee" />
      <Orbit rx={38} ry={8} rotate={70} color="#e879f9" />
    </Backdrop>,
  },
];

/** Which orbits Globe draws, chosen from small previews as for the location display. */
export default function OrbitPathPicker({ value, onChange }: { value: OrbitPathMode; onChange: (value: OrbitPathMode) => void }) {
  return <div role="radiogroup" aria-label="Orbits shown" className="grid grid-cols-3 gap-1.5">
    {OPTIONS.map((option) => {
      const active = option.value === value;
      return <button key={option.value} type="button" role="radio" aria-checked={active} title={option.description} onClick={() => onChange(option.value)}
        className={`overflow-hidden rounded-lg border-2 text-left transition ${active ? "border-violet-400" : "border-gray-700 hover:border-gray-500"}`}>
        {option.preview}
        <span className={`block truncate px-1.5 py-0.5 text-[11px] font-semibold ${active ? "bg-violet-500/15 text-white" : "bg-black/40 text-slate-300"}`}>{option.label}</span>
      </button>;
    })}
  </div>;
}
