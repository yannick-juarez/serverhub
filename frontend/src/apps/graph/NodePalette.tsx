import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LuSearch } from "react-icons/lu";
import type { NodeDefinition } from "../../api/graphs";
import type { PendingWire } from "./GraphCanvas";
import ScrollArea from "../../ui/ScrollArea";
import { NodeIcon } from "./icons";
import { categoryOrder, categoryStyles, compatiblePin, nodeTheme } from "./model";

export default function NodePalette({ definitions, position, pending, between, onPick, onClose }: {
  definitions: NodeDefinition[];
  position: { x: number; y: number };
  pending?: PendingWire;
  /** `definitions` are the nodes that fit between two pins that do not match; this names those pins. */
  between?: string;
  onPick: (definition: NodeDefinition) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) onClose(); };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [onClose]);

  const items = useMemo(() => {
    const search = query.trim().toLowerCase();
    return categoryOrder.flatMap((category) => definitions
      .filter((definition) => definition.category === category)
      .filter((definition) => !pending || compatiblePin(definition, pending))
      .filter((definition) => `${definition.label} ${definition.description} ${categoryStyles[category].label} ${nodeTheme(definition.kind).app}`.toLowerCase().includes(search)));
  }, [definitions, pending, query]);

  useEffect(() => { setActive(0); }, [query]);

  // Keep the panel inside the canvas.
  const [style, setStyle] = useState({ left: Math.max(8, position.x), top: Math.max(8, position.y) });
  useLayoutEffect(() => {
    const parent = panel.current?.offsetParent as HTMLElement | null;
    if (!parent || !panel.current) return;
    setStyle({
      left: Math.max(8, Math.min(position.x, parent.clientWidth - panel.current.offsetWidth - 8)),
      top: Math.max(8, Math.min(position.y, parent.clientHeight - panel.current.offsetHeight - 8)),
    });
  }, [position.x, position.y, items.length]);

  return <div ref={panel} role="dialog" aria-label={between ? "Insert a node between" : "Add a node"} style={style}
    className="absolute z-30 w-72 overflow-hidden rounded-xl border border-white/15 bg-zinc-950/95 shadow-2xl backdrop-blur"
    onPointerDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
    {between && <div className="border-b border-white/10 px-3 py-2">
      <p className="text-xs font-semibold text-gray-100">These pins need a node between them</p>
      <p className="mt-0.5 text-[11px] text-gray-400">{between}</p>
    </div>}
    <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
      <LuSearch className="h-4 w-4 text-gray-500" />
      <input ref={input} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={between ? "Node to insert…" : pending ? "Compatible nodes…" : "Search nodes…"}
        className="w-full bg-transparent text-sm text-gray-100 outline-none placeholder:text-gray-500"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          else if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(items.length - 1, index + 1)); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); }
          else if (event.key === "Enter" && items[active]) onPick(items[active]);
        }} />
    </div>
    <ScrollArea label="Nodes" className="max-h-80" contentClassName="py-1" inertia={false}>
      <div role="listbox">
      {items.length === 0 && <p className="px-3 py-4 text-center text-xs text-gray-500">No matching node.</p>}
      {items.map((definition, index) => {
        const first = index === 0 || items[index - 1].category !== definition.category;
        return <div key={definition.kind}>
          {first && <p className={`px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider ${categoryStyles[definition.category].accent}`}>{categoryStyles[definition.category].label}</p>}
          <button type="button" role="option" aria-selected={index === active} onMouseEnter={() => setActive(index)} onClick={() => onPick(definition)}
            className={`flex w-full items-start gap-2.5 px-3 py-1.5 text-left ${index === active ? "bg-white/10" : ""}`}>
            <NodeIcon kind={definition.kind} className={`mt-0.5 h-4 w-4 shrink-0 ${categoryStyles[definition.category].accent}`} />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-gray-100">{definition.label}</span>
              <span className="block text-[11px] leading-snug text-gray-400">{definition.description}</span>
            </span>
          </button>
        </div>;
      })}
      </div>
    </ScrollArea>
  </div>;
}
