import { JSX } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import AudioWaveform from "./UI/AudioWaveform";
import VideoPlayer from "./UI/VideoPlayer";
import ImagePlayer from "./UI/ImagePlayer";
import MediaPlayer from "./UI/MediaPlayer";
import PanelFooter from "./UI/PanelFooter";

type Intent = 'primary' | 'warning' | 'success' | 'danger' | 'disabled' | 'info' | 'blue' | 'secondary';
type Content = { text: string, intent?: Intent, loading?: boolean, status?: Intent };
type Element = { label: Content, value?: Content };

export type AudioAvatar = { src: string; alt: string };
export type AudioText = { text: string | string[]; label?: string; lang?: string };
export type AudioPlayerProps = {
    src?: string;
    title?: string | Element;
    subtitle?: string | Element;
    avatars?: readonly [AudioAvatar] | readonly [AudioAvatar, AudioAvatar];
    /** Requires src. Hidden by default; playback controls remain available. */
    showWaveform?: boolean;
    transcription?: string | string[] | AudioText;
    translation?: string | string[] | AudioText;
    autoPlay?: boolean;
    cinematic?: boolean;
    /** Omitted by default. Pass an empty string to hide it explicitly. */
    footer?: string;
    onError?: (message: string | null) => void;
    onProgress?: (currentTime: number, duration: number) => void;
};

const intentTextStyles: Record<Intent, string> = {
    primary: 'text-white',
    warning: 'text-yellow-300',
    success: 'text-green-500',
    danger: 'text-red-500',
    disabled: 'text-gray-500',
    info: 'text-white',
    blue: 'text-blue-500',
    secondary: 'text-white/60',
}

const intentBackgroundStyles: Record<Intent, string> = {
    primary: 'bg-white',
    warning: 'bg-yellow-400',
    success: 'bg-green-500',
    danger: 'bg-red-600',
    disabled: 'bg-gray-500/70',
    info: 'bg-white',
    blue: 'bg-blue-600',
    secondary: 'bg-black/60',
}

const intentTextShadowStyles: Record<Intent, string> = {
    primary: '0 0 3px rgb(245, 245, 255)',
    warning: '0 0 20px rgb(255, 255, 150)',
    success: '0 0 10px green',
    danger: '0 0 10px pink',
    disabled: '0 0 2px white',
    info: '0 0 3px white',
    blue: '0 0 2px white',
    secondary: '0 0 2px gray',
}

const intentShadowStyles: Record<Intent, string> = {
    primary: '0 0 5px white',
    warning: '0 0 10px yellow',
    success: '0 0 10px green',
    danger: '0 0 10px pink',
    disabled: '0 0 5px white',
    info: '0 0 5px white',
    blue: '0 0 5px white',
    secondary: '0 0 5px white',
}

const Subtitle = ({ content }: { content: Element }) => {
    return (
        <div className="flex flex-row bg-black gap-2 text-xs uppercase">
            <div className={`bg-white/90 text-black px-2 ${!content.value ? 'w-full' : ''}`} style={{ textShadow: intentTextShadowStyles[content.label.intent || 'info'] }}>{content.label.text}</div>
            {content.value && (<div className={intentTextStyles[content.value.intent || 'info'] + ' pr-5'} style={{ textShadow: intentTextShadowStyles[content.value.intent || 'info'] }}>{content.value.text}</div>)}
        </div>
    );
}

const Title = ({ content }: { content: Element }) => {
    return (
        <div className={`uppercase px-2 py-1 bg-black/90 flex flex-row items-center pr-5 ${intentTextStyles[content.label.intent || 'info']}`}>
            {content.label.status && (<span className={`h-2 w-2 ${intentBackgroundStyles[content.label.status]} rounded-full mr-2`} style={{ boxShadow: intentShadowStyles[content.label.status] }}></span>)}
            <span style={{ textShadow: intentTextShadowStyles[content.label.intent || 'info'] }}>{content.label.text}</span>
            {content.label.loading && <LoadingDots />}
        </div>
    );
}

