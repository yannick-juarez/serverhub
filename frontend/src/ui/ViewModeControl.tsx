import { HiOutlineBars3, HiOutlineSquares2X2 } from "react-icons/hi2";

export type ViewMode = "list" | "grid";

export default function ViewModeControl({ value, onChange, disabled = false }: { value: ViewMode; onChange: (value: ViewMode) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="View mode" className="flex gap-1 rounded-lg border border-white/15 p-0.5">
      {([
        { value: "list", label: "List view", icon: HiOutlineBars3 },
        { value: "grid", label: "Grid view", icon: HiOutlineSquares2X2 },
      ] as const).map(({ value: mode, label, icon: Icon }) => (
        <button key={mode} type="button" title={label} aria-label={label} aria-pressed={value === mode}
          disabled={disabled} onClick={() => onChange(mode)}
          className={`rounded-md px-2 py-1 transition-colors focus-visible:outline focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:opacity-50 ${
            value === mode ? "bg-white text-black" : "text-neutral-400 hover:bg-white/5 hover:text-neutral-300"
          }`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
