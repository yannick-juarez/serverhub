import { useId } from "react";

export type ColorOption<T extends string> = { value: T; label: string; swatch: string };

export default function ColorPicker<T extends string>({ label = "Color", value, options, onChange, disabled = false }: {
  label?: string;
  value: T;
  options: readonly ColorOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-xs font-medium text-gray-200">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={option.value} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition focus-within:ring-2 focus-within:ring-emerald-300 ${value === option.value ? "border-white/40 bg-white/10 text-white" : "border-white/10 bg-white/[0.03] text-gray-400 hover:border-white/25 hover:text-white"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
            <input className="sr-only" type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            <span aria-hidden="true" className={`h-3 w-3 rounded-full ${option.swatch}`} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
