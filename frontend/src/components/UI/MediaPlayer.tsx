import { useEffect, useRef, useState, type ReactNode } from "react";
import PanelFooter from "./PanelFooter";

export type MediaType = "video" | "image";

export type MediaPlayerProps = {
    src: string;
    /** Inferred from the file extension when omitted (defaults to video). */
    type?: MediaType;
    /** Image description; ignored for videos. */
    alt?: string;
    footer?: string;
};

const IMAGE_EXTENSION = /\.(avif|gif|jpe?g|png|svg|webp)(\?.*)?$/i;

const frameClassName = "relative block w-full bg-black/30 p-[8px] backdrop-blur-sm";

function MediaFrame({ children }: { children: ReactNode }) {
    return (
        <>
            <span aria-hidden="true" className="pointer-events-none absolute left-0 top-0 h-2 w-2 border-l border-t border-white/70" />
            <span aria-hidden="true" className="pointer-events-none absolute right-0 top-0 h-2 w-2 border-r border-t border-white/70" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-0 left-0 h-2 w-2 border-b border-l border-white/70" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 h-2 w-2 border-b border-r border-white/70" />
            <div className="border border-white/20 p-[4px]">{children}</div>
        </>
    );
}

function VideoMedia({ src, onError }: { src: string; onError: (message: string | null) => void }) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [isPlaying, setIsPlaying] = useState(false);

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        let disposed = false;

        void video.play().catch((cause: unknown) => {
            if (disposed) return;
            onError(cause instanceof DOMException && cause.name === "NotAllowedError"
                ? "Autoplay blocked - click the video to play."
                : "Video playback unavailable - click to retry.");
        });

        return () => {
            disposed = true;
            video.pause();
        };
    }, [onError]);

    const togglePlayback = async () => {
        const video = videoRef.current;
        if (!video) return;
        if (!video.paused) {
            video.pause();
            return;
        }
        onError(null);
        try {
            await video.play();
        } catch {
            onError("Video playback unavailable - check the video source.");
        }
    };

    return (
        <button
            type="button"
            aria-label={isPlaying ? "Pause video" : "Play video"}
            onClick={() => { void togglePlayback(); }}
            className={`${frameClassName} cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-white`}
        >
            <MediaFrame>
                <video
                    ref={videoRef}
                    src={src}
                    autoPlay
                    muted
                    loop
                    playsInline
                    className="block h-auto w-full bg-black"
                    onPlay={() => {
                        setIsPlaying(true);
                        onError(null);
                    }}
                    onPause={() => setIsPlaying(false)}
                    onEnded={() => setIsPlaying(false)}
                    onError={() => {
                        setIsPlaying(false);
                        onError("Video source unavailable or unsupported.");
                    }}
                />
            </MediaFrame>
        </button>
    );
}

function ImageMedia({ src, alt, onError }: { src: string; alt: string; onError: (message: string | null) => void }) {
    return (
        <figure className={frameClassName}>
            <MediaFrame>
                <img
                    src={src}
                    alt={alt}
                    className="block h-auto w-full bg-black"
                    onLoad={() => onError(null)}
                    onError={() => onError("Image source unavailable or unsupported.")}
                />
            </MediaFrame>
        </figure>
    );
}

function Player({ src, type, alt = "", footer }: MediaPlayerProps) {
    const [error, setError] = useState<string | null>(null);
    const mediaType = type ?? (IMAGE_EXTENSION.test(src) ? "image" : "video");

    return (
        <div className="w-[504px] max-w-full">
            {mediaType === "image"
                ? <ImageMedia src={src} alt={alt} onError={setError} />
                : <VideoMedia src={src} onError={setError} />}
            {error && (
                <div role="status" className="mt-2 bg-black/90 px-3 py-1 text-xs uppercase text-yellow-300">
                    {error}
                </div>
            )}
            <PanelFooter footer={footer} />
        </div>
    );
}

/**
 * Framed media viewer for videos and images.
 * @example <MediaPlayer src="/samples/images/plane.jpg" alt="Aircraft" />
 */
export default function MediaPlayer(props: MediaPlayerProps) {
    return <Player key={props.src} {...props} />;
}
