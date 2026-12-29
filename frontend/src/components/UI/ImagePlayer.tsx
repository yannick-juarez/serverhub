import MediaPlayer, { type MediaPlayerProps } from "./MediaPlayer";

type ImagePlayerProps = Omit<MediaPlayerProps, "type"> & { alt: string };

export default function ImagePlayer(props: ImagePlayerProps) {
    return <MediaPlayer {...props} type="image" />;
}
