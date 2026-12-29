import { useEffect, useRef, useState } from "react";

type AudioWaveformProps = {
    /** Audio URL. Remote servers must allow CORS so the waveform can be decoded. */
    src: string;
    showWaveform?: boolean;
    autoPlay?: boolean;
    /** Keep the visual clock running without an audio output device. */
    cinematic?: boolean;
    onError?: (message: string | null) => void;
    /** Loop-relative playback position and duration, in seconds, on each visual frame. */
    onProgress?: (currentTime: number, duration: number) => void;
    /** Waveform width in pixels; the bar count follows it. */
    width?: number;
};

const BAR_STEP = 4;
const DEFAULT_WIDTH = 192;
const HEIGHT = 32;

function WaveformPlayer({ src, cinematic = false, showWaveform = true, autoPlay = true, width = DEFAULT_WIDTH, onError, onProgress }: AudioWaveformProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const toggleRef = useRef<() => void>(() => {});
    const onErrorRef = useRef(onError);
    const onProgressRef = useRef(onProgress);
    const widthRef = useRef(width);
    const [isPlaying, setIsPlaying] = useState(false);
    const [autoplayBlocked, setAutoplayBlocked] = useState(false);

    useEffect(() => {
        onErrorRef.current = onError;
        onProgressRef.current = onProgress;
        widthRef.current = width;
    }, [onError, onProgress, width]);

    useEffect(() => {
        const reportError = (message: string) => {
            if (onErrorRef.current) onErrorRef.current(message);
            else console.error(message);
        };
        onErrorRef.current?.(null);
        const canvas = canvasRef.current;
        const drawing = canvas?.getContext("2d");
        if (showWaveform && !drawing) {
            reportError("Audio visualization is not supported by this browser.");
            return;
        }

        const audio = new Audio();
        if (showWaveform) audio.crossOrigin = "anonymous";
        audio.preload = "auto";
        audio.loop = true;
        audio.src = src;

        const controller = new AbortController();
        let buffer: AudioBuffer | undefined;
        let frame = 0;
        let disposed = false;
        let visualPlaying = cinematic && autoPlay;
        let elapsed = 0;
        let startedAt = performance.now();

        const visualTime = () => elapsed + (visualPlaying ? (performance.now() - startedAt) / 1000 : 0);

        const playbackTime = () => {
            if (!cinematic) return audio.currentTime;
            if (visualPlaying && !audio.paused && !audio.error && audio.readyState >= 2) {
                elapsed = audio.currentTime;
                startedAt = performance.now();
            }
            return visualTime();
        };

        const draw = () => {
            const duration = Number.isFinite(audio.duration) && audio.duration > 0
                ? audio.duration : buffer?.duration ?? 0;
            const position = playbackTime();
            const time = duration > 0 ? position % duration : position;
            onProgressRef.current?.(duration > 0 ? time : 0, duration);
            const playing = cinematic ? visualPlaying : !audio.paused;
            if (drawing) {
                const barCount = Math.floor(widthRef.current / BAR_STEP);
                drawing.clearRect(0, 0, widthRef.current, HEIGHT);
                drawing.fillStyle = "rgba(255, 255, 255, 0.9)";
                const start = buffer ? Math.floor((time % buffer.duration) * buffer.sampleRate) : 0;
                const samplesPerBar = buffer ? Math.max(1, Math.floor(buffer.sampleRate * 0.1 / barCount)) : 1;
                for (let bar = 0; bar < barCount; bar += 1) {
                    let peak = 0;
                    if (playing && buffer) {
                        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
                            const samples = buffer.getChannelData(channel);
                            const from = start + bar * samplesPerBar;
                            const end = from + samplesPerBar;
                            for (let index = from; index < end; index += 1) {
                                peak = Math.max(peak, Math.abs(samples[index % samples.length]));
                            }
                        }
                    } else if (playing && cinematic) {
                        // A cinematic placeholder keeps the display alive while the MP3 loads or is unavailable.
                        const envelope = 0.25 + 0.75 * Math.abs(Math.sin(time * 2.3));
                        peak = envelope * (0.15 + 0.65 * Math.abs(Math.sin(bar * 1.7 + time * 6) * Math.cos(bar * 0.6 - time * 4)));
                    }
                    const height = Math.max(2, peak * HEIGHT);
                    drawing.fillRect(bar * BAR_STEP, (HEIGHT - height) / 2, 2, height);
                }
            }

            if (playing) frame = requestAnimationFrame(draw);
        };

        const stop = () => {
            if (cinematic) return;
            cancelAnimationFrame(frame);
            setIsPlaying(false);
            draw();
        };

        const play = async () => {
            setAutoplayBlocked(false);
            onErrorRef.current?.(null);
            try {
                await audio.play();
                if (disposed || audio.paused) return;
                setIsPlaying(true);
                if (!cinematic) {
                    cancelAnimationFrame(frame);
                    draw();
                }
            } catch (cause) {
                if (disposed) return;
                audio.pause();
                if (cause instanceof DOMException && cause.name === "NotAllowedError") {
                    setAutoplayBlocked(true);
                } else {
                    reportError(cinematic
                        ? "Audio output unavailable - visual playback active."
                        : `Unable to play audio: ${cause instanceof Error ? cause.message : String(cause)}`);
                }
            }
        };

        const fail = () => {
            audio.pause();
            reportError(cinematic
                ? "Audio output unavailable - visual playback active."
                : `Unable to play audio: ${audio.error?.message || "Check the URL, audio format, and server CORS permissions."}`);
        };

        const loadWaveform = async () => {
            try {
                const response = await fetch(src, { signal: controller.signal });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const encoded = await response.arrayBuffer();
                if (disposed) return;
                const decoder = new OfflineAudioContext(1, 1, 44100);
                const decoded = await decoder.decodeAudioData(encoded);
                if (!disposed) {
                    buffer = decoded;
                    if (cinematic && (audio.paused || audio.error)) {
                        elapsed = 0;
                        startedAt = performance.now();
                    }
                }
            } catch (cause) {
                if (disposed) return;
                reportError(cinematic
                    ? "Audio source unavailable - simulated waveform active."
                    : `Unable to load waveform: ${cause instanceof Error ? cause.message : String(cause)}`);
            }
        };

        draw();
        setIsPlaying(cinematic && autoPlay);
        toggleRef.current = () => {
            if (cinematic) {
                elapsed = playbackTime();
                visualPlaying = !visualPlaying;
                startedAt = performance.now();
                setIsPlaying(visualPlaying);
                cancelAnimationFrame(frame);
                draw();
                if (!visualPlaying) {
                    audio.pause();
                    return;
                }
            } else if (!audio.paused) {
                audio.pause();
                return;
            }
            void play();
        };
        audio.addEventListener("pause", stop);
        audio.addEventListener("ended", stop);
        audio.addEventListener("error", fail);
        if (showWaveform) void loadWaveform();
        if (autoPlay) void play();

        return () => {
            disposed = true;
            controller.abort();
            toggleRef.current = () => {};
            audio.removeEventListener("pause", stop);
            audio.removeEventListener("ended", stop);
            audio.removeEventListener("error", fail);
            audio.pause();
            audio.removeAttribute("src");
            audio.load();
            cancelAnimationFrame(frame);
        };
    }, [src, cinematic, showWaveform, autoPlay]);

    return (
        <div className="flex flex-col items-center justify-center gap-1" style={{ width }}>
            <button
                type="button"
                aria-label={isPlaying ? "Pause audio" : "Play audio"}
                title={isPlaying ? "Pause audio" : "Play audio"}
                onClick={() => toggleRef.current()}
                className="flex min-h-16 w-full cursor-pointer items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
                {showWaveform
                    ? <canvas ref={canvasRef} width={width} height={HEIGHT} aria-hidden="true" />
                    : <span className="text-xs uppercase">{isPlaying ? "Pause audio" : "Play audio"}</span>}
            </button>
            {autoplayBlocked && <span role="status" className="sr-only">Autoplay blocked. Click the audio player to play.</span>}
        </div>
    );
}

export default function AudioWaveform(props: AudioWaveformProps) {
    return <WaveformPlayer key={props.src} {...props} />;
}