const Text = ({ element }: { element: Element }) => {
    return (
        <div className={`px-2 pr-5 ${intentTextStyles[element.label.intent || 'info']} flex flex-row gap-4 text-sm`}>
            <div className="flex flex-row items-center">
                {element.label.status && (<span className={`h-1.5 w-1.5 ${intentBackgroundStyles[element.label.status]} rounded-full mr-2`} style={{ boxShadow: intentShadowStyles[element.label.status] }}></span>)}
                <span style={{ textShadow: intentTextShadowStyles[element.label.intent || 'info'] }} className="text-sm">{element.label.text}</span>
                {element.label.loading && <LoadingDots />}
            </div>
            {element.value && <div className={`${intentTextStyles[element.value.intent || 'info']} text-sm`} style={{ textShadow: intentTextShadowStyles[element.value.intent || 'info'] }}>{element.value.text}</div>}
        </div>
    );
}

const VStack = ({ children }: { children: React.ReactNode }) => {
    return (
        <div className="flex flex-col gap-1 bg-black/30 backdrop-blur-sm py-2">
            {children}
        </div>
    );
}

const ProgressBar = ({ progress, label }: { progress: number, label: string }) => {
    return (
        <div className="my-1 mx-2 py-1 rounded-sm ring-1 ring-white/50 relative min-w-64">
            <div className="absolute text-white text-center w-full" style={{textShadow: '0 0 5px white'}}>{progress + ' % ' + label}</div>
            <div className="bg-red-600 h-5" style={{ width: `${progress}%` }}></div>
        </div>
    );
}

const InlineAlert = ({ content }: { content: Content }) => {

    const intentTextShadowStyles: Record<Intent, string> = {
        primary: '0 0 2px black',
        warning: '0 0 2px black',
        success: '0 0 2px black',
        danger: '0 0 2px pink',
        disabled: '0 0 2px white',
        info: '0 0 2px black',
        blue: '0 0 2px white',
        secondary: '0 0 2px white',
    }

    return (
        <div className={`${intentBackgroundStyles[content.intent || 'danger']} rounded-sm px-2 mx-2 text-white`} style={{ textShadow: intentTextShadowStyles[content.intent || 'danger'] }}>[ ! ]  {content.text}</div>
    );
}

const InlineTag = ({ content }: { content: Content }) => {

    const intentTextShadowStyles: Record<Intent, string> = {
        primary: '0 0 2px black',
        warning: '0 0 2px black',
        success: '0 0 2px gray',
        danger: '0 0 5px white',
        disabled: '0 0 5px white',
        info: '0 0 2px black',
        blue: '0 0 5px white',
        secondary: '0 0 5px white',
    }

    const intentTextStyles: Record<Intent, string> = {
        primary: 'text-black',
        warning: 'text-black',
        success: 'text-black',
        danger: 'text-white',
        disabled: 'text-white',
        info: 'text-black',
        blue: 'text-white',
        secondary: 'text-white',
    }

    return (
        <div className={`inline-block ${intentBackgroundStyles[content.intent || 'info']} rounded-xs px-2 ${intentTextStyles[content.intent || 'info']} text-lg pr-3`} style={{ textShadow: intentTextShadowStyles[content.intent || 'info'] }}>{content.text}</div>
    );
}

const Tag = ({ content, footer = 'CONTENT ID: [CONCLUSION]\nASSIGNMENT [3]' }: { content: Content, footer?: string }) => {

    const intentTextShadowStyles: Record<Intent, string> = {
        primary: '0 0 2px gray',
        warning: '0 0 2px gray',
        success: '0 0 2px gray',
        danger: '0 0 5px white',
        disabled: '0 0 5px white',
        info: '0 0 2px gray',
        blue: '0 0 5px white',
        secondary: '0 0 5px white',
    }

    const intentTextStyles: Record<Intent, string> = {
        primary: 'text-black',
        warning: 'text-black',
        success: 'text-black',
        danger: 'text-white',
        disabled: 'text-white',
        info: 'text-black',
        blue: 'text-white',
        secondary: 'text-white',
    }

    return (
        <div>
            <div className={`inline-block ${intentBackgroundStyles[content.intent || 'info']} rounded-xs px-2 ${intentTextStyles[content.intent || 'info']} text-lg pr-3`} style={{ textShadow: intentTextShadowStyles[content.intent || 'info'] }}>{content.text}</div>
            {footer && (
                <div className="text-white text-[10px] pt-1 line-height" style={{ lineHeight: 1.5 }}>
                    {footer.split('\n').map((line, i) => (
                    <span key={i}>
                        {line}
                        <br />
                    </span>
                    ))}
                </div>
            )}
        </div>
    );
}

