import type { CategoryColor } from "../../api/situations";
import type { ColorOption } from "../../ui/ColorPicker";

export const categoryColors: ColorOption<CategoryColor>[] = [
  { value: "neutral", label: "Neutral", swatch: "bg-slate-400" },
  { value: "rose", label: "Rose", swatch: "bg-rose-500" },
  { value: "orange", label: "Orange", swatch: "bg-orange-400" },
  { value: "amber", label: "Amber", swatch: "bg-amber-400" },
  { value: "blue", label: "Blue", swatch: "bg-blue-400" },
  { value: "violet", label: "Violet", swatch: "bg-violet-400" },
  { value: "emerald", label: "Emerald", swatch: "bg-emerald-400" },
];

export const categoryBadgeColors: Record<CategoryColor, string> = {
  neutral: "border-white/10 bg-white/5 text-slate-300",
  rose: "border-rose-500/30 bg-rose-500/15 text-rose-300",
  orange: "border-orange-400/30 bg-orange-400/15 text-orange-300",
  amber: "border-amber-400/30 bg-amber-400/15 text-amber-300",
  blue: "border-blue-400/30 bg-blue-400/15 text-blue-300",
  violet: "border-violet-500/30 bg-violet-500/15 text-violet-300",
  emerald: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
};
