import { useEffect, useState, type RefObject } from "react";
import type { Viewer } from "cesium";
import type { CesiumComponentRef } from "resium";
import { isEarthCentered } from "./view-mode";

/** Whether the Earth is the centre of the view, kept up to date as the camera moves. */
export function useEarthCentered(viewerRef: RefObject<CesiumComponentRef<Viewer> | null>): boolean {
  const [centered, setCentered] = useState(true);
  useEffect(() => {
    let frameId = 0;
    let stop: (() => void) | undefined;
    const watch = () => {
      const viewer = viewerRef.current?.cesiumElement;
      if (!viewer) {
        frameId = window.requestAnimationFrame(watch);
        return;
      }
      stop = viewer.scene.postRender.addEventListener(() => setCentered(isEarthCentered(viewer)));
    };
    watch();
    return () => {
      window.cancelAnimationFrame(frameId);
      stop?.();
    };
  }, [viewerRef]);
  return centered;
}
