import { useEffect } from "react";
import type { EnvironmentBanner } from "../api/environments";
import { desktopApp } from "./desktopApp";

/** In the desktop app the environment's banner is in the title bar of the window: the page does not draw it. */
export const bannerInTitleBar = Boolean(desktopApp?.setBanner);

/** The color a Tailwind class gives, as #rrggbb: the title bar does not have these classes. */
function colorOf(className: string, property: "backgroundColor" | "color"): string {
  const probe = document.createElement("span");
  probe.className = `hidden ${className}`;
  document.body.append(probe);
  const color = getComputedStyle(probe)[property];
  probe.remove();
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return property === "color" ? "#ffffff" : "#000000";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return `#${[...context.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Removed a moment later: going from one app to another takes the banner away and puts it back. */
const REMOVE_AFTER_MS = 200;
let removal: number | undefined;

export function useTitleBarBanner(banner: EnvironmentBanner | null): void {
  const { label, background, foreground } = banner ?? {};
  useEffect(() => {
    if (!desktopApp?.setBanner || !label || !background || !foreground) return;
    window.clearTimeout(removal);
    desktopApp.setBanner({ label, background: colorOf(background, "backgroundColor"), foreground: colorOf(foreground, "color") });
    return () => {
      window.clearTimeout(removal);
      removal = window.setTimeout(() => desktopApp?.setBanner?.(null), REMOVE_AFTER_MS);
    };
  }, [label, background, foreground]);
}
