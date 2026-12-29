import { useState } from "react";
import { LuCloud, LuDatabase, LuHardDrive, LuServer } from "react-icons/lu";
import DatePicker, { DateRangePicker, DateTitlePicker } from "../../ui/DatePicker";
import MultiSelect from "../../ui/MultiSelect";
import OptionList, { type PickerOption } from "../../ui/OptionList";
import Select from "../../ui/Select";
import Sparkline from "../../ui/Sparkline";
import StatTile from "../../ui/StatTile";
import { describeDateRange, formatLocal, parseLocal, rangeToISO, type DateRange } from "../../ui/dateRange";

const environments: PickerOption<"local" | "staging" | "production" | "backup">[] = [
  { value: "local", label: "Local", description: "This machine", icon: <LuHardDrive /> },
  { value: "staging", label: "Staging", description: "staging.internal", icon: <LuServer /> },
  { value: "production", label: "Production", description: "Read-only for your role", icon: <LuCloud />, disabled: true },
  { value: "backup", label: "Backup store", description: "Nightly snapshots", icon: <LuDatabase /> },
];
const priorities: PickerOption[] = [
  { value: "low", label: "Low", color: "#6b7280" },
  { value: "normal", label: "Normal", color: "#38bdf8" },
  { value: "high", label: "High", color: "#fbbf24" },
  { value: "urgent", label: "Urgent", color: "#f87171" },
];
const countries: PickerOption[] = [
  ["fr", "France", "Europe"], ["de", "Germany", "Europe"], ["es", "Spain", "Europe"], ["it", "Italy", "Europe"], ["pt", "Portugal", "Europe"], ["be", "Belgium", "Europe"],
  ["ch", "Switzerland", "Europe"], ["nl", "Netherlands", "Europe"], ["us", "United States", "Americas"], ["ca", "Canada", "Americas"], ["mx", "Mexico", "Americas"],
  ["br", "Brazil", "Americas"], ["ar", "Argentina", "Americas"], ["jp", "Japan", "Asia"], ["kr", "South Korea", "Asia"], ["in", "India", "Asia"], ["sg", "Singapore", "Asia"],
  ["ma", "Morocco", "Africa"], ["sn", "Senegal", "Africa"], ["za", "South Africa", "Africa"],
].map(([value, label, group]) => ({ value, label, group, keywords: value }));
const statuses: PickerOption[] = [
  { value: "pending", label: "Pending", color: "#fbbf24", count: 12 },
  { value: "confirmed", label: "Confirmed", color: "#38bdf8", count: 31 },
  { value: "processing", label: "Processing", color: "#818cf8", count: 8 },
  { value: "shipped", label: "Shipped", color: "#a78bfa", count: 54 },
  { value: "delivered", label: "Delivered", color: "#34d399", count: 410 },
  { value: "cancelled", label: "Cancelled", color: "#6b7280", count: 6 },
  { value: "returned", label: "Returned", color: "#f87171", count: 3 },
];
const columns: PickerOption[] = ["id", "reference", "created_at", "updated_at", "customer_id", "customer_email", "customer_name", "status", "payment_status", "currency",
  "subtotal", "shipping_total", "tax_total", "discount_total", "total", "channel", "shipping_address", "billing_address", "notes", "external_id"]
  .map((name) => ({ value: name, label: name }));

const output = "rounded-lg border border-white/10 bg-white/5 px-3 py-2 font-mono text-[11px] text-gray-400 break-words";

/** Select, MultiSelect and the inline OptionList. All local: nothing is saved. */
export function PickerDemos() {
  const [environment, setEnvironment] = useState<"local" | "staging" | "production" | "backup">("local");
  const [priority, setPriority] = useState<string | null>("normal");
  const [country, setCountry] = useState<string | null>(null);
  const [chosenStatuses, setChosenStatuses] = useState<string[]>(["pending", "confirmed"]);
  const [tags, setTags] = useState<string[]>([]);
  const [chosenColumns, setChosenColumns] = useState<string[]>(["id", "reference", "status", "total"]);
  const [inlinePriority, setInlinePriority] = useState<string>("high");

  return <>
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="space-y-2">
        <Select label="Environment" showLabel value={environment} options={environments} onChange={setEnvironment} className="w-full" />
        <p className="text-xs text-gray-400">Icons, descriptions and a disabled row. Arrow keys open it; type to jump.</p>
      </div>
      <div className="space-y-2">
        <Select label="Priority" showLabel value={priority} options={priorities} onChange={setPriority} onClear={() => setPriority(null)} placeholder="No priority" className="w-full" />
        <p className="text-xs text-gray-400">Color dots; onClear adds a ×.</p>
      </div>
      <div className="space-y-2">
        <Select label="Country" showLabel value={country} options={countries} onChange={setCountry} onClear={() => setCountry(null)} placeholder="Choose a country" searchPlaceholder="Search countries or codes…" className="w-full" />
        <p className="text-xs text-gray-400">From 8 options a filter field appears; groups get headings; accents are ignored.</p>
      </div>
      <div className="space-y-2">
        <span className="block text-xs font-medium text-gray-200">Toolbar filters</span>
        <div className="flex flex-wrap gap-2">
          <MultiSelect label="Status" prefix="Status" placeholder="All" value={chosenStatuses} onChange={setChosenStatuses} options={statuses} />
          <MultiSelect label="Country" prefix="Country" placeholder="Any" value={tags} onChange={setTags} options={countries} searchPlaceholder="Search…" />
        </div>
        <p className="text-xs text-gray-400">Counts, All / None, <em>Only</em> on hover (Alt+Enter), Shift+click for a span.</p>
      </div>
    </div>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
      <div className="space-y-2">
        <span className="block text-xs font-medium text-gray-200">Inline, several rows: columns to keep</span>
        <OptionList multiple label="Columns" options={columns} value={chosenColumns} onChange={setChosenColumns} monospace listClassName="max-h-56"
          className="rounded-lg border border-white/10 bg-black/40" searchPlaceholder="Filter columns…" />
      </div>
      <div className="space-y-2">
        <span className="block text-xs font-medium text-gray-200">Inline, one row</span>
        <OptionList label="Priority" options={priorities} value={inlinePriority} onChange={setInlinePriority} className="rounded-lg border border-white/10 bg-black/40" />
      </div>
    </div>
    <p className={output}>environment={environment} priority={String(priority)} country={String(country)} status=[{chosenStatuses.join(", ")}] columns=[{chosenColumns.join(", ")}]</p>
  </>;
}

