import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppManifest } from "../apps/types";
import "./LoadingView.css";

type LoadingViewProps = {
  /** App the wait belongs to: gives the icon and the colour. */
  app: Pick<AppManifest, "icon" | "color">;
  /** What is being loaded: the app, a file, a graph… */
  title: string;
  /** Current step, e.g. "Running the graph…". */
  step: string;
  /** Extra information or a way out, below the step. */
  children?: ReactNode;
  /** Shows the time spent once the wait gets long. For work that can take a while, such as running a graph. */
  showElapsed?: boolean;
  /** Appears at once, without the short delay that keeps quick loads from flashing. */
  immediate?: boolean;
  className?: string;
};

/** Waits shorter than this do not need a counter. */
const ELAPSED_FROM_SECONDS = 3;

/**
 * The loading screen of the platform, for a whole page or panel that has nothing to show yet.
 * For rows loading inside a page already on screen, use Skeleton.
 */
export default function LoadingView({ app, title, step, children, showElapsed = false, immediate = false, className = "" }: LoadingViewProps) {
  return (
    <div className={`loading-view ${immediate ? "" : "loading-view-delayed"} ${className}`}>
      <div className="loading-view-scene" aria-hidden="true">
        <div className={`loading-view-glow loading-view-glow-primary ${app.color.background}`} />
        <div className={`loading-view-glow loading-view-glow-secondary ${app.color.background}`} />
        <DotField />
      </div>
      <div className="loading-view-content">
        <div className={`loading-view-icon ${app.color.background} ${app.color.border}`} aria-hidden="true">
          {app.icon}
        </div>
        <div role="status" className="flex max-w-full flex-col items-center gap-3 text-center">
          <span className="max-w-md break-words text-sm font-medium tracking-wide text-white/90">{title}</span>
          <span className="flex items-center gap-2 text-xs text-white/60">
            <span aria-hidden="true" className={`loading-view-indicator ${app.color.background}`} />
            {step}
            {showElapsed && <Elapsed />}
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (seconds < ELAPSED_FROM_SECONDS) return null;
  // Hidden from screen readers: the status would be read again every second.
  return <span aria-hidden="true" className="tabular-nums text-white/45">
    {seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`}
  </span>;
}

/** Dots crossed by a slow wave. Its phase follows the page clock, so one loading screen continues the previous one. */
function DotField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0;
    let height = 0;
    let frame = 0;
    let lastDraw = 0;

    const draw = (time: number) => {
      context.clearRect(0, 0, width, height);
      context.fillStyle = "#ffffff";
      const phase = motion.matches ? 0 : time / 1000;

      for (let y = 13; y < height; y += 26) {
        for (let x = 13; x < width; x += 26) {
          // One crest every ~1400px (one or two on screen), travelling ~350px/s; the high power keeps each crest thin.
          const wave = Math.sin(Math.hypot(x, y) / 225 - phase * 1.55);
          const light = ((wave + 1) / 2) ** 48;
          context.globalAlpha = 0.1 + light * 0.45;
          context.beginPath();
          context.arc(x, y + (motion.matches ? 0 : wave * 3), 1 + light * 0.7, 0, Math.PI * 2);
          context.fill();
        }
      }
      context.globalAlpha = 1;
    };

    const animate = (time: number) => {
      if (time - lastDraw >= 1000 / 30) {
        draw(time);
        lastDraw = time;
      }
      frame = requestAnimationFrame(animate);
    };

    const updateAnimation = () => {
      cancelAnimationFrame(frame);
      draw(performance.now());
      if (!motion.matches && !document.hidden) {
        frame = requestAnimationFrame(animate);
      }
    };

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      draw(performance.now());
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    updateAnimation();
    motion.addEventListener("change", updateAnimation);
    document.addEventListener("visibilitychange", updateAnimation);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      motion.removeEventListener("change", updateAnimation);
      document.removeEventListener("visibilitychange", updateAnimation);
    };
  }, []);

  return <canvas ref={canvasRef} className="loading-view-dots" />;
}
