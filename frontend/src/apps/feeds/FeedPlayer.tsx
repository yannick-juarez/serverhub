import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Hls, { type LoaderCallbacks, type LoaderConfiguration, type LoaderContext } from 'hls.js';
import Cookies from 'js-cookie';
import { apiUrl } from '../../config/api';
import { environmentHeaders } from '../../core/environments/active';
import type { DetectionSettings } from './detection';
const DetectionOverlay = lazy(() => import('./DetectionOverlay'));

class FeedProxyLoader extends Hls.DefaultConfig.loader {
  load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
    super.load(context, config, {
      ...callbacks,
      onSuccess: (response, stats, loadedContext, networkDetails) => {
        const source = networkDetails instanceof XMLHttpRequest
          ? networkDetails.getResponseHeader('X-Feed-Source-Url')
          : null;
        callbacks.onSuccess({ ...response, url: source || loadedContext.url }, stats, loadedContext, networkDetails);
      },
    });
  }
}

export default function FeedPlayer({ url, controls, detection, detectionEnabled }: {
  url: string;
  controls: boolean;
  detection: DetectionSettings;
  detectionEnabled: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setError('');
    let player: Hls | undefined;
    let active = true;
    const isHls = new URL(url).pathname.toLowerCase().endsWith('.m3u8');
    if (isHls && (detectionEnabled || !video.canPlayType('application/vnd.apple.mpegurl'))) {
      if (!Hls.isSupported()) {
        setError(detectionEnabled
          ? 'HLS detection is not supported by this browser. Disable detection to use native playback.'
          : 'HLS playback is not supported by this browser.');
        return;
      }
      player = new Hls(detectionEnabled ? {
        loader: FeedProxyLoader,
        xhrSetup: (xhr, source) => {
          xhr.open('GET', apiUrl(`/feeds/stream?${new URLSearchParams({ url: source })}`), true);
          const token = Cookies.get('token');
          if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          for (const [name, value] of Object.entries(environmentHeaders())) xhr.setRequestHeader(name, value);
        },
      } : {});
      player.on(Hls.Events.ERROR, (_event, data) => {
        if (active && data.fatal) setError(detectionEnabled
          ? 'Unable to load this feed through the detection relay. Check the URL, provider and server network access.'
          : 'Unable to play this feed. Check the URL and provider access.');
      });
      player.loadSource(url);
      player.attachMedia(video);
    } else {
      video.src = url;
    }
    return () => {
      active = false;
      player?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [url, detectionEnabled]);

  return <div className="relative h-full min-h-0 w-full">
    <video ref={videoRef} crossOrigin={detectionEnabled ? 'anonymous' : undefined} controls={controls} autoPlay muted playsInline className="h-full w-full bg-black object-contain"
      onError={() => setError(detectionEnabled
        ? 'Unable to play this feed with detection enabled. Check cross-origin access or disable detection.'
        : 'Unable to play this feed. Check the URL and provider access.')} />
    {detectionEnabled && <Suspense fallback={null}><DetectionOverlay videoRef={videoRef} settings={detection} /></Suspense>}
    {error && <div role="alert" className="absolute inset-x-0 bottom-0 bg-black/90 p-2 text-xs text-red-300">{error}</div>}
  </div>;
}
