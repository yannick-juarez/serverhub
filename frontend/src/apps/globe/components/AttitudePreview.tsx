import { useEffect, useRef, useState } from "react";
import {
  ACESFilmicToneMapping, Box3, CanvasTexture, DirectionalLight, DoubleSide, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry,
  PMREMGenerator, Scene, Shape, ShapeGeometry, SRGBColorSpace, Texture, Vector2, Vector3, WebGLRenderer, type Object3D,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { headingText, pitchText, type Attitude } from "../attitude";
import ModelPreview from "./ModelPreview";

/** One WebGL context for every preview (browsers allow about 16, dozens of objects can be tracked): each copies its image. */
let shared: { renderer: WebGLRenderer; environment: Texture } | undefined;
function sharedRenderer() {
  if (!shared) {
    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    renderer.toneMapping = ACESFilmicToneMapping;
    const generator = new PMREMGenerator(renderer);
    shared = { renderer, environment: generator.fromScene(new RoomEnvironment(), 0.04).texture };
    generator.dispose();
  }
  return shared;
}

const COMPASS_SIZE = 2.4;
const COMPASS_OPACITY = 0.5;
/** Between the compass and the lowest point of the model. */
const MODEL_GAP = 0.5;
const ROTATION_DEGREES_PER_SECOND = 5;

/** The compass on the ground, north at the top of the image. */
function drawCompass(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const context = canvas.getContext("2d")!;
  context.translate(512, 512);
  context.fillStyle = "rgba(255,255,255,0.05)";
  context.beginPath(); context.arc(0, 0, 505, 0, Math.PI * 2); context.fill();
  context.strokeStyle = "rgba(255,255,255,0.45)";
  context.lineWidth = 4;
  for (const radius of [503, 250]) { context.globalAlpha = radius > 300 ? 1 : 0.4; context.beginPath(); context.arc(0, 0, radius, 0, Math.PI * 2); context.stroke(); }
  context.globalAlpha = 1;
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (let degrees = 0; degrees < 360; degrees += 10) {
    context.save();
    context.rotate(degrees * Math.PI / 180);
    const main = degrees % 90 === 0;
    context.strokeStyle = degrees === 0 ? "#f87171" : `rgba(255,255,255,${degrees % 30 ? 0.35 : 0.8})`;
    context.lineWidth = main ? 10 : 5;
    context.beginPath(); context.moveTo(0, -500); context.lineTo(0, degrees % 30 ? -475 : -458); context.stroke();
    if (main) {
      context.fillStyle = degrees === 0 ? "#f87171" : "#f3f4f6";
      context.font = "bold 104px sans-serif";
      context.fillText("NESW"[degrees / 90], 0, -390);
    }
    context.restore();
  }
  return canvas;
}

function disposeTree(root: Object3D) {
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    for (const material of [object.material].flat()) {
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
    }
  });
}