const LoadingDots = () => {
    const [step, setStep] = useState(0);

    useEffect(() => {
        const interval = setInterval(() => setStep(s => (s + 1) % 3), 200);
        return () => clearInterval(interval);
    }, []);

    return (
        <span className="inline-flex gap-0 align-middle" aria-label="Loading">
            <span className={step === 0 || step > 0 ? "opacity-100" : "opacity-0"}>.</span>
            <span className={step === 1 || step > 1 ? "opacity-100" : "opacity-0"}>.</span>
            <span className={step === 2 ? "opacity-100" : "opacity-0"}>.</span>
        </span>
    );
}

const Panel = ({ title, subtitle, content, footer }: { title?: Element, subtitle?: Element, content?: JSX.Element, footer?: string }) => {
    return (
        <div className="inline-block">
            <div className="rounded ring-2 ring-white/50 overflow-hidden m-2">
            {title && <Title content={title} />}
            {subtitle && <Subtitle content={subtitle} />}
            {content ? content : <div className="bg-black/80 h-2.5"></div>}
            </div>
            <PanelFooter footer={footer} />
        </div>
    );
}

const AUDIO_LAYOUTS: Record<number, { panel: number; waveform: number }> = {
    0: { panel: 280, waveform: 264 },
    1: { panel: 320, waveform: 232 },
    2: { panel: 380, waveform: 192 },
};

