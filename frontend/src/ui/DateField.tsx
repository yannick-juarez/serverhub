import { useId, useRef, useState, type KeyboardEvent } from 'react';
import Input from '../components/Input';
import Button from './Button';

const isoDate = (date: Date): string => `${date.getFullYear().toString().padStart(4, '0')}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;
const months = Array.from({ length: 12 }, (_, month) => new Date(2000, month, 1).toLocaleDateString('en-GB', { month: 'long' }));

export default function DateField({ value, onChange, label = 'Date of birth', min = '1800-01-01', max = isoDate(new Date()) }: {
  value: string; onChange: (value: string) => void; label?: string; min?: string; max?: string;
}) {
  const id = useId();
  const calendarRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date(`${value || max}T12:00:00`).getMonth());
  const [year, setYear] = useState(() => new Date(`${value || max}T12:00:00`).getFullYear());
  const firstYear = Number(min.slice(0, 4));
  const lastYear = Number(max.slice(0, 4));
  const days = new Date(year, month + 1, 0).getDate();
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const moveMonth = (delta: number) => {
    const date = new Date(year, month + delta, 1);
    if (date.getFullYear() < firstYear || date.getFullYear() > lastYear) return;
    setYear(date.getFullYear()); setMonth(date.getMonth());
  };
  const close = () => { setOpen(false); toggleRef.current?.focus(); };
  const selectDate = (date: string) => { onChange(date); close(); };
  const navigateDay = (event: KeyboardEvent<HTMLButtonElement>, day: number) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const date = new Date(year, month, day + delta);
    const next = isoDate(date);
    if (next < min || next > max) return;
    setMonth(date.getMonth()); setYear(date.getFullYear());
    window.requestAnimationFrame(() => calendarRef.current?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus());
  };
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-xs text-gray-300">{label}</label>
      <div className="flex gap-2">
        <Input id={id} type="date" min={min} max={max} value={value} onChange={(event) => onChange(event.target.value)} aria-describedby={`${id}-help`} />
        <Button ref={toggleRef} variant="secondary" aria-expanded={open} aria-controls={`${id}-calendar`} onClick={() => {
          if (!open) {
            const date = new Date(`${value || max}T12:00:00`);
            setMonth(date.getMonth()); setYear(date.getFullYear());
          }
          setOpen(!open);
        }}>Calendar</Button>
      </div>
      <p id={`${id}-help`} className="text-xs text-gray-500">Enter a date or choose a month and year. Use the arrow keys to navigate days.</p>
      {open && <div ref={calendarRef} id={`${id}-calendar`} className="max-w-sm space-y-3 rounded-lg border border-white/15 bg-zinc-950 p-3"
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" aria-label="Previous month" onClick={() => moveMonth(-1)} disabled={year === firstYear && month === 0}>‹</Button>
          <select aria-label="Month" value={month} onChange={(event) => setMonth(Number(event.target.value))} className="min-w-0 flex-1 rounded bg-zinc-900 p-2 text-xs">
            {months.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
          <select aria-label="Year" value={year} onChange={(event) => setYear(Number(event.target.value))} className="rounded bg-zinc-900 p-2 text-xs">
            {Array.from({ length: lastYear - firstYear + 1 }, (_, index) => lastYear - index).map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <Button size="sm" variant="secondary" aria-label="Next month" onClick={() => moveMonth(1)} disabled={year === lastYear && month === 11}>›</Button>
        </div>
        <div className="grid grid-cols-7 gap-1" aria-label={`${months[month]} ${year}`}>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <span key={day} className="py-1 text-center text-xs text-gray-500">{day}</span>)}
          {Array.from({ length: offset }, (_, index) => <span key={`empty-${index}`} />)}
          {Array.from({ length: days }, (_, index) => {
            const day = index + 1;
            const date = isoDate(new Date(year, month, day));
            return <button key={day} type="button" data-date={date} aria-pressed={date === value}
              aria-label={new Date(year, month, day).toLocaleDateString('en-GB', { dateStyle: 'full' })}
              disabled={date < min || date > max} onClick={() => selectDate(date)} onKeyDown={(event) => navigateDay(event, day)}
              className={`rounded p-2 text-xs hover:bg-white/15 focus-visible:outline focus-visible:outline-emerald-300 disabled:opacity-25 ${date === value ? 'bg-white text-black' : ''}`}>{day}</button>;
          })}
        </div>
        <Button size="sm" variant="secondary" onClick={() => selectDate('')}>Clear date</Button>
      </div>}
    </div>
  );
}
