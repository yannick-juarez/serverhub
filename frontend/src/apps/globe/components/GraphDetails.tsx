import { useCallback, useEffect, useState } from "react";
import { LuChevronLeft, LuChevronRight, LuExternalLink, LuImageOff } from "react-icons/lu";
import { fetchObjectDetails, type ObjectDetail, type ObjectDetailSection } from "../../../api/graphs";
import ScrollArea from "../../../ui/ScrollArea";
import { webLink } from "../location-images";
import ImageWindow from "./ImageWindow";

function Picture({ item, name, onOpen }: { item: ObjectDetail; name: string; onOpen: () => void }) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  if (state === "failed") return <p className="flex h-20 items-center justify-center gap-2 text-xs text-gray-400"><LuImageOff />This image could not be loaded.</p>;
  return <button type="button" onClick={onOpen} title="Enlarge the image" aria-label="Enlarge the image" className="block w-full cursor-zoom-in"><img src={item.image} alt={item.title || name} referrerPolicy="no-referrer" onLoad={() => setState("shown")} onError={() => setState("failed")}
    className={`h-40 w-full object-cover ${state === "loading" ? "animate-pulse bg-white/5" : ""}`} /></button>;
}

function Section({ section, name }: { section: ObjectDetailSection; name: string }) {
  const [index, setIndex] = useState(0);
  const [enlarged, setEnlarged] = useState(false);
  const { items } = section;
  const item = items[Math.min(index, items.length - 1)];
  const pictured = items.filter((entry) => entry.image);
  // The window only goes through the items that have an image.
  const stepImage = useCallback((by: number) => setIndex((current) => {
    let next = current;
    do next = (next + by + items.length) % items.length; while (!items[next].image && next !== current);
    return next;
  }), [items]);
  if (!item && !section.error && !section.empty) return null;
  const link = item && webLink(item.url);
  const step = (by: number) => setIndex((current) => (current + by + items.length) % items.length);
  const arrow = "absolute top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-1 text-white hover:bg-black/80";
  return <section aria-label={section.name || "Details"} className="overflow-hidden rounded-md border border-white/10 bg-black/50 text-[11px]">
    {section.name && <h4 className="px-2 py-1 text-[10px] uppercase tracking-wide text-gray-400">{section.name}</h4>}
    {!item && (section.error ? <p role="alert" className="px-2 py-1.5 text-amber-300">{section.error}</p> : <p className="px-2 py-1.5 text-gray-400">{section.empty}</p>)}
    {item && <>
      {(item.image || items.length > 1) && <div className="relative">
        {item.image ? <Picture key={item.image} item={item} name={name} onOpen={() => setEnlarged(true)} /> : <div className="h-8" />}
        {items.length > 1 && <>
          <button type="button" aria-label="Previous" onClick={() => step(-1)} className={`${arrow} left-1`}><LuChevronLeft /></button>
          <button type="button" aria-label="Next" onClick={() => step(1)} className={`${arrow} right-1`}><LuChevronRight /></button>
          <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] tabular-nums text-white">{Math.min(index, items.length - 1) + 1} / {items.length}</span>
        </>}
      </div>}
      <div className="space-y-1.5 px-2 py-1.5 empty:hidden">
        {(item.credit || link) && <p className="flex items-center gap-2 text-[10px] text-gray-400">
          {item.credit && <span className="min-w-0 truncate">© {item.credit.replace(/^©\s*/, "")}</span>}
          {link && <a href={link} target="_blank" rel="noopener noreferrer" className="ml-auto flex shrink-0 items-center gap-1 text-gray-300 hover:text-white hover:underline">Source<LuExternalLink /></a>}
        </p>}
        {item.title && <p className="font-semibold text-gray-100">{item.title}</p>}
        {item.description && <ScrollArea key={index} label="Description" className="max-h-32" contentClassName="whitespace-pre-line break-words pr-2 text-gray-300">{item.description}</ScrollArea>}
        {item.facts.length > 0 && <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          {item.facts.map((fact) => <div key={fact.label} className="min-w-0">
            <dt className="text-[10px] uppercase tracking-wide text-gray-500">{fact.label}</dt><dd title={fact.value} className="truncate text-gray-200">{fact.value}</dd>
          </div>)}
        </dl>}
      </div>
      {enlarged && item.image && <ImageWindow item={item} name={name} position={`${pictured.indexOf(item) + 1} / ${pictured.length}`}
        onStep={pictured.length > 1 ? stepImage : undefined} onClose={() => setEnlarged(false)} />}
    </>}
  </section>;
}

/** What a section says of the object's way: where it went, where it is going. */
export type FoundWay = Pick<ObjectDetail, "path" | "to">;
type SectionProps = { graphId: string; nodeId: string; objectKey: string; section: string; name: string; query: string; onFound?: (section: string, found: FoundWay | null) => void };
function LoadedSection({ graphId, nodeId, objectKey, section, name, query, onFound }: SectionProps) {
  const [answer, setAnswer] = useState<ObjectDetailSection | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    setAnswer(undefined);
    fetchObjectDetails(graphId, nodeId, objectKey, section, query, controller.signal).then(({ sections }) => {
      if (controller.signal.aborted) return;
      setAnswer(sections[0] ?? null);
      const item = sections[0]?.items[0];
      if (item?.path.length || item?.to) onFound?.(section, { path: item.path, to: item.to });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setAnswer({ id: section, name: "", items: [], empty: "", error: error instanceof Error ? error.message : "Unable to load the details." });
    });
    return () => { controller.abort(); onFound?.(section, null); };
  }, [graphId, nodeId, objectKey, section, query, onFound]);
  if (answer === undefined) return <div role="status" aria-label="Loading the details" className="h-16 animate-pulse rounded-md border border-white/10 bg-white/5" />;
  return answer && <Section section={answer} name={name} />;
}

/**
 * What the graph adds to the object just opened (On details → Details output): asked once, for this object only, each
 * section on its own. The object's own details never wait for it. `id`: graphId:nodeId|key. `onFound` (stable) gets the
 * path or destination a section found, then null when it goes away.
 */
export default function GraphDetails({ sources, id, name, query = "", onFound }: {
  sources: { graphId: string; nodeId: string; details?: string[] }[]; id: string; name: string; query?: string; onFound?: SectionProps["onFound"];
}) {
  const separator = id.indexOf("|");
  const source = sources.find((item) => `${item.graphId}:${item.nodeId}` === id.slice(0, separator));
  if (!source?.details?.length) return null;
  return <div className="space-y-2 px-2 pt-2 empty:hidden">
    {source.details.map((section) => <LoadedSection key={section} graphId={source.graphId} nodeId={source.nodeId} objectKey={id.slice(separator + 1)} section={section} name={name} query={query} onFound={onFound} />)}
  </div>;
}