/** North is -Z, east +X, up +Y; the nose of a glTF model is on +Z. */
function createStage(canvas: HTMLCanvasElement, src: string, modelHeading: number, onError: () => void) {
  const { renderer, environment } = sharedRenderer();
  const output = canvas.getContext("2d")!;
  const scene = new Scene();
  scene.environment = environment;
  scene.environmentIntensity = 0.7;
  const sun = new DirectionalLight(0xffffff, 1.5);
  sun.position.set(2, 4, 3);
  const texture = new CanvasTexture(drawCompass());
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const compass = new Mesh(new PlaneGeometry(COMPASS_SIZE, COMPASS_SIZE), new MeshBasicMaterial({ map: texture, transparent: true, opacity: COMPASS_OPACITY, side: DoubleSide, depthWrite: false, toneMapped: false }));
  compass.rotation.x = -Math.PI / 2;
  // An arrow on the ring at the heading: readable even when the model hides its own nose.
  const arrow = new Shape();
  arrow.moveTo(0, 1.66); arrow.lineTo(-0.1, 1.5); arrow.lineTo(0.1, 1.5); arrow.closePath();
  const marker = new Mesh(new ShapeGeometry(arrow), new MeshBasicMaterial({ color: "#38bdf8", transparent: true, opacity: 0.8, side: DoubleSide, toneMapped: false }));
  marker.rotation.set(-Math.PI / 2, 0, 0);
  marker.scale.setScalar(COMPASS_SIZE / 3);
  const heading = new Group();
  heading.add(marker);
  heading.visible = false;
  const body = new Group();
  body.rotation.set(0, Math.PI, 0, "YXZ");
  body.visible = false;
  scene.add(sun, compass, heading, body);

  const camera = new PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(0, 3.1, 4.2);
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = controls.enablePan = false;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.target.set(0, 0.35, 0);
  // One turn a minute at 1; it waits while the scene is dragged.
  controls.autoRotateSpeed = ROTATION_DEGREES_PER_SECOND / 6;
  controls.autoRotate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  controls.update();

  let frame = 0;
  let onScreen = true;
  let disposed = false;
  let halfLength = 0;
  let halfHeight = 0;
  let pitch = 0;
  let drawnAt = 0;
  const draw = (now: number) => {
    frame = 0;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
    if (!onScreen || !width || !height) return;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const size = renderer.getSize(new Vector2());
    if (size.x !== width || size.y !== height) renderer.setSize(width, height, false);
    // Not a leap after a while off screen. Each step asks for the next image ("change").
    if (controls.autoRotate) { controls.update(Math.min(0.1, Math.max(0, now - drawnAt) / 1000)); requestDraw(); }
    drawnAt = now;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    output.clearRect(0, 0, width, height);
    output.drawImage(renderer.domElement, 0, 0);
  };
  const requestDraw = () => { if (!frame && !disposed) frame = requestAnimationFrame(draw); };
  const place = () => {
    // Higher when it climbs or dives, so that it does not go through the compass.
    body.position.y = MODEL_GAP + halfHeight * Math.cos(pitch) + halfLength * Math.abs(Math.sin(pitch));
  };
  controls.addEventListener("change", requestDraw);
  const resize = new ResizeObserver(requestDraw);
  resize.observe(canvas);
  const visibility = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; requestDraw(); });
  visibility.observe(canvas);

  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(src, ({ scene: model }) => {
    if (disposed) { disposeTree(model); return; }
    const turned = new Group();
    turned.rotation.y = -modelHeading * Math.PI / 180;
    turned.add(model);
    // Measured on its vertices: the boxes of parts turned inside one another are much larger than the model.
    const box = new Box3().setFromObject(turned, true);
    const size = box.getSize(new Vector3());
    const scale = 2.5 / (Math.hypot(size.x, size.z) || size.y || 1);
    turned.position.copy(box.getCenter(new Vector3())).multiplyScalar(-scale);
    turned.scale.setScalar(scale);
    halfLength = size.z * scale / 2;
    halfHeight = size.y * scale / 2;
    body.add(turned);
    place();
    requestDraw();
  }, undefined, () => { if (!disposed) onError(); });

  return {
    setAttitude(attitude: Attitude | null) {
      heading.visible = Boolean(attitude);
      // Hovering or outside its dates, the model keeps its last attitude.
      if (attitude) {
        const yaw = attitude.heading * Math.PI / 180;
        pitch = attitude.pitch * Math.PI / 180;
        heading.rotation.y = -yaw;
        body.rotation.set(-pitch, Math.PI - yaw, 0);
        place();
      }
      body.visible = true;
      requestDraw();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      visibility.disconnect();
      controls.dispose();
      disposeTree(scene);
    },
  };
}

type AttitudePreviewProps = {
  src: string;
  alt: string;
  /** Degrees the model is turned by, when its nose is not where glTF expects it. */
  modelHeading: number;
  attitude: Attitude | null;
  className?: string;
};

/** The 3D model of a tracked object above a compass, turned as it is on the globe. The scene turns slowly; drag to look around. */
const AttitudePreview = ({ src, alt, modelHeading, attitude, className = "" }: AttitudePreviewProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<ReturnType<typeof createStage> | null>(null);
  const attitudeRef = useRef(attitude);
  attitudeRef.current = attitude;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === src;

  useEffect(() => {
    if (failed || !canvasRef.current) return;
    try {
      const stage = createStage(canvasRef.current, src, modelHeading, () => setFailedSrc(src));
      stageRef.current = stage;
      stage.setAttitude(attitudeRef.current);
      return () => { stageRef.current = null; stage.dispose(); };
    } catch { setFailedSrc(src); }
  }, [src, modelHeading, failed]);

  useEffect(() => { stageRef.current?.setAttitude(attitude); }, [attitude]);

  // Compressions only model-viewer reads (Draco, KTX2), or no WebGL: the model alone.
  if (failed) return <ModelPreview className={className} src={src} alt={alt} />;
  return (
    <div className={`relative ${className}`}>
      <canvas ref={canvasRef} role="img" aria-label={alt} className="block h-full w-full cursor-grab active:cursor-grabbing" />
      <dl className="pointer-events-none absolute inset-x-2 top-1.5 flex justify-between font-mono text-[11px] text-gray-100">
        <div className="flex gap-1.5"><dt className="text-gray-400">HDG</dt><dd>{attitude ? headingText(attitude.heading) : "--"}</dd></div>
        <div className="flex gap-1.5"><dt className="text-gray-400">PITCH</dt><dd>{attitude ? pitchText(attitude.pitch) : "--"}</dd></div>
      </dl>
    </div>
  );
};

export default AttitudePreview;
