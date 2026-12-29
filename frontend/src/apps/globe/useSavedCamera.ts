import { useLayoutEffect, type RefObject } from "react";
import type { Viewer } from "cesium";
import type { CesiumComponentRef } from "resium";
import { getActiveEnvironmentId } from "../../core/environments/active";
import { environmentStorage } from "../../core/environments/storage";
import { applyCameraView, currentCameraView, readCameraView, saveCameraView } from "./camera-view";

/** Opens Globe where the camera was left in this environment (over Europe the first time), and remembers where it goes. */
export function useSavedCamera(viewerRef: RefObject<CesiumComponentRef<Viewer> | null>): void {
  // A layout effect: its cleanup still finds the viewer, which is destroyed right after.
  useLayoutEffect(() => {
    const environmentId = getActiveEnvironmentId();
    let frameId = 0;
    let stop: (() => void) | undefined;
    const start = () => {
      const viewer = viewerRef.current?.cesiumElement;
      if (!viewer || viewer.isDestroyed()) {
        frameId = window.requestAnimationFrame(start);
        return;
      }
      applyCameraView(viewer, readCameraView(environmentStorage));
      const save = () => {
        // Switching environment closes this page once the next one is already active: this view is not its own.
        if (viewer.isDestroyed() || getActiveEnvironmentId() !== environmentId) return;
        const view = currentCameraView(viewer);
        if (view) saveCameraView(environmentStorage, view);
      };
      const stopListening = viewer.camera.moveEnd.addEventListener(save);
      // Leaving during a move, or while following an object: the camera has not stopped.
      window.addEventListener("pagehide", save);
      stop = () => {
        save();
        stopListening();
        window.removeEventListener("pagehide", save);
      };
    };
    start();
    return () => {
      window.cancelAnimationFrame(frameId);
      stop?.();
    };
  }, [viewerRef]);
}
