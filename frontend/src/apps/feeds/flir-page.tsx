import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import type { DetectedObject, ObjectDetection } from '@tensorflow-models/coco-ssd';

type CameraMode = 'tv' | 'whiteout' | 'blackout';
type AspectMode = 'wide' | 'narrow';
type TrackingMode = 'area' | 'target';
type Point = { x: number; y: number };

const trackedClasses = new Set(['person', 'cup', 'cat', 'dog']);

export default function FlirPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestIdRef = useRef(0);
  const dragRef = useRef<Point | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const [model, setModel] = useState<ObjectDetection | null>(null);
  const [modelError, setModelError] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [isLoadingCamera, setIsLoadingCamera] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [isFrozen, setIsFrozen] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [detections, setDetections] = useState<DetectedObject[]>([]);
  const [fps, setFps] = useState(0);
  const [threshold, setThreshold] = useState(0.45);
  const [cameraMode, setCameraMode] = useState<CameraMode>('tv');
  const [lastGrayMode, setLastGrayMode] = useState<Exclude<CameraMode, 'tv'>>('whiteout');
  const [dayNightMode, setDayNightMode] = useState<'day' | 'night'>('day');
  const [aspectMode, setAspectMode] = useState<AspectMode>('wide');
  const [trackingMode, setTrackingMode] = useState<TrackingMode>('area');
  const [isHudVisible, setIsHudVisible] = useState(true);
  const [brightness, setBrightness] = useState(1);
  const [contrast, setContrast] = useState(1);
  const [zoom, setZoom] = useState(0);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    let loadedModel: ObjectDetection | undefined;

    void (async () => {
      try {
        await tf.ready();
        try {
          await tf.setBackend('webgl');
        } catch {
          // TensorFlow may already be using a backend or WebGL may be unavailable.
        }
        const nextModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        if (cancelled) {
          nextModel.dispose();
          return;
        }
        loadedModel = nextModel;
        setModel(nextModel);
      } catch (error) {
        console.error('Unable to load FLIR object detection model:', error);
        if (!cancelled) setModelError('Unable to load the object detection model.');
      }
    })();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      requestIdRef.current += 1;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      loadedModel?.dispose();
    };
  }, []);

  const startCamera = async () => {
    const requestId = ++requestIdRef.current;
    setIsLoadingCamera(true);
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = stream;
      if (!videoRef.current) throw new Error('Camera preview is unavailable.');
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      setCameraActive(true);
    } catch (error) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError');
      setCameraError(denied
        ? 'Camera access was denied. Allow camera access in your browser settings and try again.'
        : error instanceof DOMException && error.name === 'NotFoundError'
          ? 'No camera was found on this device.'
          : error instanceof Error ? error.message : 'Unable to access the camera.');
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) setIsLoadingCamera(false);
    }
  };

  const toggleFreeze = useCallback(() => {
    setIsFrozen((previous) => {
      const next = !previous;
      if (next) videoRef.current?.pause();
      else if (cameraActive) void videoRef.current?.play().catch((error: unknown) => {
        setCameraError(error instanceof Error ? error.message : 'Unable to resume camera playback.');
      });
      return next;
    });
  }, [cameraActive]);

  const zoomScale = (aspectMode === 'wide' ? 1 : 3) * (1 + zoom * 0.1);
  const cameraFilter = cameraMode === 'tv'
    ? `brightness(${brightness}) saturate(0.5) contrast(${contrast})`
    : `grayscale(1) contrast(${contrast}) invert(${cameraMode === 'whiteout' ? 1 : 0}) brightness(${brightness})`;
  const transformStyle = { transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoomScale})`, transformOrigin: 'center center' };

  const changeCameraMode = useCallback(() => {
    setCameraMode((previous) => {
      if (previous === 'tv') return lastGrayMode;
      setLastGrayMode(previous);
      return 'tv';
    });
  }, [lastGrayMode]);

  const changeGrayMode = useCallback(() => {
    setCameraMode((previous) => {
      const next = previous === 'whiteout' ? 'blackout' : 'whiteout';
      setLastGrayMode(next);
      return next;
    });
  }, []);

  const centerView = useCallback(() => {
    setTrackingMode('area');
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName))) return;
      if (event.key === 'v' || event.key === 'V') changeCameraMode();
      else if (event.key === 'g' || event.key === 'G') changeGrayMode();
      else if (event.key === 'f' || event.key === 'F') toggleFreeze();
      else if (event.key === 'n' || event.key === 'N') setDayNightMode((mode) => mode === 'day' ? 'night' : 'day');
      else if (event.key === 'h' || event.key === 'H') setIsHudVisible((visible) => !visible);
      else if (event.key === 'z' || event.key === 'Z' || event.key === 'w' || event.key === 'W') {
        setAspectMode((mode) => mode === 'wide' ? 'narrow' : 'wide');
      } else if (event.key === 'd' || event.key === 'D') setIsDetecting((running) => !running);
      else if (event.key === 't' || event.key === 'T') setTrackingMode((mode) => mode === 'area' ? 'target' : 'area');
      else if (event.key === 'c' || event.key === 'C') centerView();
      else if (event.key === 'ArrowLeft') setPan((point) => ({ ...point, x: point.x + 12 * zoomScale }));
      else if (event.key === 'ArrowRight') setPan((point) => ({ ...point, x: point.x - 12 * zoomScale }));
      else if (event.key === 'ArrowUp') setPan((point) => ({ ...point, y: point.y + 12 * zoomScale }));
      else if (event.key === 'ArrowDown') setPan((point) => ({ ...point, y: point.y - 12 * zoomScale }));
      else if (event.key === '=') setZoom((value) => Math.min(9, value + 1));
      else if (event.key === '-') setZoom((value) => Math.max(0, value - 1));
      else if (event.key === '+' || event.key === '_') setThreshold((value) => Math.min(0.9, Math.max(0.2, value + (event.key === '+' ? 0.05 : -0.05))));
      else if (event.key === '[') setContrast((value) => Math.max(0, value - 0.1));
      else if (event.key === ']') setContrast((value) => Math.min(3, value + 0.1));
      else if (event.key === '{') setBrightness((value) => Math.max(0, value - 0.1));
      else if (event.key === '}') setBrightness((value) => Math.min(3, value + 0.1));
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [centerView, changeCameraMode, changeGrayMode, toggleFreeze, zoomScale]);

  useEffect(() => {
    const video = videoRef.current;
    if (!model || !cameraActive || isFrozen || !isDetecting || !video) {
      setDetections([]);
      return;
    }

    let cancelled = false;
    let animationFrame = 0;
    let inFlight = false;
    let lastFrameAt = performance.now();

    const detect = async () => {
      if (cancelled) return;
      animationFrame = requestAnimationFrame(detect);
      if (inFlight || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      inFlight = true;
      try {
        const predictions = await model.detect(video);
        if (cancelled) return;
        const filtered = predictions.filter((prediction) => prediction.score >= threshold && trackedClasses.has(prediction.class));
        setDetections(filtered);
        const now = performance.now();
        setFps(1000 / Math.max(1, now - lastFrameAt));
        lastFrameAt = now;
        if (trackingMode === 'target' && filtered.length) {
          const closest = filtered.reduce((best, item) => {
            const bestX = best.bbox[0] + best.bbox[2] / 2 - video.videoWidth / 2;
            const bestY = best.bbox[1] + best.bbox[3] / 2 - video.videoHeight / 2;
            const itemX = item.bbox[0] + item.bbox[2] / 2 - video.videoWidth / 2;
            const itemY = item.bbox[1] + item.bbox[3] / 2 - video.videoHeight / 2;
            return Math.hypot(itemX, itemY) < Math.hypot(bestX, bestY) ? item : best;
          });
          const box = containerRef.current?.getBoundingClientRect();
          if (box && video.videoWidth && video.videoHeight) {
            const targetX = (closest.bbox[0] + closest.bbox[2] / 2) / video.videoWidth;
            const targetY = (closest.bbox[1] + closest.bbox[3] / 2) / video.videoHeight;
            setPan({
              x: (0.5 - targetX) * box.width * zoomScale,
              y: (0.5 - targetY) * box.height * zoomScale,
            });
          }
        }
      } catch (error) {
        if (!cancelled) {
          console.error('FLIR object detection failed:', error);
          setModelError('Object detection failed. Reload the FLIR view to try again.');
          setIsDetecting(false);
        }
      } finally {
        inFlight = false;
      }
    };

    animationFrame = requestAnimationFrame(detect);
    return () => {
      cancelled = true;
      cancelAnimationFrame(animationFrame);
    };
  }, [cameraActive, isDetecting, isFrozen, model, threshold, trackingMode, zoomScale]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const previous = dragRef.current;
    if (!previous) return;
    setTrackingMode('area');
    setPan((point) => ({ x: point.x + event.clientX - previous.x, y: point.y + event.clientY - previous.y }));
    dragRef.current = { x: event.clientX, y: event.clientY };
  };

  return (
    <main className="fixed inset-0 z-[100] h-screen w-screen overflow-hidden bg-black text-white">
      <div
        ref={containerRef}
        className="absolute inset-0 touch-none select-none overflow-hidden bg-black"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
        onWheel={(event) => setZoom((value) => Math.max(0, Math.min(9, value + (event.deltaY < 0 ? 1 : -1))))}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-cover"
          style={{ ...transformStyle, filter: cameraFilter }}
        />
        <div className="pointer-events-none absolute inset-0" style={transformStyle}>
          {detections.map((detection, index) => {
            const video = videoRef.current;
            if (!video?.videoWidth || !video.videoHeight) return null;
            const [x, y, width, height] = detection.bbox;
            const left = x / video.videoWidth * 100;
            const top = y / video.videoHeight * 100;
            const boxWidth = width / video.videoWidth * 100;
            const boxHeight = height / video.videoHeight * 100;
            return (
              <div key={`${detection.class}-${index}`} className="absolute rounded-sm border border-emerald-300/80" style={{ left: `${left}%`, top: `${top}%`, width: `${boxWidth}%`, height: `${boxHeight}%` }}>
                <span className="absolute -top-5 left-0 whitespace-nowrap bg-black/70 px-1 text-[10px] text-emerald-200">
                  {detection.class.toUpperCase()} · {(detection.score * 100).toFixed(0)}%
                </span>
              </div>
            );
          })}
        </div>

        {cameraActive ? null : (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/80 p-6 text-center">
            <p className="text-sm text-white/70">Enable camera access to start FLIR view.</p>
            {cameraError ? <p role="alert" className="max-w-lg text-sm text-rose-300">{cameraError}</p> : null}
            <button type="button" onClick={() => { void startCamera(); }} disabled={isLoadingCamera} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">
              {isLoadingCamera ? 'Opening camera...' : 'Enable camera'}
            </button>
          </div>
        )}

        {isHudVisible && cameraActive ? (
          <div className={`pointer-events-none absolute inset-0 font-mono text-xs ${dayNightMode === 'day' ? 'text-white' : 'text-emerald-300'} [text-shadow:0_1px_3px_#000]`}>
            <div className="absolute left-3 top-3 space-y-1">
              <p>{fps ? `FPS=${fps.toFixed(0)}` : 'FPS=---'}</p>
              <p>BRT={brightness.toFixed(1)}</p>
              <p>CTR={contrast.toFixed(1)}</p>
            </div>
            <div className="absolute right-3 top-3 space-y-1 text-right">
              <p>{aspectMode.toUpperCase()} · {zoom}Z</p>
              <p>{cameraMode.toUpperCase()} · {trackingMode.toUpperCase()}</p>
              <p>{isDetecting ? `THLD=${(threshold * 100).toFixed(0)}%` : 'STANDBY'}</p>
            </div>
            {isFrozen ? <p className="absolute left-1/2 top-1/3 -translate-x-1/2 text-2xl">FREEZE</p> : null}
            <div className="absolute inset-0 flex items-center justify-center">
              <div className={`relative h-40 w-40 ${aspectMode === 'wide' ? 'border border-white/40' : ''}`}>
                <span className="absolute left-1/2 top-1/2 h-px w-16 -translate-x-1/2 bg-white/80" />
                <span className="absolute left-1/2 top-1/2 h-16 w-px -translate-y-1/2 bg-white/80" />
              </div>
            </div>
            <p className="absolute bottom-3 left-3">Drag to pan · Wheel / = - zoom · F freeze · D detection · T tracking · C center · V mode · G invert · H HUD · + _ threshold</p>
            {modelError ? <p role="alert" className="absolute bottom-8 left-3 text-rose-300">{modelError}</p> : null}
          </div>
        ) : null}
      </div>
      {modelError && !isHudVisible ? <span role="alert" className="sr-only">{modelError}</span> : null}
    </main>
  );
}
