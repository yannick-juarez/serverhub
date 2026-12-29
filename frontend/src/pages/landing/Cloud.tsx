import { useEffect, useRef } from "react";
import { random } from "./data";

const NODES = 2200;
/** Unlinked points, further out. */
const DUST = 6400;
const FEEDS = 26;
/** Only one node in this many is linked, to its closest neighbour. */
const LINK_EVERY = 24;
/** One turn an hour: one or two pixels a second at the edges, just enough not to look frozen. */
const TURN_MS = 3_600_000;
/** Scrolling turns it too: this many radians (about 7 degrees) for each window height. */
const SCROLL_TURN = 0.12;
/** How gathered the points are when the section comes into view; scrolling spreads them to 1. */
const GATHERED = 0.22;
/** The eye stays well outside the cloud (16 across its radius): nothing ever comes close. */
const CAMERA = 60;
const PULSES = 5;
/** The few nodes in colour, taking turns. */
const TINTED = 27;
const TINTS = ["96,150,255", "255,210,70", "255,84,84"];

type Node = { x: number; y: number; z: number; phase: number; feed: boolean; dust: boolean; tint?: string };

/** A cloud of nodes around the origin, a few of them linked to their closest neighbour. The same on every visit. */
const { nodes, links } = (() => {
  const next = random(41);
  const cloud: Node[] = Array.from({ length: NODES + DUST }, (_, index) => {
    const lon = next() * Math.PI * 2, up = next() * 2 - 1, flat = Math.sqrt(1 - up * up), dust = index >= NODES, far = dust ? 6 + 10 * next() : 12.5 * Math.cbrt(next());
    return { x: Math.cos(lon) * flat * far, y: up * far * 0.7, z: Math.sin(lon) * flat * far, phase: next() * Math.PI * 2, feed: index < FEEDS, dust, tint: index >= FEEDS && index < FEEDS + TINTED ? TINTS[index % TINTS.length] : undefined };
  });
  const pairs = new Set<number>();
  const linked = cloud.slice(0, NODES);
  linked.forEach((a, i) => {
    if (i % LINK_EVERY) return;
    let closest = -1, best = Infinity;
    linked.forEach((b, j) => {
      const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
      if (j !== i && d < best) { best = d; closest = j; }
    });
    pairs.add(Math.min(i, closest) * NODES + Math.max(i, closest));
  });
  return { nodes: cloud, links: [...pairs].map((pair) => [Math.floor(pair / NODES), pair % NODES] as const) };
})();

