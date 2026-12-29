import { Cartesian3, Math as CesiumMath, SceneMode, type Viewer } from "cesium";

/** Where the camera is: degrees, and metres above the ground. */
export type CameraView = { longitude: number; latitude: number; height: number; heading: number; pitch: number; roll: number };

/** All of Europe, seen from straight above. */
export const DEFAULT_CAMERA_VIEW: CameraView = { longitude: 12, latitude: 50, height: 5_500_000, heading: 0, pitch: -90, roll: 0 };

const STORAGE_KEY = "globeCameraView";
const FIELDS = Object.keys(DEFAULT_CAMERA_VIEW) as (keyof CameraView)[];

export function readCameraView(storage: Pick<Storage, "getItem">): CameraView {
  try {
    const stored = JSON.parse(storage.getItem(STORAGE_KEY) ?? "null") as CameraView | null;
    const valid = stored && FIELDS.every((field) => Number.isFinite(stored[field]))
      && Math.abs(stored.longitude) <= 180 && Math.abs(stored.latitude) <= 90 && stored.height > 0;
    return valid ? stored : DEFAULT_CAMERA_VIEW;
  } catch { return DEFAULT_CAMERA_VIEW; }
}
export function saveCameraView(storage: Pick<Storage, "setItem">, view: CameraView): void {
  try { storage.setItem(STORAGE_KEY, JSON.stringify(view)); } catch { /* Storage full: Globe reopens on the previous view. */ }
}

/** The current view, as it would be in 3D (the flat map is always seen from straight above). Null while the view changes mode. */
export function currentCameraView({ camera, scene }: Viewer): CameraView | null {
  if (scene.mode === SceneMode.MORPHING) return null;
  const flat = scene.mode === SceneMode.SCENE2D;
  const { longitude, latitude, height } = camera.positionCartographic;
  return {
    longitude: CesiumMath.toDegrees(longitude), latitude: CesiumMath.toDegrees(latitude), height: flat ? camera.getMagnitude() : height,
    heading: CesiumMath.toDegrees(camera.heading), pitch: flat ? -90 : CesiumMath.toDegrees(camera.pitch), roll: flat ? 0 : CesiumMath.toDegrees(camera.roll),
  };
}

export function applyCameraView({ camera }: Viewer, view: CameraView): void {
  camera.setView({
    destination: Cartesian3.fromDegrees(view.longitude, view.latitude, view.height),
    orientation: { heading: CesiumMath.toRadians(view.heading), pitch: CesiumMath.toRadians(view.pitch), roll: CesiumMath.toRadians(view.roll) },
  });
}
