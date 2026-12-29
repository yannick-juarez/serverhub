import type { ReactNode } from "react";
import { LuSquareDashed, LuMousePointer2, LuSlash, LuStickyNote, LuType, LuWandSparkles, LuWorkflow } from "react-icons/lu";
import type { AnnotationTool } from "./annotations";

/** Floats over the canvas: what to draw on it, and how the graph is arranged. */
export default function LayoutToolbar({ tool, autoLayout, canTidy, tidyLabel, onTool, onTidy, onAutoLayout }: {
  tool: AnnotationTool | null; autoLayout: boolean; canTidy: boolean; tidyLabel: string;
  onTool: (tool: AnnotationTool | null) => void; onTidy: () => void; onAutoLayout: (on: boolean) => void;
}) {
  const button = (label: string, hint: string, icon: ReactNode, pressed: boolean | undefined, onClick: () => void, disabled = false) =>
    <button type="button" aria-label={label} title={hint} aria-pressed={pressed} disabled={disabled} onClick={onClick}
      className={`rounded p-1.5 transition disabled:opacity-30 [&>svg]:h-4 [&>svg]:w-4 ${pressed ? "bg-white text-black" : "text-gray-300 enabled:hover:bg-white/10"}`}>{icon}</button>;
  const separator = <span className="mx-1 h-5 w-px bg-white/10" />;
  return <div role="toolbar" aria-label="Layout and annotations"
    className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-white/10 bg-black/70 p-1 backdrop-blur">
    {button("Select", "Select and move (Esc)", <LuMousePointer2 />, tool === null, () => onTool(null))}
    {button("Zone", "Zone: draw a frame to group nodes (Z)", <LuSquareDashed />, tool === "zone", () => onTool(tool === "zone" ? null : "zone"))}
    {button("Text", "Text: a title or a description (T)", <LuType />, tool === "text", () => onTool(tool === "text" ? null : "text"))}
    {button("Note", "Note: a coloured card (N)", <LuStickyNote />, tool === "note", () => onTool(tool === "note" ? null : "note"))}
    {button("Line", "Line: drag from one end to the other, Shift keeps it straight (I)", <LuSlash />, tool === "line", () => onTool(tool === "line" ? null : "line"))}
    {separator}
    {button(tidyLabel, `${tidyLabel} (L)`, <LuWandSparkles />, undefined, onTidy, !canTidy)}
    <button type="button" aria-pressed={autoLayout} onClick={() => onAutoLayout(!autoLayout)}
      title={autoLayout ? "Auto layout is on: the graph is arranged again after each change (Shift+L)" : "Auto layout: keep the graph arranged after each change (Shift+L)"}
      className={`flex items-center gap-1.5 whitespace-nowrap rounded px-2 py-1.5 text-xs transition ${autoLayout ? "bg-white font-semibold text-black" : "text-gray-300 hover:bg-white/10"}`}>
      <LuWorkflow className="h-4 w-4" />Auto layout
    </button>
  </div>;
}
