import { useId, useState } from 'react';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { HiCheck, HiChevronDown, HiOutlineSquares2X2 } from 'react-icons/hi2';
import SearchBar from '../../ui/SearchBar';
import { DETECTION_CLASSES, filterDetectionClassGroups, type DetectionModel } from './detection';
import { formatModelSize, MODELS, type ModelStatus } from './detectionModels';

function modelStatusLabel(status: ModelStatus): string {
  switch (status.phase) {
    case 'checking': return 'Checking…';
    case 'available': return 'Not downloaded';
    case 'downloading': return `Downloading ${Math.round((status.progress ?? 0) * 100)}%`;
    case 'saving': return 'Saving…';
    case 'downloaded': return 'Downloaded';
    case 'error': return 'Unavailable';
  }
}

export function DetectionModelPicker({ value, onChange, statuses }: {
  value: DetectionModel;
  onChange: (model: DetectionModel) => void;
  statuses: Record<DetectionModel, ModelStatus>;
}) {
  const name = useId();
  return <fieldset className="min-w-0">
    <legend className="mb-2 text-xs text-slate-300">Model</legend>
    <div className="space-y-2">
      {(Object.keys(MODELS) as DetectionModel[]).map((model) => {
        const status = statuses[model];
        const selected = model === value;
        const size = status.bytes ? formatModelSize(status.bytes) : `~${formatModelSize(MODELS[model].estimatedBytes)}`;
        return <label key={model} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition focus-within:ring-2 focus-within:ring-emerald-300 ${selected ? 'border-emerald-400/50 bg-emerald-400/10' : 'border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/5'}`}>
          <input type="radio" name={name} value={model} checked={selected} onChange={() => onChange(model)} className="sr-only" />
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-medium text-slate-100">{MODELS[model].name}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
              <span>{size}</span>
              <span aria-hidden="true">·</span>
              <span className={status.phase === 'downloaded' ? 'text-emerald-300' : status.phase === 'error' ? 'text-rose-300' : ''}>{modelStatusLabel(status)}</span>
            </span>
          </span>
          {selected && <HiCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-300" />}
        </label>;
      })}
    </div>
  </fieldset>;
}

export function DetectionClassPicker({ value, onChange }: { value: string[]; onChange: (classes: string[]) => void }) {
  const [query, setQuery] = useState('');
  const groups = filterDetectionClassGroups(query);
  const selected = new Set(value);

  return <div>
    <p className="mb-2 text-xs text-slate-300">Object classes</p>
    <Popover className="relative">
      <PopoverButton aria-label={`Object classes: ${value.length} selected`}
        className="flex w-full items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-left text-xs text-slate-100 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
        <HiOutlineSquares2X2 aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{value.length} of {DETECTION_CLASSES.length} selected</span>
          <span className="mt-0.5 block truncate text-[11px] text-slate-400">{value.length ? value.join(', ') : 'Choose objects to detect'}</span>
        </span>
        <HiChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
      </PopoverButton>
      <PopoverPanel anchor={{ to: 'bottom end', gap: 6 }} className="z-[80] flex max-h-[min(32rem,70vh)] w-[min(26rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-white/10 bg-zinc-950 text-white shadow-xl focus:outline-none">
        <div className="space-y-2 border-b border-white/10 p-3">
          <SearchBar label="Search object classes" placeholder="Search objects…" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">{value.length} selected</span>
            <span className="flex gap-3">
              <button type="button" className="text-emerald-300 hover:text-emerald-200 disabled:text-slate-600" disabled={value.length === DETECTION_CLASSES.length}
                onClick={() => onChange([...DETECTION_CLASSES])}>Select all {DETECTION_CLASSES.length}</button>
              <button type="button" className="text-slate-300 hover:text-white disabled:text-slate-600" disabled={!value.length}
                onClick={() => onChange([])}>Clear</button>
            </span>
          </div>
        </div>
        <div className="min-h-0 overflow-y-auto p-2">
          {!groups.length && <p className="px-2 py-4 text-center text-xs text-slate-400">No matching objects.</p>}
          {groups.map((group) => <section key={group.label} className="mb-2 last:mb-0">
            <h3 className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{group.label}</h3>
            <div className="grid grid-cols-2 gap-1">
              {group.classes.map((item) => <button key={item} type="button" aria-pressed={selected.has(item)}
                onClick={() => onChange(selected.has(item) ? value.filter((current) => current !== item) : [...value, item])}
                className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${selected.has(item) ? 'bg-emerald-400/10 text-emerald-100' : 'text-slate-300 hover:bg-white/10'}`}>
                <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${selected.has(item) ? 'border-emerald-400/50 text-emerald-300' : 'border-white/20'}`}>
                  {selected.has(item) && <HiCheck aria-hidden="true" className="h-3 w-3" />}
                </span>
                <span className="truncate">{item}</span>
              </button>)}
            </div>
          </section>)}
        </div>
      </PopoverPanel>
    </Popover>
  </div>;
}
