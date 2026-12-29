import { Cartesian2, Cartesian3, Cartographic, Math as CesiumMath, SceneMode, type Viewer } from "cesium";

export type ViewMode = "2d" | "3d";

export function applyGlobeViewMode(viewer: Viewer, mode: ViewMode): void {
  viewer.camera.cancelFlight();
  viewer.trackedEntity = undefined;
  viewer.scene.screenSpaceCameraController.enableInputs = true;
  if (viewer.scene.mode === SceneMode.MORPHING) viewer.scene.completeMorph();
  const target = mode === "3d" ? SceneMode.SCENE3D : SceneMode.SCENE2D;
  if (viewer.scene.mode === target) return;
  if (mode === "3d") viewer.scene.morphTo3D(0);
  else viewer.scene.morphTo2D(0);
}

/** How far from the centre of the Earth the camera may look and still count as centred on it. */
const CENTERED_ANGLE = CesiumMath.toRadians(2);

/** Whether the view turns around the Earth: nothing followed, and the camera looks at its centre. The flat map always does. */
export function isEarthCentered(viewer: Viewer): boolean {
  if (viewer.scene.mode !== SceneMode.SCENE3D) return true;
  if (viewer.trackedEntity) return false;
  const { positionWC, directionWC } = viewer.camera;
  return Cartesian3.angleBetween(directionWC, Cartesian3.negate(positionWC, new Cartesian3())) < CENTERED_ANGLE;
}

/** Lets go of whatever the camera follows and makes the Earth the centre again, over the same place, from as far and with the same heading. */
export function centerOnEarth(viewer: Viewer): void {
  const { camera, scene, clock } = viewer;
  camera.cancelFlight();
  const { heading } = camera;
  const from = Cartesian3.clone(camera.positionWC);
  const middle = new Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
  // What the view shows: the followed object, else the ground in the middle of the screen, else (sky) the ground below.
  const shown = viewer.trackedEntity?.position?.getValue(clock.currentTime) ?? camera.pickEllipsoid(middle) ?? from;
  const place = Cartographic.fromCartesian(shown);
  viewer.trackedEntity = undefined;
  camera.flyTo({
    destination: Cartesian3.fromRadians(place.longitude, place.latitude, place.height + Cartesian3.distance(from, shown)),
    orientation: { heading, pitch: -CesiumMath.PI_OVER_TWO, roll: 0 },
    duration: 0.8,
  });
}
