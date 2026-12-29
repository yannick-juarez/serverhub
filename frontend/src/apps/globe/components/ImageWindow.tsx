import { useEffect, useState } from "react";
import { LuChevronLeft, LuChevronRight, LuExternalLink, LuImageOff, LuX } from "react-icons/lu";
import type { ObjectDetail } from "../../../api/graphs";
import Modal from "../../../ui/Modal";
import { webLink } from "../location-images";

function LargePicture({ src, alt }: { src: string; alt: string }) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  if (state === "failed") return <p className="flex h-full items-center justify-center gap-2 text-sm text-gray-400"><LuImageOff />This image could not be loaded.</p>;
  return <img src={src} alt={alt} referrerPolicy="no-referrer" onLoad={() => setState("shown")} onError={() => setState("failed")}
    className={`h-full w-full object-contain ${state === "loading" ? "animate-pulse bg-white/5" : ""}`} />;
}

/** An image of the details, enlarged over the page. `onStep`: only when there are others to browse. */
export default function ImageWindow({ item, name, position, onStep, onClose }: {
  item: ObjectDetail; name: string; position?: string; onStep?: (by: number) => void; onClose: () => void;
}) {
  const link = webLink(item.url);
  useEffect(() => {
    if (!onStep) return;
    const browse = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      onStep(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", browse);
    return () => window.removeEventListener("keydown", browse);
  }, [onStep]);
  const arrow = "absolute top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80";
  return <Modal open compact title={name} onClose={onClose}
    headerContent={<button type="button" aria-label="Close" onClick={onClose} className="rounded p-1.5 text-gray-300 hover:bg-white/10 hover:text-white"><LuX /></button>}>
    <div className="relative h-[70vh] overflow-hidden rounded-md bg-black">
      <LargePicture key={item.image} src={item.image} alt={item.title || name} />
      {onStep && <>
        <button type="button" aria-label="Previous image" onClick={() => onStep(-1)} className={`${arrow} left-2`}><LuChevronLeft /></button>
        <button type="button" aria-label="Next image" onClick={() => onStep(1)} className={`${arrow} right-2`}><LuChevronRight /></button>
        <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 text-xs tabular-nums text-white">{position}</span>
      </>}
    </div>
    {(item.title || item.credit || link) && <div className="flex items-center gap-3 text-xs text-gray-400">
      {item.title && <span className="min-w-0 truncate text-gray-100">{item.title}</span>}
      {item.credit && <span className="min-w-0 truncate">© {item.credit.replace(/^©\s*/, "")}</span>}
      {link && <a href={link} target="_blank" rel="noopener noreferrer" className="ml-auto flex shrink-0 items-center gap-1 text-gray-300 hover:text-white hover:underline">Source<LuExternalLink /></a>}
    </div>}
  </Modal>;
}
