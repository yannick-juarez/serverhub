import { useId, useRef, useState } from "react";
import { HiOutlineArrowUpTray, HiOutlineGlobeAlt, HiOutlineLockClosed, HiOutlineTrash } from "react-icons/hi2";
import type { EnvironmentVisibility } from "../../api/environments";
import Button from "../../ui/Button";
import { iconFromFile } from "../account/avatarImage";
import { EnvironmentTile } from "./EnvironmentMark";
import { ENVIRONMENT_COLORS } from "./presets";

export const fieldClass = "w-full rounded-md border border-gray-500/10 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-white/60 transition focus:outline-none focus:ring-2 focus:ring-white/30 disabled:opacity-50";
export const labelClass = "mb-2 block text-xs font-medium text-gray-200";

type FieldProps<T> = { value: T; onChange: (value: T) => void; disabled?: boolean };

const COLOR_NAMES: Record<string, string> = {
  "#3b82f6": "Blue", "#22c55e": "Green", "#f59e0b": "Amber", "#ef4444": "Red", "#a855f7": "Purple", "#ec4899": "Pink", "#14b8a6": "Teal", "#6b7280": "Gray",
};

export function ColorField({ value, onChange, disabled }: FieldProps<string>) {
  const name = useId();
  const isCustom = !ENVIRONMENT_COLORS.some((color) => color === value);
  return (
    <fieldset disabled={disabled} className="min-w-0 disabled:opacity-50">
      <legend className={labelClass}>Color</legend>
      <div className="flex flex-wrap items-center gap-2.5">
        {ENVIRONMENT_COLORS.map((color) => (
          <label key={color} title={COLOR_NAMES[color]} className="cursor-pointer">
            <input type="radio" name={name} className="peer sr-only" aria-label={COLOR_NAMES[color] ?? color} checked={value === color} onChange={() => onChange(color)} />
            <span className="block h-6 w-6 rounded-full ring-offset-2 ring-offset-black transition peer-checked:ring-2 peer-checked:ring-white peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-300"
              style={{ backgroundColor: color }} />
          </label>
        ))}
        <label title="Custom color" className={`relative h-6 w-6 cursor-pointer rounded-full ring-offset-2 ring-offset-black focus-within:ring-2 focus-within:ring-emerald-300 ${isCustom ? "ring-2 ring-white" : ""}`}
          style={{ background: isCustom ? value : "conic-gradient(#ef4444, #f59e0b, #22c55e, #14b8a6, #3b82f6, #a855f7, #ec4899, #ef4444)" }}>
          <input type="color" aria-label="Custom color" value={value} onChange={(event) => onChange(event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        </label>
      </div>
    </fieldset>
  );
}

/** An image of one's own, optional. `name` and `color`: what the tile shows without one. */
export function IconField({ value, onChange, disabled, name, color }: FieldProps<string | null> & { name: string; color: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const read = async (file: File | undefined) => {
    if (!file || disabled) return;
    setError("");
    try { onChange(await iconFromFile(file)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "This image could not be read."); }
  };
  return (
    <fieldset disabled={disabled} className="min-w-0 disabled:opacity-50">
      <legend className={labelClass}>Icon <span className="font-normal text-gray-500">(optional)</span></legend>
      <div className={`flex items-center gap-4 rounded-lg border border-dashed p-3 transition ${over ? "border-white/60 bg-white/10" : "border-white/15"}`}
        onDragOver={(event) => { event.preventDefault(); if (!disabled) setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void read(event.dataTransfer.files[0]); }}>
        <EnvironmentTile environment={{ name, color, icon: value }} className="h-14 w-14" />
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={disabled} onClick={() => inputRef.current?.click()}><HiOutlineArrowUpTray className="h-3.5 w-3.5" />{value ? "Change image" : "Upload an image"}</Button>
            {value ? <Button size="sm" variant="secondary" disabled={disabled} onClick={() => { setError(""); onChange(null); }}><HiOutlineTrash className="h-3.5 w-3.5" />Remove</Button> : null}
          </div>
          <p className="text-xs leading-relaxed text-gray-400">Or drop it here. PNG, JPEG, WebP or SVG, ideally square.</p>
        </div>
        <input ref={inputRef} type="file" accept="image/*" hidden aria-label="Icon" onChange={(event) => { void read(event.target.files?.[0]); event.target.value = ""; }} />
      </div>
      {error ? <p role="alert" className="mt-2 text-xs text-red-300">{error}</p> : null}
    </fieldset>
  );
}

const VISIBILITIES = [
  { value: "private", label: "Private", Icon: HiOutlineLockClosed, description: "Only the people you add or invite can see it." },
  { value: "public", label: "Public", Icon: HiOutlineGlobeAlt, description: "Anyone with an account on this platform can find it and join as a member." },
] as const;

export function VisibilityField({ value, onChange, disabled }: FieldProps<EnvironmentVisibility>) {
  const name = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0 disabled:opacity-50">
      <legend className={labelClass}>Visibility</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {VISIBILITIES.map(({ value: option, label, Icon, description }) => (
          <label key={option} className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition focus-within:ring-2 focus-within:ring-emerald-300 ${
            value === option ? "border-white/50 bg-white/10" : "border-white/10 bg-white/[0.03] hover:border-white/25"}`}>
            <input type="radio" name={name} className="sr-only" checked={value === option} onChange={() => onChange(option)} />
            <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${value === option ? "text-white" : "text-gray-400"}`} />
            <span>
              <span className="block text-xs font-semibold text-white">{label}</span>
              <span className="mt-1 block text-xs leading-relaxed text-gray-400">{description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
