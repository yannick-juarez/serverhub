import { useState } from "react";

/**
 * A single-series trend line with a hover crosshair and readout (Monitoring, Orders).
 * `labels` name each point in the readout ("Dec 14", "14:05"); `bars` draws columns instead of a line.
 */
export default function Sparkline({ values, labels, max, format, label, color = "#ffffff", bars = false, className = "h-12" }: {
  values: number[];
  labels?: string[];
  max?: number;
  format: (value: number) => string;
  label: string;
  color?: string;
  bars?: boolean;
  className?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 200;
  const height = 48;
  const top = Math.max(max ?? 0, ...values, 1);
  // Negative values (a loss) go below the zero line rather than being cut off.
  const bottom = Math.min(0, ...values);
  const slot = width / Math.max(1, values.length);
  const point = (value: number, index: number) => {
    const x = bars ? slot * index + slot / 2 : values.length > 1 ? (index / (values.length - 1)) * width : width;
    const y = height - 2 - ((value - bottom) / (top - bottom)) * (height - 4);
    return { x, y };
  };
  const coords = values.map(point);
  const line = coords.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = coords.length > 1 ? `M0,${height} L${line.split(" ").join(" L")} L${width},${height} Z` : "";
  const active = hover !== null ? coords[hover] : null;

  return (
    <div className={`relative w-full ${className}`}>
      <svg role="img" aria-label={`${label}: ${values.length} points`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
        className="h-full w-full overflow-visible"
        onMouseMove={(event) => {
          if (!values.length || (!bars && values.length < 2)) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / rect.width;
          const index = bars ? Math.floor(ratio * values.length) : Math.round(ratio * (values.length - 1));
          setHover(Math.min(values.length - 1, Math.max(0, index)));
        }}
        onMouseLeave={() => setHover(null)}>
        <line x1="0" x2={width} y1={height - 0.5} y2={height - 0.5} className="stroke-white/10" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {bars
          ? coords.map(({ x, y }, index) => <rect key={index} x={x - slot * 0.36} width={slot * 0.72} y={y} height={Math.max(0, height - 1 - y)} rx="0.6"
            fill={color} fillOpacity={hover === index ? 0.95 : 0.55} />)
          : coords.length > 1 && <>
            <path d={area} fill={color} fillOpacity="0.08" />
            <polyline points={line} fill="none" stroke={color} strokeOpacity="0.8" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </>}
        {active && !bars && <line x1={active.x} x2={active.x} y1="0" y2={height} className="stroke-white/30" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {active && hover !== null && (
        <>
          {!bars && <span aria-hidden="true" className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-black"
            style={{ left: `${(active.x / width) * 100}%`, top: `${(active.y / height) * 100}%` }} />}
          <span className="pointer-events-none absolute -top-6 z-10 whitespace-nowrap rounded border border-white/10 bg-zinc-950 px-1.5 py-0.5 text-[11px] tabular-nums text-white shadow"
            style={{ left: `${(active.x / width) * 100}%`, transform: `translateX(${active.x > width * 0.75 ? "-100%" : active.x < width * 0.25 ? "0" : "-50%"})` }}>
            {format(values[hover])}{labels?.[hover] ? ` · ${labels[hover]}` : ""}
          </span>
        </>
      )}
    </div>
  );
}
