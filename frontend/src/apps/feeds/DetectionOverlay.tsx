import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type * as cocoSsd from '@tensorflow-models/coco-ssd';
import type { DetectionSettings } from './detection';
import { getModelStatuses, loadDetectionModel, subscribeModelStatuses } from './detectionModels';

export default function DetectionOverlay({ videoRef, settings }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  settings: DetectionSettings;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [status, setStatus] = useState('Loading detection model…');
  const modelStatus = useSyncExternalStore(subscribeModelStatuses, getModelStatuses)[settings.model];

  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    let detector: cocoSsd.ObjectDetection | undefined;
    let detecting = false;
    let lastDetection = 0;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const video = videoRef.current;
    if (!canvas || !context || !video) {
      setStatus('Detection is unavailable for this video.');
      return;
    }

    setStatus('Loading detection model…');
    const start = async () => {
      try {
        const loaded = await loadDetectionModel(settings.model);
        if (cancelled) {
          loaded.dispose();
          return;
        }
        detector = loaded;
        setStatus('');
        const loop = async () => {
          if (cancelled) return;
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight && performance.now() - lastDetection >= 120) {
            lastDetection = performance.now();
            detecting = true;
            try {
              const predictions = await loaded.detect(video, 20, settingsRef.current.threshold);
              if (!cancelled) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                context.lineWidth = 3;
                context.font = '16px system-ui, sans-serif';
                context.strokeStyle = '#22c55e';
                const { threshold, classes } = settingsRef.current;
                for (const prediction of predictions) {
                  if (prediction.score < threshold || !classes.includes(prediction.class)) continue;
                  const [x, y, width, height] = prediction.bbox;
                  const label = `${prediction.class} ${(prediction.score * 100).toFixed(0)}%`;
                  const labelY = Math.max(0, y - 22);
                  context.strokeRect(x, y, width, height);
                  context.fillStyle = 'rgba(0,0,0,0.7)';
                  context.fillRect(x, labelY, context.measureText(label).width + 12, 22);
                  context.fillStyle = '#fff';
                  context.fillText(label, x + 6, labelY + 16);
                }
              }
            } finally {
              detecting = false;
              if (cancelled) loaded.dispose();
            }
          }
          if (!cancelled) frame = requestAnimationFrame(() => { void loop().catch(fail); });
        };
        frame = requestAnimationFrame(() => { void loop().catch(fail); });
      } catch (error) {
        if (!cancelled) {
          console.error('Unable to load feed detection model:', error);
          setStatus(`Unable to load the detection model: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
      }
    };
    const fail = (error: unknown) => {
      if (cancelled) return;
      console.error('Feed detection failed:', error);
      setStatus(error instanceof DOMException && error.name === 'SecurityError'
        ? 'Detection cannot access this video. The source must allow cross-origin access.'
        : `Detection failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    };
    void start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (!detecting) detector?.dispose();
    };
  }, [settings.model, videoRef]);

  return <>
    <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
    {status && <div role="status" className="absolute bottom-2 left-2 right-2 rounded bg-black/85 px-2 py-1 text-xs text-slate-200">
      {status === 'Loading detection model…' && modelStatus.phase === 'downloading'
        ? `Downloading detection model… ${Math.round((modelStatus.progress ?? 0) * 100)}%`
        : status === 'Loading detection model…' && modelStatus.phase === 'saving' ? 'Saving detection model…' : status}
    </div>}
  </>;
}
