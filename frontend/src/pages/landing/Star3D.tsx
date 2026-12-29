import { useEffect, useRef } from "react";
import { startStar } from "../../splash/star";

const TURN_MS = 40_000;

/** The Polarstar mark in 3D, turning slowly. */
export default function Star3D() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => canvasRef.current ? startStar(canvasRef.current, TURN_MS) : undefined, []);
  return <canvas ref={canvasRef} className="lp-star" aria-hidden="true" />;
}
