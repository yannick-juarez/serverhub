import { useEffect, useRef } from "react";

type Vector = [number, number, number];
const D = Math.SQRT1_2;
/**
 * The Polarstar mark is an axis gizmo seen from a corner: Z upright, shorter X and Y in perspective, and half-length
 * diagonals: one in XZ, one in YZ, both in XY (hidden by Z from the starting corner). `half` is the distance from the centre to each end.
 */
const BARS: { axis: Vector; half: number; minor?: boolean }[] = [
  { axis: [0, 0, 1], half: 1 }, { axis: [1, 0, 0], half: 0.7 }, { axis: [0, 1, 0], half: 0.7 },
  { axis: [D, 0, D], half: 0.48, minor: true }, { axis: [0, D, D], half: 0.48, minor: true }, { axis: [D, -D, 0], half: 0.48, minor: true },
  { axis: [D, D, 0], half: 0.48, minor: true },
];
/** From this corner and height, the axes fall on the flat logo: X and Y lean 66° from Z. */
const START = Math.PI / 4;
const ELEVATION = 26.4 * Math.PI / 180;
const CAMERA = 4.2;
const TURN_MS = 40_000;

/** The gizmo turning around its Z axis. */
export default function Star3D() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current, ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, last = 0, turned = 0, size = 0;

    const project = ([x, y, z]: Vector, angle: number) => {
      const rx = x * Math.cos(angle) - y * Math.sin(angle), away = x * Math.sin(angle) + y * Math.cos(angle);
      const up = z * Math.cos(ELEVATION) + away * Math.sin(ELEVATION);
      const near = z * Math.sin(ELEVATION) - away * Math.cos(ELEVATION);
      const zoom = CAMERA / (CAMERA - near);
      return { x: size / 2 + rx * zoom * size * 0.43, y: size / 2 - up * zoom * size * 0.43, near, zoom };
    };

    const draw = () => {
      ctx.clearRect(0, 0, size, size);
      const angle = START - turned / TURN_MS * Math.PI * 2;
      // Each bar is two halves, so that the far ones are painted first.
      const halves = BARS.flatMap((bar) => [1, -1].map((side) => ({
        bar, end: project(bar.axis.map((value) => value * bar.half * side) as Vector, angle),
      }))).sort((a, b) => a.end.near - b.end.near);
      const centre = project([0, 0, 0], angle);
      for (const { bar, end } of halves) {
        const base = size * (bar.minor ? 0.01 : 0.019);
        const r0 = base, r1 = base * end.zoom ** 2.2;
        const direction = Math.atan2(end.y - centre.y, end.x - centre.x);
        const light = (near: number) => (bar.minor ? 0.62 : 1) * Math.min(1, Math.max(0.22, 0.72 + near * 0.5));
        const paint = ctx.createLinearGradient(centre.x, centre.y, end.x, end.y);
        const shade = (near: number) => { const v = Math.round(255 * light(near)); return `rgb(${v},${v},${v})`; };
        paint.addColorStop(0, shade(0));
        paint.addColorStop(1, shade(end.near));
        ctx.fillStyle = paint;
        // Tapered with rounded ends: thicker as it comes closer.
        ctx.beginPath();
        ctx.arc(centre.x, centre.y, r0, direction + Math.PI / 2, direction - Math.PI / 2);
        ctx.arc(end.x, end.y, r1, direction - Math.PI / 2, direction + Math.PI / 2);
        ctx.fill();
      }
    };

    const tick = (now: number) => {
      turned = (turned + Math.min(50, now - last)) % TURN_MS;
      last = now;
      draw();
      frame = requestAnimationFrame(tick);
    };

    const resizer = new ResizeObserver(() => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      size = canvas.clientWidth;
      canvas.width = canvas.height = size * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw();
    });
    resizer.observe(canvas);
    const watcher = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting && !reduced) { last = performance.now(); frame = requestAnimationFrame(tick); }
    });
    watcher.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resizer.disconnect();
      watcher.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="lp-star" aria-hidden="true" />;
}
