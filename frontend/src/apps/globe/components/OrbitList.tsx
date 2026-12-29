import { useId, useMemo, useState } from "react";
import { LuRotateCcw, LuSlidersHorizontal } from "react-icons/lu";
import type { OrbitClass } from "../../../api/graphs";
import {
  activeFilterCount, compareOrbits, emptyOrbitFilters, ORBIT_CLASS_COLORS, ORBIT_CLASS_LABELS, ORBIT_CLASSES, ORBIT_SORTS, orbitColor, type OrbitFilters, type OrbitSort,
} from "../orbits";
import type { OrbitLoad } from "../useOrbitObjects";
import type { OrbitItem } from "./OrbitObjects";
import { FIRST_ROWS, MORE_ROWS } from "./list-page";

const inputClass = "w-full min-w-0 rounded border border-white/10 bg-black/40 px-1.5 py-1 text-xs text-gray-100 outline-none placeholder:text-gray-600 focus:border-white/40";

const number = (value: number, digits = 1) => value.toLocaleString("en", { maximumFractionDigits: digits });
const parse = (text: string) => text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text);

function RangeField({ label, unit, range, onChange, step = "any" }: {
  label: string; unit: string; range: { min: number | null; max: number | null }; step?: string;
  onChange: (range: { min: number | null; max: number | null }) => void;
}) {
  return <label className="block">
    <span className="mb-0.5 block text-[10px] uppercase tracking-wide text-gray-400">{label} <span className="normal-case text-gray-500">({unit})</span></span>
    <span className="flex items-center gap-1">
      <input className={inputClass} type="number" step={step} placeholder="min" aria-label={`${label} minimum`}
        value={range.min ?? ""} onChange={(event) => onChange({ ...range, min: parse(event.target.value) })} />
      <span className="text-gray-500">–</span>
      <input className={inputClass} type="number" step={step} placeholder="max" aria-label={`${label} maximum`}
        value={range.max ?? ""} onChange={(event) => onChange({ ...range, max: parse(event.target.value) })} />
    </span>
  </label>;
}

