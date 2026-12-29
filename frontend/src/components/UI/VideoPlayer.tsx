import MediaPlayer, { type MediaPlayerProps } from "./MediaPlayer";

type VideoPlayerProps = Omit<MediaPlayerProps, "type" | "alt">;

export default function VideoPlayer(props: VideoPlayerProps) {
    return <MediaPlayer {...props} type="video" />;
}
