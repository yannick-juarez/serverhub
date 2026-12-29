import type { ReactNode } from "react";
import { FaFolder } from "react-icons/fa";
import { FaMagnifyingGlass } from "react-icons/fa6";
import { LuLayers, LuOrbit, LuNavigation, LuRoute, LuX } from "react-icons/lu";
import { Link } from "react-router-dom";
import type { GraphLocationSource } from "../../../api/graphs";
import CollapsibleSection from "../../../ui/CollapsibleSection";
import PanelWindow from "../../../ui/PanelWindow";
import ScrollArea from "../../../ui/ScrollArea";
import { SourceWarnings } from "./SourceWarnings";

export type SourceKind = "locations" | "tracks" | "orbits" | "trajectories" | "layers";
/** One output of a graph that Globe can show. `key`: graphId:nodeId. */
export type SourceEntry = { kind: SourceKind; key: string; source: GraphLocationSource };

const KINDS: Record<SourceKind, { label: string; icon: ReactNode }> = {
  locations: { label: "Locations", icon: <FaFolder className="h-3 w-3 text-blue-400" /> },
  tracks: { label: "Moving objects", icon: <LuNavigation className="h-3.5 w-3.5 text-teal-300" /> },
  orbits: { label: "Objects in orbit", icon: <LuOrbit className="h-3.5 w-3.5 text-violet-300" /> },
  trajectories: { label: "Trajectories", icon: <LuRoute className="h-3.5 w-3.5 text-orange-400" /> },
  layers: { label: "Layer", icon: <LuLayers className="h-3.5 w-3.5 text-sky-300" /> },
};

function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  return <button type="button" aria-label={`Remove ${name} from the map`} title="Remove from the map (pick it again in the file picker)"
    onClick={(event) => { event.stopPropagation(); onClick(); }} className="shrink-0 rounded p-1 text-gray-400 hover:bg-white/10 hover:text-white">
    <LuX className="h-3.5 w-3.5" />
  </button>;
}

function SearchField({ value, onChange, label, placeholder, title }: { value: string; onChange: (value: string) => void; label: string; placeholder: string; title: string }) {
  return <div className="flex items-center gap-2 rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 focus-within:ring-1 focus-within:ring-blue-400/40">
    <FaMagnifyingGlass className="shrink-0 text-xs text-gray-500" />
    <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={label} title={title}
      className="w-full min-w-0 bg-transparent text-xs text-gray-100 outline-none placeholder:text-gray-500" />
  </div>;
}

const Count = ({ value }: { value: number | undefined }) => value === undefined ? null
  : <span className="shrink-0 text-[11px] font-normal tabular-nums text-gray-400">{value.toLocaleString("en")}</span>;

