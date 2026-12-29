import type { ComponentPropsWithoutRef, ReactElement } from "react";
import IconButton from "../../../ui/IconButton";
import ShortcutKey from "../../../ui/ShortcutKey";

type ToolbarButtonProps = ComponentPropsWithoutRef<"button"> & {
  icon: ReactElement;
  shortcut: string;
  active?: boolean;
  iconClassName?: string;
  activeClassName?: string;
  inactiveClassName?: string;
};

export default function ToolbarButton({ shortcut, className = "", ...props }: ToolbarButtonProps) {
  return (
    <span className="relative inline-flex shrink-0">
      <IconButton {...props} title={props.title ? `${props.title} (${shortcut.split(" ").join(" / ")})` : undefined}
        aria-keyshortcuts={shortcut} className={className} />
      <ShortcutKey className="pointer-events-none absolute -bottom-1 -right-1 z-10 rounded border border-white/20 bg-black px-1 !opacity-100">
        {shortcut.replace("Space", "Spc").replace("Escape", "Esc").split(" ").join(" / ")}
      </ShortcutKey>
    </span>
  );
}
