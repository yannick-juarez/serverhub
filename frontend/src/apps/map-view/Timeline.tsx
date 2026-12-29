import { useState } from 'react';

const pad = (value: number) => String(value).padStart(2, '0');
const range = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, index) => pad(start + index));

export default function Timeline() {
  const [now] = useState(() => new Date());
  const [year, setYear] = useState(String(now.getFullYear()));
  const [month, setMonth] = useState(pad(now.getMonth() + 1));
  const [day, setDay] = useState(pad(now.getDate()));
  const [hour, setHour] = useState(pad(now.getHours()));
  const [minute, setMinute] = useState(pad(now.getMinutes()));
  const [mode, setMode] = useState('Auto');
  const days = new Date(Number(year), Number(month), 0).getDate();
  const selectedDay = pad(Math.min(Number(day), days));

  const select = (label: string, value: string, options: string[], onChange: (value: string) => void) => (
    <label className="flex items-center gap-1 whitespace-nowrap rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs">
      <span className="text-white/70">{label}</span>
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className="bg-black text-white">
        {!options.includes(value) && <option value={value}>{value}</option>}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );

  return (
    <div className="absolute bottom-6 left-1/2 z-[500] flex max-w-full -translate-x-1/2 flex-wrap justify-center gap-2 border border-white/10 bg-black/60 p-2 text-white backdrop-blur-md" title="Date controls are not connected to historical imagery">
      {select('Year', year, range(now.getFullYear() - 10, now.getFullYear() + 1), setYear)}
      {select('Month', month, range(1, 12), (value) => { setMonth(value); setDay(selectedDay); })}
      {select('Day', selectedDay, range(1, days), setDay)}
      {select('Hour', hour, range(0, 23), setHour)}
      {select('Min', minute, range(0, 59).filter((_, index) => index % 5 === 0), setMinute)}
      {select('Mode', mode, ['Auto', 'Day', 'Night'], setMode)}
      <span className="self-center text-xs text-white/60">Preview only</span>
    </div>
  );
}
