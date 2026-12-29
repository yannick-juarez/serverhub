import { useEffect, useState } from "react";

/** A duration in seconds: common presets, or a count and a unit. 0 means "on every run". */
const UNITS = [
  { id: "seconds", label: "seconds", seconds: 1 },
  { id: "minutes", label: "minutes", seconds: 60 },
  { id: "hours", label: "hours", seconds: 3600 },
  { id: "days", label: "days", seconds: 86400 },
] as const;
type UnitId = (typeof UNITS)[number]["id"];

const PRESETS = [
  { label: "Every run", seconds: 0 },
  { label: "5 min", seconds: 300 },
  { label: "1 h", seconds: 3600 },
  { label: "2 h", seconds: 7200 },
  { label: "6 h", seconds: 21600 },
  { label: "1 day", seconds: 86400 },
];

/** The largest unit the value is a whole number of. */
const unitFor = (seconds: number): UnitId =>
  [...UNITS].reverse().find((unit) => seconds > 0 && seconds % unit.seconds === 0)?.id ?? "minutes";

function describeDuration(seconds: number): string {
  if (seconds <= 0) return "Downloads on every run";
  const unit = UNITS.find((item) => item.id === unitFor(seconds))!;
  const count = seconds / unit.seconds;
  return `Reused for ${count.toLocaleString()} ${count === 1 ? unit.label.slice(0, -1) : unit.label}`;
}

export default function DurationInput({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  const seconds = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  const [unit, setUnit] = useState<UnitId>(() => unitFor(seconds));
  const factor = UNITS.find((item) => item.id === unit)!.seconds;
  const [draft, setDraft] = useState(() => seconds ? String(seconds / factor) : "");

  // A preset or another edit changed the value: show it in its natural unit.
  useEffect(() => {
    const current = Number(draft) * factor;
    if (Math.round(current) === seconds && (seconds !== 0 || draft === "" || draft === "0")) return;
    const next = unitFor(seconds);
    setUnit(next);
    setDraft(seconds ? String(seconds / UNITS.find((item) => item.id === next)!.seconds) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds]);

  const commit = (text: string, unitId: UnitId) => {
    setDraft(text);
    const count = Number(text);
    if (text.trim() === "" || !Number.isFinite(count) || count < 0) return;
    onChange(Math.round(count * UNITS.find((item) => item.id === unitId)!.seconds));
  };

  return <div className="space-y-1.5">
    <div className="flex flex-wrap gap-1">
      {PRESETS.map((preset) => {
        const on = preset.seconds === seconds;
        return <button key={preset.label} type="button" aria-pressed={on} onClick={() => onChange(preset.seconds)}
          className={`rounded border px-1.5 py-0.5 text-[10.5px] ${on ? "border-white bg-white text-zinc-950" : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"}`}>
          {preset.label}
        </button>;
      })}
    </div>
    <div className="flex gap-1.5">
      <input type="number" min={0} step="any" inputMode="decimal" aria-label="Interval"
        className="w-full min-w-0 flex-1 rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-white/40"
        value={draft} placeholder="0" onChange={(event) => commit(event.target.value, unit)} />
      <select aria-label="Unit" value={unit}
        className="rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-white/40"
        onChange={(event) => { const next = event.target.value as UnitId; setUnit(next); commit(draft, next); }}>
        {UNITS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </div>
    <p className="text-[11px] text-slate-400">{describeDuration(seconds)}</p>
  </div>;
}