/** The sources picked in the file picker, in one window: a section per graph, whatever it outputs. */
export default function SourcesPanel({ entries, available, onRemove, expanded, onExpand, search, onSearch, graphSearches, onGraphSearch, countOf, messageOf, warningsOf, renderList, loading, error, notices, onClose }: {
  /** The outputs on the map. */
  entries: SourceEntry[];
  /** Whether the file picker has any source to offer. */
  available: boolean;
  onRemove: (entries: SourceEntry[]) => void;
  /** Sections opened or closed by hand, by graph; the others are open. */
  expanded: Record<string, boolean>;
  onExpand: (graphId: string, open: boolean) => void;
  search: string;
  onSearch: (search: string) => void;
  /** The own search of a graph, which replaces the one above for it. */
  graphSearches: Record<string, string>;
  onGraphSearch: (graphId: string, search: string) => void;
  /** Objects of an output passing the search; undefined: not known. */
  countOf: (entry: SourceEntry) => number | undefined;
  messageOf: (entry: SourceEntry) => string | undefined;
  warningsOf: (entry: SourceEntry) => string[] | undefined;
  renderList: (entry: SourceEntry) => ReactNode;
  loading: boolean;
  error: string;
  notices?: ReactNode;
  onClose: () => void;
}) {
  const byGraph = new Map<string, SourceEntry[]>();
  for (const entry of entries) byGraph.set(entry.source.graphId, [...(byGraph.get(entry.source.graphId) ?? []), entry]);
  const graphs = [...byGraph.entries()].sort(([, a], [, b]) => a[0].source.name.localeCompare(b[0].source.name));
  const wanted = search.trim().toLocaleLowerCase();
  const matches = (graph: SourceEntry[]) => !wanted || !!graphSearches[graph[0].source.graphId]?.trim() || graph[0].source.name.toLocaleLowerCase().includes(wanted)
    || graph.some((entry) => entry.kind === "locations" ? countOf(entry) !== 0 : !!countOf(entry));
  const anyMatch = graphs.some(([, graph]) => matches(graph));

  return <PanelWindow title="Sources" onClose={onClose}
    className="pointer-events-auto absolute left-[calc(var(--globe-left,0px)+0.5rem)] top-[calc(var(--globe-top,2.75rem)+0.5rem)] z-50 flex w-[22rem] max-w-[calc(100%-1rem-var(--globe-left,0px))] max-sm:right-2 max-sm:w-auto max-h-[calc(100%-var(--globe-top,2.75rem)-1rem-var(--globe-bottom,0px))] flex-col overflow-hidden rounded-lg border border-white/10 bg-black/75 backdrop-blur-md"
    headerClassName="px-2 pt-2 pb-1" titleClassName="uppercase tracking-wide" bodyClassName="flex min-h-0 flex-1 flex-col">
    <div className="shrink-0 space-y-2 border-b border-white/10 p-2 empty:hidden">
      {(graphs.length > 1 || search) && <SearchField value={search} onChange={onSearch} label="Search in all sources" placeholder="Search in all sources…"
        title="Name, NORAD, reference…: the map shows only what matches" />}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {notices}
    </div>
    <ScrollArea label="Sources" className="min-h-0 flex-1" contentClassName="space-y-1.5 p-2">
      {loading && !available && <p role="status" className="text-xs text-gray-300">Loading sources…</p>}
      {available && !entries.length && <p className="text-xs text-gray-400">Nothing on the map. Pick sources in the file picker at the top (Ctrl+O).</p>}
      {!loading && !error && !available && <p className="text-xs text-gray-400">No source yet. <Link className="text-white underline" to="/graph?template=aircraft">Create the Aircraft (ADS-B) graph</Link> or <Link className="text-white underline" to="/graph?template=ships">the Ships (AIS) graph</Link>, or save a graph with a Locations, Moving objects, Orbits, Trajectories or Globe layer output.</p>}
      {graphs.length > 0 && !anyMatch && <p className="text-xs text-gray-400">Nothing matches this search.</p>}
      {graphs.map(([graphId, graph]) => {
        const { name } = graph[0].source;
        const open = expanded[graphId] ?? true;
        const only = graph.length === 1 ? graph[0] : undefined;
        // Hidden, not removed: a list of locations is what knows whether it matches.
        return <CollapsibleSection key={graphId} isOpen={open} onToggle={(next) => onExpand(graphId, next)} className={matches(graph) ? "" : "hidden"}
          headerClassName="!p-1.5 !text-xs normal-case min-w-0" bodyClassName="space-y-2 px-2 pb-2"
          title={<span className="flex min-w-0 items-center gap-1.5">
            <span className="w-0 min-w-0 flex-1 truncate" title={name}>{name}</span>
            {[...new Set(graph.map((entry) => entry.kind))].map((kind) => <span key={kind} title={KINDS[kind].label}>{KINDS[kind].icon}</span>)}
            {only && <Count value={countOf(only)} />}
          </span>}
          headerRight={<RemoveButton name={name} onClick={() => onRemove(graph)} />}>
          {graph.some((entry) => entry.kind !== "layers") && <SearchField value={graphSearches[graphId] ?? ""} onChange={(value) => onGraphSearch(graphId, value)}
            label={`Search in ${name}`} placeholder={`Search in ${name}…`} title="Only in this source: replaces the search in all sources here" />}
          {graph.map((entry) => {
            const { label, icon } = KINDS[entry.kind];
            const alike = graph.filter((other) => other.kind === entry.kind);
            const title = alike.length > 1 ? `${label} ${alike.indexOf(entry) + 1}` : label;
            const message = messageOf(entry);
            return <div key={entry.key} role="group" aria-label={`${name}: ${title}`} className="space-y-1">
              {!only && <div className="flex items-center gap-1.5 border-t border-white/10 pt-1 text-[11px] text-gray-300">
                {icon}<span className="mr-auto">{title}</span><Count value={countOf(entry)} />
                <RemoveButton name={`${name}, ${title}`} onClick={() => onRemove([entry])} />
              </div>}
              {message && <p role="alert" className="text-[11px] text-amber-300">{message}</p>}
              <SourceWarnings source={entry.key} warnings={warningsOf(entry)} />
              {renderList(entry)}
            </div>;
          })}
        </CollapsibleSection>;
      })}
    </ScrollArea>
  </PanelWindow>;
}
