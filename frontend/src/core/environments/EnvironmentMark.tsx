import type { Environment } from "../../api/environments";
import { avatarSrc } from "../../api/account";

/** What an <img> loads: an image just chosen (data URL), or the one the server keeps. */
const iconSrc = (icon: string | null | undefined) => icon?.startsWith("data:") ? icon : avatarSrc(icon);

const sizes = {
  sm: { box: "h-4 w-4", dot: "h-2 w-2" },
  md: { box: "h-5 w-5", dot: "h-2.5 w-2.5" },
};

/** What identifies an environment in a list: its image, or a dot of its color. */
export default function EnvironmentMark({ environment, size = "sm", className = "" }: {
  environment: Pick<Environment, "color" | "icon"> | null; size?: keyof typeof sizes; className?: string;
}) {
  const { box, dot } = sizes[size];
  const color = environment?.color ?? "#ffffffcc";
  const src = iconSrc(environment?.icon);
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center ${box} ${className}`}>
      {src ? <img src={src} alt="" className="h-full w-full rounded-sm object-contain" /> : <span className={`rounded-full ${dot}`} style={{ backgroundColor: color }} />}
    </span>
  );
}

/** The larger version, for a heading. */
export function EnvironmentTile({ environment, className = "h-11 w-11" }: { environment: Pick<Environment, "color" | "icon" | "name">; className?: string }) {
  const src = iconSrc(environment.icon);
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl border text-base font-semibold text-white ${className}`}
      style={{ borderColor: `${environment.color}b3`, backgroundColor: `${environment.color}59` }}>
      {src ? <img src={src} alt="" className="h-full w-full object-contain" /> : environment.name.trim().charAt(0).toUpperCase() || null}
    </span>
  );
}