/** Far behind the first and last sections: nodes, a few links and camera frames and the data running between them, slowly turning. */
export default function Cloud() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current, ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const section = canvas.closest("section") ?? canvas, scroller = canvas.closest(".ui-scroll-area");
    let frame = 0, last = 0, time = 0, width = 0, height = 0, shown = 0, turned = 0;
    /** 0 as the section is about to appear, 1 once it fills the view or its end is reached. */
    const arrival = () => {
      if (reduced || !scroller) return 1;
      const view = scroller.getBoundingClientRect(), box = section.getBoundingClientRect();
      return Math.min(1, Math.max(0, (view.bottom - box.top) / Math.min(box.height, view.height)));
    };
    /** The angle the scroll position asks for. */
    const scrolled = () => reduced || !scroller ? 0 : scroller.scrollTop / Math.max(1, scroller.clientHeight) * SCROLL_TURN;
    const seen = nodes.map(() => ({ x: 0, y: 0, zoom: 0, light: 0 }));

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const angle = time / TURN_MS * Math.PI * 2 + turned, tilt = 0.16 + Math.sin(time / 600_000) * 0.05;
      const spread = GATHERED + (1 - GATHERED) * shown ** 1.3;
      const scale = Math.max(width, height * 1.5) * 0.048;
      ctx.globalAlpha = Math.min(1, shown * 2.5);
      nodes.forEach((node, index) => {
        // Each node also drifts a little on its own.
        const x = node.x + Math.sin(time / 9_000 + node.phase) * 0.07, y = node.y + Math.cos(time / 11_000 + node.phase * 2) * 0.07;
        const rx = x * Math.cos(angle) - node.z * Math.sin(angle), rz = x * Math.sin(angle) + node.z * Math.cos(angle);
        const ry = y * Math.cos(tilt) - rz * Math.sin(tilt), near = rz * Math.cos(tilt) + y * Math.sin(tilt);
        const zoom = CAMERA / (CAMERA - near * spread);
        const spot = seen[index];
        spot.x = width / 2 + rx * spread * zoom * scale;
        spot.y = height / 2 - ry * spread * zoom * scale;
        spot.zoom = zoom;
        // Dimmer with distance.
        spot.light = Math.min(1, Math.max(0.12, (near + 18) / 31));
      });

      ctx.lineWidth = 1;
      for (const [a, b] of links) {
        const from = seen[a], to = seen[b], light = Math.min(from.light, to.light);
        ctx.strokeStyle = `rgba(255,255,255,${light * 0.22})`;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
      }
      nodes.forEach((node, index) => {
        const { x, y, zoom, light } = seen[index];
        const size = node.tint ? 1.7 : node.dust ? 0.7 : 0.9;
        ctx.fillStyle = `rgba(${node.tint ?? "255,255,255"},${node.tint ? 1 : light * (node.dust ? 0.8 : 0.95)})`;
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
        if (!node.feed) return;
        // A camera frame: four corners, and a line sweeping the picture.
        const w = 4 * zoom, h = 2.7 * zoom, c = 1.2 * zoom;
        ctx.fillStyle = `rgba(255,255,255,${light * 0.05})`;
        ctx.fillRect(x - w, y - h, w * 2, h * 2);
        ctx.strokeStyle = `rgba(255,255,255,${light * 0.6})`;
        ctx.beginPath();
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          ctx.moveTo(x + sx * w, y + sy * (h - c));
          ctx.lineTo(x + sx * w, y + sy * h);
          ctx.lineTo(x + sx * (w - c), y + sy * h);
        }
        ctx.stroke();
        const sweep = y - h + ((time / 24_000 + node.phase) % 1) * h * 2;
        ctx.strokeStyle = `rgba(255,255,255,${light * 0.22})`;
        ctx.beginPath();
        ctx.moveTo(x - w, sweep);
        ctx.lineTo(x + w, sweep);
        ctx.stroke();
      });
      // What travels from one node to the next.
      for (let i = 0; i < PULSES; i++) {
        const run = time / 14_000 + i * 0.37, trip = Math.floor(run), t = run - trip;
        const [a, b] = links[(i * 97 + trip * 31) % links.length];
        const from = seen[a], to = seen[b], light = Math.min(from.light, to.light) * Math.sin(t * Math.PI);
        const size = 1 * from.zoom;
        ctx.fillStyle = `rgba(255,255,255,${light})`;
        ctx.fillRect(from.x + (to.x - from.x) * t - size / 2, from.y + (to.y - from.y) * t - size / 2, size, size);
      }
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const target = arrival(), angle = scrolled();
      const moving = Math.abs(target - shown) > 0.001 || Math.abs(angle - turned) > 0.0002;
      // So slow that 30 pictures a second are plenty, except while scrolling spreads and turns the points.
      if (!moving && now - last < 30) return;
      // The first frame can carry a time from just before the start.
      time += Math.min(50, Math.max(0, now - last));
      // Catches up with the scroll rather than jumping with each notch of the wheel.
      const follow = moving ? 1 - Math.exp(-Math.min(50, Math.max(0, now - last)) / 110) : 1;
      shown += (target - shown) * follow;
      turned += (angle - turned) * follow;
      last = now;
      draw();
    };
    const resizer = new ResizeObserver(() => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (reduced) shown = 1;
      draw();
    });
    resizer.observe(canvas);
    const watcher = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting && !reduced) { last = performance.now(); turned = scrolled(); frame = requestAnimationFrame(tick); }
    });
    watcher.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resizer.disconnect();
      watcher.disconnect();
    };
  }, []);

  return <div className="lp-cloud" aria-hidden="true"><canvas ref={canvasRef} /></div>;
}
