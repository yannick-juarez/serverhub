import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { RiFullscreenExitFill, RiFullscreenFill } from 'react-icons/ri';
import type { DetectionSettings } from './detection';
const DetectionOverlay = lazy(() => import('./DetectionOverlay'));

type CameraMode = 'tv' | 'whiteout' | 'blackout';
type AspectMode = 'wide' | 'narrow';
type PermissionStatus = 'prompt' | 'granted' | 'denied';

const isTypingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
};

/**
 * The local webcam as a feed source: live preview with coco-ssd object detection,
 * image modes and a fullscreen HUD. Fills its container (single player or multiplex tile).
 */
const CameraView = ({ deviceId, detection, detectionEnabled, onUnavailable }: {
  deviceId?: string;
  detection: DetectionSettings;
  detectionEnabled: boolean;
  onUnavailable: () => void;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(false);
  const requestIdRef = useRef(0);

  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [permissionState, setPermissionState] = useState<PermissionStatus>('prompt');

  const [cameraMode, setCameraMode] = useState<CameraMode>('tv');
  const [brightness, setBrightness] = useState(1);
  const [contrast, setContrast] = useState(1);
  const [isHUDVisible, setIsHUDVisible] = useState(true);
  const [aspectMode, setAspectMode] = useState<AspectMode>('wide');

  const filter = (() => {
    if (cameraMode === 'whiteout') return `grayscale(1) contrast(${contrast}) invert(0) brightness(${brightness})`;
    if (cameraMode === 'blackout') return `grayscale(1) contrast(${contrast}) invert(1) brightness(${brightness})`;
    return `brightness(${brightness})`;
  })();
  const scale = aspectMode === 'narrow' ? 3 : 1;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'f' || e.key === 'F') setIsFullscreen((prev) => !prev);
      if (e.key === 'Escape') setIsFullscreen(false);

      if (e.key === 't' || e.key === 'T') {
        setCameraMode((prev) => (prev === 'tv' ? 'whiteout' : prev === 'whiteout' ? 'blackout' : 'tv'));
      }

      if (e.key === '{') setBrightness((prev) => Math.max(0, prev - 0.1));
      else if (e.key === '}') setBrightness((prev) => Math.min(3, prev + 0.1));

      if (e.key === '[') setContrast((prev) => Math.max(0, prev - 0.1));
      else if (e.key === ']') setContrast((prev) => Math.min(3, prev + 0.1));

      if (e.key === 'h' || e.key === 'H') setIsHUDVisible((prev) => !prev);

      if (e.key === 'v' || e.key === 'V') setAspectMode((prev) => (prev === 'wide' ? 'narrow' : 'wide'));
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const startWebcam = useCallback(async (selectedDeviceId?: string) => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError('');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true,
        audio: false,
      });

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
      setIsLoading(false);
      setPermissionState('granted');
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      console.error('Error accessing webcam:', err);
      let errorMessage = 'Unable to access webcam. Please ensure you have granted camera permissions.';

      if (err instanceof DOMException) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          errorMessage = 'Camera access denied. Please grant permission to use the camera.';
          setPermissionState('denied');
        } else if (err.name === 'NotFoundError') {
          errorMessage = 'No camera found on your device.';
          onUnavailable();
        } else {
          errorMessage = 'Unable to access webcam. Please check your camera settings.';
        }
      }

      setError(errorMessage);
      setIsLoading(false);
    }
  }, [onUnavailable]);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    const requestId = requestIdRef;
    const initCamera = async () => {
      try {
        const permission = await navigator.permissions.query({ name: 'camera' as PermissionName });
        if (cancelled) return;
        setPermissionState(permission.state);
        if (permission.state === 'granted') void startWebcam(deviceId);
        else setIsLoading(false);
      } catch (error) {
        if (!cancelled) {
          console.warn('Unable to query camera permissions:', error);
          setPermissionState('prompt');
          setIsLoading(false);
        }
      }
    };

    void initCamera();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      requestId.current++;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [deviceId, startWebcam]);

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 overflow-hidden bg-black'
          : 'relative h-full min-h-0 w-full overflow-hidden bg-black'
      }
    >
      {/* Video + detection overlay share the same box so boxes stay aligned when zoomed. */}
      <div className="absolute inset-0" style={{ transform: `scale(${scale})` }}>
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="h-full w-full object-contain"
          onDoubleClick={() => setIsFullscreen((prev) => !prev)}
          style={{ filter }}
        />
        {detectionEnabled && permissionState === 'granted' && !isLoading && <Suspense fallback={null}>
          <DetectionOverlay videoRef={videoRef} settings={detection} />
        </Suspense>}
      </div>

      {/* Permission / status */}
      {(isLoading || permissionState !== 'granted' || error) && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-4 text-center">
          {isLoading && <p className="text-sm text-gray-400">Loading camera…</p>}
          {!isLoading && permissionState !== 'granted' && (
            <>
              <button
                onClick={() => void startWebcam(deviceId)}
                className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
              >
                {permissionState === 'denied' ? 'Request Camera Access Again' : 'Enable Camera'}
              </button>
              {permissionState === 'denied' && (
                <p className="text-xs text-gray-400">
                  If the button doesn't work, enable camera permissions in your browser settings.
                </p>
              )}
            </>
          )}
          {error && (
            <div className="rounded border border-red-500 bg-red-500/20 px-3 py-2">
              <p className="text-xs text-red-200">{error}</p>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => setIsFullscreen((prev) => !prev)}
        title="Toggle fullscreen (F)"
        className="absolute right-3 top-3 z-30 text-2xl text-white opacity-70 transition-opacity hover:opacity-100"
      >
        {isFullscreen ? <RiFullscreenExitFill /> : <RiFullscreenFill />}
      </button>

      {/* HUD (fullscreen only) */}
      {isHUDVisible && isFullscreen && (
        <div className="pointer-events-none z-20">
          <div className="absolute bottom-6 left-6 flex flex-col gap-1 rounded-lg bg-black/50 px-4 py-2 text-sm text-white backdrop-blur">
            <div>Mode: {cameraMode}</div>
            <div>Brightness: {brightness.toFixed(1)} · Contrast: {contrast.toFixed(1)}</div>
            <div>Double-click video or press 'F' to toggle fullscreen. 'H' hides the HUD.</div>
            <div>'T' changes camera mode, 'V' zoom. '{'{'}' / '{'}'}' brightness, '[' / ']' contrast.</div>
          </div>
          {aspectMode === 'wide' && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="relative h-1/4 w-1/4">
                <div className="absolute left-0 top-0 h-8 w-8 border-l-2 border-t-2 border-white/60" />
                <div className="absolute right-0 top-0 h-8 w-8 border-r-2 border-t-2 border-white/60" />
                <div className="absolute bottom-0 left-0 h-8 w-8 border-b-2 border-l-2 border-white/60" />
                <div className="absolute bottom-0 right-0 h-8 w-8 border-b-2 border-r-2 border-white/60" />
              </div>
            </div>
          )}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="relative h-52 w-52">
              <div className="absolute left-0 top-1/2 h-1 w-20 -translate-y-1/2 border border-black/50 bg-white/60" />
              <div className="absolute left-1/2 top-0 h-20 w-1 -translate-x-1/2 border border-black/50 bg-white/60" />
              <div className="absolute right-0 top-1/2 h-1 w-20 -translate-y-1/2 border border-black/50 bg-white/60" />
              <div className="absolute bottom-0 left-1/2 h-20 w-1 -translate-x-1/2 border border-black/50 bg-white/60" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CameraView;