/** DatePicker (a day, with or without a time) and DateRangePicker (quick ranges, Last N…, two calendars). */
export function DatePickerDemos() {
  const [day, setDay] = useState("");
  const [meeting, setMeeting] = useState("2026-12-22T14:30");
  const [week, setWeek] = useState("2026-12-21");
  const [month, setMonth] = useState("2026-12-01");
  const [period, setPeriod] = useState<DateRange | null>({ type: "relative", amount: 30, unit: "day" });
  const [logWindow, setLogWindow] = useState<DateRange | null>({ type: "relative", amount: 24, unit: "hour" });

  return <>
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="space-y-2">
        <DatePicker label="Due date" showLabel value={day} onChange={setDay} className="w-full" />
        <p className="text-xs text-gray-400">Click the month or the year in the title to jump far. Arrows, PageUp/PageDown (Shift: a year), Home/End.</p>
      </div>
      <div className="space-y-2">
        <DatePicker label="Meeting" showLabel withTime value={meeting} onChange={setMeeting} className="w-full" />
        <p className="text-xs text-gray-400">withTime: the value becomes <code>YYYY-MM-DDTHH:mm</code>.</p>
      </div>
      <div className="space-y-2">
        <DateRangePicker label="Period" showLabel value={period} onChange={setPeriod} className="w-full" />
        <p className="text-xs text-gray-400">Quick ranges, any “Last N days / weeks / months”, or two clicks on the calendars. Relative ranges stay relative.</p>
      </div>
      <div className="space-y-2">
        <DateRangePicker label="Log window" showLabel withTime clearable value={logWindow} onChange={setLogWindow} className="w-full" />
        <p className="text-xs text-gray-400">withTime adds start and end times (and minutes / hours units); clearable goes back to all time.</p>
      </div>
    </div>
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <DateTitlePicker label="Choose a month" period="month" value={month} onChange={setMonth}
          title={parseLocal(month)?.toLocaleDateString("en-US", { month: "long", year: "numeric" }) ?? month} />
        <DateTitlePicker label="Choose a week" period="week" value={week} onChange={setWeek} title={`Week with ${formatLocal(week)}`} />
      </div>
      <p className="text-xs text-gray-400">DateTitlePicker: the title of a calendar view, as in Planning. period chooses a day, a week or a month.</p>
    </div>
    <p className={output}>
      due={JSON.stringify(day)} meeting={JSON.stringify(meeting)}<br />
      period={describeDateRange(period)} → {JSON.stringify(rangeToISO(period))}<br />
      window={describeDateRange(logWindow)} → {JSON.stringify(rangeToISO(logWindow))}
    </p>
  </>;
}

const trendDays = Array.from({ length: 30 }, (_, index) => new Date(2026, 10, 22 + index).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
const revenue = trendDays.map((_, index) => Math.round(800 + 400 * Math.sin(index / 3) + index * 35));
const orderCounts = trendDays.map((_, index) => Math.max(0, Math.round(12 + 6 * Math.cos(index / 2) + (index % 7 === 5 ? -8 : 0))));

/** StatTile with a Sparkline (a line, as in the KPI charts), as in Monitoring and Orders. */
export function StatTileDemos() {
  const [filtered, setFiltered] = useState(false);
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
    <StatTile label="Revenue · Last 30 days" value="€38,420.00" detail="Cancelled orders left out"
      trend={<Sparkline values={revenue} labels={trendDays} label="Revenue" format={(value) => `€${value.toLocaleString("en-US")}`} />} />
    <StatTile label="Orders" value="412" detail="Average €93.25"
      trend={<Sparkline values={orderCounts} labels={trendDays} label="Orders" format={(value) => `${value} orders`} />} />
    <StatTile label="To ship" value="17" detail="Click to filter" active={filtered} onClick={() => setFiltered(!filtered)} actionLabel="Toggle the filter" />
    <StatTile label="Uptime" value="99.98%" detail="No trend: a plain figure" />
  </div>;
}