function AudioPanel({
    src, title, subtitle, avatars, showWaveform = false, transcription, translation,
    autoPlay = false, cinematic = false, footer = "", onError, onProgress,
}: AudioPlayerProps) {
    const transcriptionRef = useRef<HTMLDivElement>(null);
    const translationRef = useRef<HTMLDivElement>(null);
    const [error, setError] = useState<string | null>(null);

    const reportError = useCallback((message: string | null) => {
        setError(message);
        onError?.(message);
    }, [onError]);

    const syncText = useCallback((currentTime: number, duration: number) => {
        onProgress?.(currentTime, duration);
        if (error || duration <= 0) return;
        for (const line of [transcriptionRef.current, translationRef.current]) {
            const copy = line?.firstElementChild;
            if (line && copy) {
                const width = copy instanceof HTMLElement ? copy.offsetWidth : 0;
                line.scrollLeft = duration > 0 && width > line.clientWidth
                    ? (currentTime / duration) * width
                    : 0;
            }
        }
    }, [error, onProgress]);

    useEffect(() => {
        if (src && !error) return;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let frame = 0;
        let previousTime: number | null = null;
        const offsets = [transcriptionRef.current?.scrollLeft ?? 0, translationRef.current?.scrollLeft ?? 0];
        const scroll = (time: number) => {
            const elapsed = previousTime === null ? 0 : Math.min(time - previousTime, 100);
            previousTime = time;
            for (const [index, line] of [transcriptionRef.current, translationRef.current].entries()) {
                const copy = line?.firstElementChild;
                if (!line || !(copy instanceof HTMLElement)) continue;
                const width = copy.offsetWidth;
                offsets[index] = width > 0 ? (offsets[index] + elapsed * 0.04) % width : 0;
                line.scrollLeft = !reducedMotion.matches && width > line.clientWidth
                    ? offsets[index]
                    : 0;
            }
            frame = requestAnimationFrame(scroll);
        };
        frame = requestAnimationFrame(scroll);
        return () => cancelAnimationFrame(frame);
    }, [src, error, transcription, translation]);

    // Fewer avatars: the panel narrows while the waveform takes the freed space.
    const avatarCount = avatars?.length ?? 0;
    const layout = !src ? AUDIO_LAYOUTS[2] : AUDIO_LAYOUTS[avatarCount];

    return (
        <Panel
            title={typeof title === "string" ? { label: { text: title } } : title}
            subtitle={typeof subtitle === "string" ? { label: { text: subtitle } } : subtitle}
            footer={footer}
            content={
                <div className="max-w-full bg-black/30 backdrop-blur-sm" style={{ width: layout.panel }}>
                    {(src || avatars) && (
                        <div className="flex items-center justify-center gap-1">
                            {avatars?.[0] && <img src={avatars[0].src} alt={avatars[0].alt} className="h-20 w-20 shrink-0 object-cover" />}
                            {src && (
                                <AudioWaveform
                                    src={src}
                                    showWaveform={showWaveform}
                                    autoPlay={autoPlay}
                                    cinematic={cinematic}
                                    onError={reportError}
                                    onProgress={syncText}
                                    width={layout.waveform}
                                />
                            )}
                            {avatars?.[1] && <img src={avatars[1].src} alt={avatars[1].alt} className="h-20 w-20 shrink-0 object-cover" />}
                        </div>
                    )}
                    {error && <div role="status" className="bg-black/90 px-3 py-1 text-xs uppercase text-yellow-300">{error}</div>}
                    {([
                        { value: transcription, ref: transcriptionRef, label: "Transcription" },
                        { value: translation, ref: translationRef, label: "Translation" },
                    ]).map(({ value, ref, label }) => {
                        const line = typeof value === "string" || Array.isArray(value) ? { text: value } : value;
                        if (!line) return null;
                        const text = Array.isArray(line.text) ? line.text.join("   ") : line.text;
                        if (!text) return null;
                        return (
                            <div key={label}>
                                <div className="bg-white/10 px-2 py-0.5 text-xs uppercase text-white/60">{line.label ?? label}</div>
                                <div
                                    ref={ref}
                                    lang={line.lang}
                                    aria-label={label}
                                    className="overflow-hidden whitespace-pre bg-black/80 py-1 text-sm text-white"
                                >
                                    <span className="inline-block min-w-full pl-2 pr-8">{text}</span>
                                    <span className="inline-block min-w-full pl-2 pr-8" aria-hidden="true">{text}</span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            }
        />
    );
}

/**
 * Optional parts are omitted, including playback when src is absent.
 * Text is supplied by the caller, not generated from the audio.
 * String arrays are joined with three visible spaces between entries.
 * Overflowing text scrolls automatically without audio or when playback reports an error.
 * @example <AudioPlayer src="/samples/audio/voice.mp3" title="INTERCEPT" showWaveform transcription="Signal received." />
 */
const AudioPlayer = (props: AudioPlayerProps) => <AudioPanel key={props.src} {...props} />;

// Full class names so Tailwind can detect them.
const NODE_COLORS = {
    white: "bg-white",
    "red-500": "bg-red-500",
    "yellow-500": "bg-yellow-500",
    "blue-500": "bg-blue-500",
} as const;

type NodeCircleProps = {
    color?: keyof typeof NODE_COLORS;
    dashed?: boolean;
};

const NodeCircle = ({ color = "white", dashed = false }: NodeCircleProps) => {
    return (
        <div className={`rounded-full p-2 ${dashed ? "outline-dashed outline-2 outline-white/50" : "ring-2 ring-white/50"}`}>
            <div className={`${NODE_COLORS[color]} h-3 w-3 rounded-full`}></div>
        </div>
    );
}

export { Subtitle, Title, Text, VStack, ProgressBar, InlineAlert, InlineTag, Tag, LoadingDots, AudioWaveform, AudioPlayer, VideoPlayer, ImagePlayer, MediaPlayer, Panel, NodeCircle };