/** The objects in orbit of an output, with its own filters. */
export default function OrbitList({ items, all, load, filters, onFiltersChange, selectedId, onSelect }: {
  /** Objects passing the search of the window and the filters: the globe draws only them. */
  items: OrbitItem[];
  /** Every object loaded. */
  all: OrbitItem[];
  load: OrbitLoad;
  filters: OrbitFilters; onFiltersChange: (filters: OrbitFilters) => void;
  selectedId: string | null; onSelect: (id: string | null) => void;
}) {
  const filtersId = useId();
  const [shown, setShown] = useState(FIRST_ROWS);
  const [sort, setSort] = useState<OrbitSort>("name");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const classCounts = useMemo(() => {
    const counts = Object.fromEntries(ORBIT_CLASSES.map((name) => [name, 0])) as Record<OrbitClass, number>;
    for (const { row } of all) if (row.orbitClass in counts) counts[row.orbitClass]++;
    return counts;
  }, [all]);
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { row } of all) if (row.category) counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [all]);
  const sorted = useMemo(() => { const compare = compareOrbits(sort); return [...items].sort((a, b) => compare(a.row, b.row)); }, [items, sort]);
  const set = (patch: Partial<OrbitFilters>) => { setShown(FIRST_ROWS); onFiltersChange({ ...filters, ...patch }); };
  const toggle = <T,>(list: T[], value: T) => list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  const hiddenFilters = activeFilterCount(filters);
  const visible = sorted.slice(0, shown);
  const chip = (on: boolean) => `flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] ${on ? "border-white/60 bg-white/15 text-white" : "border-white/10 text-gray-300 hover:bg-white/10"}`;
  if (!all.length) return <p role="status" className="text-[11px] text-gray-400">{load.loading ? `Loading objects… ${load.total ? `${load.loaded.toLocaleString("en")} / ${load.total.toLocaleString("en")}` : ""}` : "No object."}</p>;
  return <div className="space-y-1">
        <div className="flex items-center gap-2 text-[11px] text-gray-400">
          <span className="mr-auto tabular-nums" role="status">
            {items.length.toLocaleString("en")} of {all.length.toLocaleString("en")}{items.length !== all.length ? " · only these are on the map" : ""}
          </span>
          <select aria-label="Sort objects" value={sort} onChange={(event) => { setShown(FIRST_ROWS); setSort(event.target.value as OrbitSort); }}
            className="rounded border border-white/10 bg-black/40 px-1 py-0.5 text-[11px] text-gray-200 outline-none">
            {ORBIT_SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <button type="button" onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen} aria-controls={filtersId}
            title={filtersOpen ? "Hide filters" : "Show filters"}
            className={`relative flex shrink-0 items-center justify-center rounded-md border px-2 py-1 ${filtersOpen || hiddenFilters ? "border-violet-300/50 bg-violet-400/15 text-violet-100" : "border-white/10 bg-black/40 text-gray-300 hover:bg-white/10"}`}>
            <LuSlidersHorizontal className="h-3 w-3" />
            <span className="sr-only">Filters</span>
            {hiddenFilters > 0 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-violet-500 px-1.5 text-[10px] font-semibold text-white">{hiddenFilters}</span>}
          </button>
        </div>
        {filtersOpen && <div id={filtersId} className="space-y-2 rounded-md border border-white/10 bg-white/[0.03] p-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Filters</span>
            {hiddenFilters > 0 && <button type="button" onClick={() => { setShown(FIRST_ROWS); onFiltersChange(emptyOrbitFilters()); }}
              className="flex items-center gap-1 text-[11px] text-gray-400 hover:text-white"><LuRotateCcw className="h-3 w-3" />Reset</button>}
          </div>
          <div>
            <span className="mb-1 block text-[10px] uppercase tracking-wide text-gray-400">Orbit type</span>
            <div role="group" aria-label="Orbit types" className="flex flex-wrap gap-1">
              {ORBIT_CLASSES.map((name) => {
                const on = filters.classes.includes(name);
                return <button key={name} type="button" aria-pressed={on} title={ORBIT_CLASS_LABELS[name]} onClick={() => set({ classes: toggle(filters.classes, name) })} className={chip(on)}>
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ORBIT_CLASS_COLORS[name] }} />{name}
                  <span className="tabular-nums text-gray-400">{classCounts[name].toLocaleString()}</span>
                </button>;
              })}
            </div>
          </div>
          {categories.length > 0 && <div>
            <span className="mb-1 block text-[10px] uppercase tracking-wide text-gray-400">Category</span>
            <div role="group" aria-label="Categories" className="flex flex-wrap gap-1">
              {categories.slice(0, 24).map((category) => <button key={category} type="button" aria-pressed={filters.categories.includes(category)}
                onClick={() => set({ categories: toggle(filters.categories, category) })} className={chip(filters.categories.includes(category))}>{category}</button>)}
            </div>
          </div>}
          <div className="grid grid-cols-2 gap-2">
            <RangeField label="Period" unit="min" range={filters.period} onChange={(period) => set({ period })} />
            <RangeField label="Inclination" unit="°" range={filters.inclination} onChange={(inclination) => set({ inclination })} />
            <RangeField label="Apogee" unit="km" range={filters.apogee} onChange={(apogee) => set({ apogee })} />
            <RangeField label="Perigee" unit="km" range={filters.perigee} onChange={(perigee) => set({ perigee })} />
            <RangeField label="Launch year" unit="year" step="1" range={filters.launch} onChange={(launch) => set({ launch })} />
            <label className="block">
              <span className="mb-0.5 block text-[10px] uppercase tracking-wide text-gray-400">Epoch age <span className="normal-case text-gray-500">(max days)</span></span>
              <input className={inputClass} type="number" min={0} step="any" placeholder="any" aria-label="Maximum epoch age in days"
                value={filters.maxAgeDays ?? ""} onChange={(event) => set({ maxAgeDays: parse(event.target.value) })} />
            </label>
          </div>
        </div>}
      {items.length === 0 && <p className="text-[11px] text-gray-400">No object matches this search and these filters.</p>}
      <div className="space-y-0.5">
      {visible.map((item) => {
        const { row } = item;
        const open = item.id === selectedId;
        return <div key={item.id} className={`rounded ${open ? "bg-violet-400/10" : ""}`}>
          <button type="button" onClick={() => onSelect(open ? null : item.id)} aria-pressed={open} title={open ? "Close the details" : "Show the details"}
            className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-white/5">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: orbitColor(row) }} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs text-gray-100" title={row.name}>{row.name}</span>
              <span className="block truncate text-[10.5px] tabular-nums text-gray-400">
                {row.noradId}{row.cosparId ? ` · ${row.cosparId}` : ""} · {number(row.inclination)}° · {number(row.periodMinutes)} min
              </span>
            </span>
            <span className="shrink-0 text-[10px] font-semibold" style={{ color: ORBIT_CLASS_COLORS[row.orbitClass] }}>{row.orbitClass}</span>
          </button>
        </div>;
      })}
      </div>
      {items.length > shown && <button type="button" onClick={() => setShown((count) => count + MORE_ROWS)} className="w-full py-1 text-xs text-violet-300 hover:text-violet-100">
        Show {Math.min(MORE_ROWS, items.length - shown)} more
      </button>}
  </div>;
}
