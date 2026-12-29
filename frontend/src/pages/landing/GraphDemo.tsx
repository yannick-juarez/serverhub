import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { DAYS, JOBS, KINDS, PEOPLE, SITES, kindOf, startDay, type Job, type Kind } from "./data";
import { isLand } from "./land";
import { useLang, type Text } from "./lang";

type NodeId = "db" | "csv" | "join" | "filter" | "place" | "event" | "globe" | "planning" | "table";
type Point = { x: number; y: number };
type State = "idle" | "running" | "done";

/** The colours in landing.css go by these names. */
const GROUPS = {
  source: "Source",
  join: { en: "Join", fr: "Jointure" },
  filter: { en: "Filter", fr: "Filtre" },
  link: { en: "Mapping", fr: "Liaison" },
  output: { en: "Output", fr: "Sortie" },
} satisfies Record<string, string | Text>;
const NODES: { id: NodeId; group: keyof typeof GROUPS; title: string | Text; w: number; h: number; wide: Point; narrow: Point }[] = [
  { id: "db", group: "source", title: "PostgreSQL", w: 190, h: 84, wide: { x: 0, y: 90 }, narrow: { x: 0, y: 0 } },
  { id: "csv", group: "source", title: "sites.csv", w: 190, h: 84, wide: { x: 0, y: 330 }, narrow: { x: 210, y: 0 } },
  { id: "join", group: "join", title: { en: "By site", fr: "Par site" }, w: 190, h: 84, wide: { x: 250, y: 210 }, narrow: { x: 105, y: 136 } },
  { id: "filter", group: "filter", title: { en: "Job type", fr: "Type d’intervention" }, w: 200, h: 176, wide: { x: 500, y: 164 }, narrow: { x: 100, y: 272 } },
  { id: "place", group: "link", title: { en: "To a place", fr: "Vers un lieu" }, w: 170, h: 84, wide: { x: 765, y: 36 }, narrow: { x: 0, y: 500 } },
  { id: "event", group: "link", title: { en: "To a date", fr: "Vers une date" }, w: 170, h: 84, wide: { x: 765, y: 166 }, narrow: { x: 230, y: 500 } },
  { id: "globe", group: "output", title: "Globe", w: 230, h: 172, wide: { x: 1000, y: 0 }, narrow: { x: 0, y: 640 } },
  { id: "planning", group: "output", title: "Planning", w: 230, h: 160, wide: { x: 1000, y: 192 }, narrow: { x: 170, y: 836 } },
  { id: "table", group: "output", title: "Table", w: 230, h: 160, wide: { x: 1000, y: 372 }, narrow: { x: 0, y: 1020 } },
];
const nodeOf = (id: NodeId) => NODES.find((node) => node.id === id)!;

const WIRES: [NodeId, NodeId][] = [
  ["db", "join"], ["csv", "join"], ["join", "filter"], ["filter", "place"], ["filter", "event"],
  ["filter", "table"], ["place", "globe"], ["event", "planning"],
];
/** Nodes that run together, in order. */
const STEPS: NodeId[][] = [["db", "csv"], ["join"], ["filter"], ["place", "event"], ["globe", "planning", "table"]];
const IDLE = Object.fromEntries(NODES.map((node) => [node.id, "idle"])) as Record<NodeId, State>;
const DONE = Object.fromEntries(NODES.map((node) => [node.id, "done"])) as Record<NodeId, State>;

const MAP_PATH = (() => {
  let path = "";
  for (let lat = 78; lat > -56; lat -= 4) {
    for (let lon = -178; lon < 180; lon += 4) if (isLand(lat, lon)) path += `M${lon + 180} ${90 - lat}h2v2h-2z`;
  }
  return path;
})();

function MiniMap({ jobs }: { jobs: Job[] }) {
  return (
    <svg viewBox="8 8 344 138" aria-hidden="true">
      <path d={MAP_PATH} fill="#4a4a4a" />
      {SITES.map((site, index) => {
        const here = jobs.filter((job) => job.site === index).length;
        return here ? <circle key={index} cx={site.lon + 180} cy={90 - site.lat} r={2 + Math.sqrt(here) * 1.5} fill="#fff" stroke="#000" strokeWidth={1} /> : null;
      })}
    </svg>
  );
}

function MiniMonth({ jobs }: { jobs: Job[] }) {
  const counts = Array.from({ length: DAYS }, (_, day) => jobs.filter((job) => Math.floor(job.start / 24) === day).length);
  const most = Math.max(1, ...counts);
  return (
    <div className="lp-minimonth" aria-hidden="true">
      {counts.map((count, day) => <i key={day} style={{ background: `rgba(255,255,255,${0.07 + 0.85 * count / most})` }} />)}
    </div>
  );
}

