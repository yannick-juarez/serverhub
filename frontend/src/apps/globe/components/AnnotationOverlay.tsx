import { memo, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import { BoundingSphere, Cartesian3, HeadingPitchRange, Math as CesiumMath, ScreenSpaceEventHandler, ScreenSpaceEventType, type Viewer } from "cesium";
import type { CesiumComponentRef } from "resium";
import { LuCheck, LuCircle, LuCopy, LuCrosshair, LuEye, LuEyeOff, LuFileJson, LuMapPin, LuPencil, LuPentagon, LuRuler, LuScanSearch, LuSquare, LuTextCursorInput, LuTrash2, LuUndo2, LuX } from "react-icons/lu";
import { copyText } from "../../../ui/clipboard";
import type { ContextMenuItems } from "../../../ui/ContextMenu";
import Button from "../../../ui/Button";
import { useToaster } from "../../../ui/toaster-context";
import { useContextMenu } from "../../../ui/useContextMenu";
import { anchorOf, annotationTitle, canRemoveVertex, formatCoordinates, newId, nextName, removeVertex, ringOf, toFeature, translate, type Annotation, type AnnotationTool, type LngLat } from "../annotations/model";
import type { MapAnnotations } from "../annotations/useMapAnnotations";
import { positionUnder, type AnnotationMenuRequest, type DrawingControls } from "./AnnotationLayer";
import AnnotationToolbar, { ANNOTATION_TOOLS } from "./AnnotationToolbar";
import AnnotationsPanel from "./AnnotationsPanel";

type ViewerRef = RefObject<CesiumComponentRef<Viewer> | null>;

/** Position of the pointer, updated without rendering the page. A click switches between decimal degrees and degrees, minutes, seconds. */
function CoordinateReadout({ viewerRef, map }: { viewerRef: ViewerRef; map: MapAnnotations }) {
  const [position, setPosition] = useState<LngLat | null>(null);
  useEffect(() => {
    const viewer = viewerRef.current?.cesiumElement;
    if (!viewer) return;
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((event: ScreenSpaceEventHandler.MotionEvent) => setPosition(positionUnder(viewer, event.endPosition)), ScreenSpaceEventType.MOUSE_MOVE);
    return () => { if (!handler.isDestroyed()) handler.destroy(); };
  }, [viewerRef]);
  return <button type="button" onClick={() => map.setFormat(map.format === "decimal" ? "dms" : "decimal")} title="Pointer position: click to change the format"
    className="pointer-events-auto whitespace-nowrap rounded px-1 tabular-nums text-orange-200 hover:bg-white/10">
    {position ? formatCoordinates(position, map.format) : map.format === "decimal" ? "Lat, Lng" : "D° M′ S″"}
  </button>;
}

const isTyping = (event: KeyboardEvent) => event.composedPath().some((target) => target instanceof HTMLElement
  && (target.isContentEditable || target.matches('input:not([type="checkbox"]), textarea, select, [role="textbox"], [role="combobox"], [role="menu"]')));

export type AnnotationOverlayHandle = { openMenu: (request: AnnotationMenuRequest) => void };

/** Everything around the map while annotating: toolbar, list, pointer position, context menu and keyboard. */
export default memo(function AnnotationOverlay({ ref, map, viewerRef, controls, drawingCount, panelSlot, cameraLocked, onMoveCamera, onSave }: {
  ref: Ref<AnnotationOverlayHandle>;
  map: MapAnnotations;
  viewerRef: ViewerRef;
  controls: RefObject<DrawingControls | null>;
  drawingCount: number;
  /** Column of panels on the right of the globe. */
  panelSlot: HTMLElement | null;
  cameraLocked: boolean;
  /** Before the camera moves: stops following an object. */
  onMoveCamera: () => void;
  onSave: () => void;
}) {
  const toaster = useToaster();
  const { openPoint, menu } = useContextMenu("Map");
  const { annotating, status } = map;

  const copy = useCallback((text: string, done: string) => {
    copyText(text).then(() => toaster.success(done, { description: text.length < 80 ? text : undefined }))
      .catch(() => toaster.error("Unable to copy"));
  }, [toaster]);
  const focus = useCallback((item: Annotation) => {
    const viewer = viewerRef.current?.cesiumElement;
    if (!viewer || cameraLocked) return;
    onMoveCamera();
    const outline = item.kind === "point" ? item.points : ringOf(item);
    const sphere = BoundingSphere.fromPoints(outline.map(([lng, lat]) => Cartesian3.fromDegrees(lng, lat)));
    viewer.camera.flyToBoundingSphere(sphere, { duration: 1, offset: new HeadingPitchRange(0, CesiumMath.toRadians(-90), item.kind === "point" ? 5000 : Math.max(500, sphere.radius * 3)) });
  }, [viewerRef, cameraLocked, onMoveCamera]);

  const menuFor = (item: Annotation): ContextMenuItems => [
    { label: "Edit", icon: <LuPencil />, onSelect: () => map.openDetails(item.id) },
    { label: "Rename", icon: <LuTextCursorInput />, onSelect: () => map.openDetails(item.id, true) },
    { label: "Zoom to", icon: <LuScanSearch />, disabled: cameraLocked, onSelect: () => focus(item) },
    { label: item.kind === "point" ? (item.details ? "Hide coordinates" : "Show coordinates") : item.details ? "Hide measurements" : "Show measurements",
      icon: item.kind === "point" ? <LuCrosshair /> : <LuRuler />, onSelect: () => map.update({ ...item, details: !item.details }) },
    { label: item.hidden ? "Show" : "Hide", icon: item.hidden ? <LuEye /> : <LuEyeOff />, onSelect: () => map.update({ ...item, hidden: !item.hidden }) },
    { type: "separator" },
    { label: item.kind === "point" ? "Copy coordinates" : "Copy centre coordinates", icon: <LuCopy />, onSelect: () => copy(formatCoordinates(anchorOf(item), map.format), "Coordinates copied") },
    { label: "Copy as GeoJSON", icon: <LuFileJson />, onSelect: () => copy(JSON.stringify(toFeature(item)), "GeoJSON copied") },
    { label: "Duplicate", icon: <LuCopy />, onSelect: () => {
      // Beside the original, by about a tenth of the view.
      const anchor = anchorOf(item);
      const height = viewerRef.current?.cesiumElement?.camera.positionCartographic.height ?? 100_000;
      const step = Math.min(5, height / 111_000 / 10);
      const copied = translate(item, anchor, [anchor[0] + step, Math.max(-89, anchor[1] - step)]);
      map.add(copied, { ...copied, id: newId(), name: item.name && nextName(map.annotations, item.kind) });
    } },
    { type: "separator" },
    { label: "Delete", icon: <LuTrash2 />, tone: "danger", hint: annotating ? "Del" : undefined, onSelect: () => map.remove(item.id) },
  ];

  const openMenu = (request: AnnotationMenuRequest) => {
    const { x, y, position, vertex } = request;
    if (request.drawing) {
      openPoint(x, y, [
        { label: "Finish", icon: <LuCheck />, hint: "Enter", tone: "success", onSelect: () => controls.current?.finish() },
        { label: "Remove last point", icon: <LuUndo2 />, hint: "Backspace", onSelect: () => controls.current?.undoPoint() },
        { label: "Cancel", icon: <LuX />, hint: "Esc", onSelect: () => controls.current?.cancel() },
      ]);
      return;
    }
    const item = map.annotations.find((other) => other.id === request.annotationId);
    if (item) {
      openPoint(x, y, [
        { type: "label", label: annotationTitle(item) },
        vertex !== null && canRemoveVertex(item) && { label: "Delete this corner", icon: <LuX />, onSelect: () => map.update(removeVertex(item, vertex)) },
        ...menuFor(item),
      ]);
      return;
    }
    if (!position) return;
    const start = (tool: AnnotationTool) => () => { map.setAnnotating(true); map.select(null); map.setTool(tool); controls.current?.start(tool, position); };
    openPoint(x, y, [
      { type: "label", label: formatCoordinates(position, map.format) },
      { label: "Copy coordinates", icon: <LuCopy />, onSelect: () => copy(formatCoordinates(position, map.format), "Coordinates copied") },
      { type: "separator" },
      { label: "Add a point", icon: <LuMapPin />, onSelect: () => { map.setAnnotating(true); map.add({ kind: "point", points: [position] }); } },
      { label: "Write the coordinates here", icon: <LuCrosshair />, onSelect: () => { map.setAnnotating(true); map.add({ kind: "point", points: [position] }, { name: "", details: true }); } },
      { label: "Measure from here", icon: <LuRuler />, onSelect: start("measure") },
      { type: "separator" },
      { label: "Circle around here", icon: <LuCircle />, onSelect: start("circle") },
      { label: "Rectangle from here", icon: <LuSquare />, onSelect: start("rectangle") },
      { label: "Polygon from here", icon: <LuPentagon />, onSelect: start("polygon") },
      map.annotations.length > 0 && { type: "separator" },
      map.annotations.length > 0 && { label: map.visible ? "Hide annotations" : "Show annotations", icon: map.visible ? <LuEyeOff /> : <LuEye />, onSelect: () => map.setVisible(!map.visible) },
    ]);
  };
  useImperativeHandle(ref, () => ({ openMenu }));

  const latest = useRef(map);
  latest.current = map;
  useEffect(() => {
    if (!annotating) return;
    // Captured: Enter and Escape must not also reach the button last clicked, nor the shortcuts of the globe.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || isTyping(event) || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      const current = latest.current;
      const drawing = controls.current?.count() ?? 0;
      const key = event.key.toLowerCase();
      const run = (): boolean => {
        if (event.ctrlKey || event.metaKey) {
          if (key === "z" && !event.shiftKey) { if (drawing) controls.current?.undoPoint(); else current.undo(); return true; }
          if (key === "y" || key === "z") { current.redo(); return true; }
          return false;
        }
        if (event.shiftKey) return false;
        if (key === "enter" && drawing) { controls.current?.finish(); return true; }
        if (key === "backspace" || key === "delete") {
          if (drawing) controls.current?.undoPoint();
          else if (current.selected) current.remove(current.selected.id);
          else return false;
          return true;
        }
        if (key === "escape") {
          if (drawing) controls.current?.cancel();
          else if (current.tool !== "select") current.setTool("select");
          else if (current.selected) current.select(null);
          else return false;
          return true;
        }
        const chosen = ANNOTATION_TOOLS[Number(key) - 1];
        if (!chosen || event.repeat) return false;
        current.setTool(chosen.tool);
        return true;
      };
      if (run()) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [annotating, controls]);

  const active = ANNOTATION_TOOLS.find((item) => item.tool === map.tool);
  const panel: ReactNode = annotating && map.panelOpen && <AnnotationsPanel map={map} menuFor={menuFor} onFocus={focus} />;
  return <>
    {menu}
    {status.state === "conflict" && <div role="alert" className="pointer-events-auto absolute left-1/2 top-[calc(var(--globe-top,2.75rem)+0.5rem)] z-[60] flex max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-lg border border-amber-300/40 bg-black/90 px-3 py-2 text-xs">
      <span>This map was changed elsewhere.</span>
      <Button size="sm" variant="secondary" onClick={() => { void map.resolveConflict("theirs"); }}>Load that version</Button>
      <Button size="sm" variant="secondary" onClick={() => { void map.resolveConflict("mine"); }}>Keep mine</Button>
    </div>}
    {annotating && <>
      <AnnotationToolbar map={map} onSave={onSave} onClose={() => map.setAnnotating(false)} />
      <div className="absolute bottom-[calc(var(--globe-bottom,0px)+2rem)] left-1/2 z-40 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-white/10 bg-black/75 px-2 py-1 text-xs text-gray-300 backdrop-blur-md">
        <CoordinateReadout viewerRef={viewerRef} map={map} />
        <span className="border-l border-white/15 pl-2 max-sm:hidden" role="status">{!map.visible ? "Annotations are hidden" : drawingCount > 0 && (map.tool === "circle" || map.tool === "rectangle") ? "Click again to finish, Esc to cancel"
          : map.tool === "select" && map.selected?.kind === "rectangle" ? "Drag a corner to resize, just outside a corner to turn" : active?.hint}</span>
      </div>
      {panel && panelSlot && createPortal(panel, panelSlot)}
    </>}
  </>;
});