export default function GraphDemo() {
  const { lang, t } = useLang();
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1230);
  const [kind, setKind] = useState<Kind | null>(null);
  const [states, setStates] = useState(IDLE);
  const [moved, setMoved] = useState<Partial<Record<NodeId, Point>>>({});
  const timers = useRef<number[]>([]);
  const drag = useRef<{ id: NodeId; x: number; y: number; origin: Point } | null>(null);

  const narrow = width < 900;
  const board = narrow ? { w: 400, h: 1180 } : { w: 1230, h: 532 };
  const scale = Math.min(narrow ? 1.2 : 1.1, width / board.w);
  const jobs = useMemo(() => JOBS.filter((job) => !kind || job.kind === kind), [kind]);

  const run = useCallback((firstStep = 0) => {
    timers.current.forEach(window.clearTimeout);
    timers.current = [];
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setStates(DONE); return; }
    const later = STEPS.slice(firstStep);
    const mark = (ids: NodeId[], state: State) => setStates((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, state])) }));
    mark(later.flat(), "idle");
    later.forEach((ids, index) => {
      timers.current.push(window.setTimeout(() => mark(ids, "running"), index * 520 + 60));
      timers.current.push(window.setTimeout(() => mark(ids, "done"), index * 520 + 560));
    });
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const resizer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    resizer.observe(root);
    // Runs by itself once, the first time it is seen.
    const watcher = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      watcher.disconnect();
      run();
    }, { rootMargin: "0px 0px -35% 0px" });
    watcher.observe(root);
    return () => {
      resizer.disconnect();
      watcher.disconnect();
      timers.current.forEach(window.clearTimeout);
    };
  }, [run]);

  useEffect(() => setMoved({}), [narrow]);

  const at = (id: NodeId): Point => moved[id] ?? nodeOf(id)[narrow ? "narrow" : "wide"];
  const wire = (from: NodeId, to: NodeId) => {
    const a = at(from), b = at(to), na = nodeOf(from), nb = nodeOf(to);
    if (narrow) {
      const x1 = a.x + na.w / 2, y1 = a.y + na.h, x2 = b.x + nb.w / 2, y2 = b.y, bend = Math.max(20, Math.abs(y2 - y1) / 2);
      return `M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`;
    }
    const x1 = a.x + na.w, y1 = a.y + na.h / 2, x2 = b.x, y2 = b.y + nb.h / 2, bend = Math.max(30, Math.abs(x2 - x1) / 2);
    return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
  };

  const onDown = (event: ReactPointerEvent, id: NodeId) => {
    // On touch screens a finger on the graph scrolls the page.
    if (event.pointerType === "touch" || (event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, x: event.clientX, y: event.clientY, origin: at(id) };
  };
  const onMove = (event: ReactPointerEvent) => {
    const current = drag.current;
    if (!current) return;
    const node = nodeOf(current.id);
    const next = {
      x: Math.min(board.w - node.w, Math.max(0, current.origin.x + (event.clientX - current.x) / scale)),
      y: Math.min(board.h - node.h, Math.max(0, current.origin.y + (event.clientY - current.y) / scale)),
    };
    setMoved((all) => ({ ...all, [current.id]: next }));
  };
  const onUp = () => { drag.current = null; };

  const running = Object.values(states).includes("running");
  const body = (id: NodeId) => {
    const done = states[id] === "done";
    switch (id) {
      case "db": return <p>{t({ en: `jobs, ${JOBS.length} rows`, fr: `interventions, ${JOBS.length} lignes` })}</p>;
      case "csv": return <p>{t({ en: `${SITES.length} rows, with coordinates`, fr: `${SITES.length} lignes, avec coordonnées` })}</p>;
      case "join": return <p>{t({ en: "site = site name", fr: "site = nom du site" })}</p>;
      case "place": return <p>latitude, longitude</p>;
      case "event": return <p>{t({ en: "start, duration", fr: "début, durée" })}</p>;
      case "filter": return (
        <div className="lp-choices" role="group" aria-label={t({ en: "Job type", fr: "Type d’intervention" })}>
          {[null, ...KINDS.map((item) => item.id)].map((id) => (
            <button key={id ?? "all"} type="button" aria-pressed={kind === id} onClick={() => { setKind(id); run(2); }}>
              {t(id ? kindOf(id).label : { en: "All types", fr: "Tous les types" })}
            </button>
          ))}
        </div>
      );
      case "globe": return <div className="lp-out" data-on={done}><MiniMap jobs={jobs} /></div>;
      case "planning": return <div className="lp-out" data-on={done}><MiniMonth jobs={jobs} /></div>;
      case "table": return (
        <div className="lp-out" data-on={done}>
          <table><tbody>{jobs.slice(0, 4).map((job) => (
            <tr key={job.ref}><td>{job.ref}</td><td>{PEOPLE[job.team]}</td><td>{startDay(job, lang)}</td></tr>
          ))}</tbody></table>
        </div>
      );
    }
  };

  return (
    <div ref={rootRef} className="lp-graph">
      <div style={{ height: board.h * scale }}>
        <div className="lp-board" style={{ width: board.w, height: board.h, transform: `scale(${scale})`, left: Math.max(0, (width - board.w * scale) / 2) }}>
          <svg width={board.w} height={board.h} aria-hidden="true">
            {WIRES.map(([from, to]) => {
              const state = states[to] === "running" ? "running" : states[from] === "done" && states[to] === "done" ? "done" : "idle";
              return <path key={from + to} d={wire(from, to)} data-state={state} />;
            })}
          </svg>
          {NODES.map((node) => (
            <div
              key={node.id}
              className="lp-node"
              data-state={states[node.id]}
              data-group={node.group}
              data-output={node.group === "output"}
              style={{ width: node.w, height: node.h, transform: `translate(${at(node.id).x}px, ${at(node.id).y}px)` }}
              onPointerDown={(event) => onDown(event, node.id)}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              <header><strong>{t(node.title)}</strong><span>{t(GROUPS[node.group])}</span></header>
              {body(node.id)}
            </div>
          ))}
        </div>
      </div>
      <div className="lp-run">
        <button type="button" className="lp-button" onClick={() => run()} disabled={running}>{t({ en: "Run the graph again", fr: "Relancer le graph" })}</button>
        <p role="status">{t(running ? { en: "Running", fr: "Exécution en cours" } : {
          en: `${jobs.length} of ${JOBS.length} jobs land in three apps.`,
          fr: `${jobs.length} interventions sur ${JOBS.length} arrivent dans trois applications.`,
        })}</p>
      </div>
    </div>
  );
}
