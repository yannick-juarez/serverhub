import { createContext, useContext } from "react";
import type { MediaKind, MediaSource } from "../../api/media";

export type MediaItem = {
  source: MediaSource;
  /** Relative to the Folders root for `files`, absolute for `storage`. */
  path: string;
  name: string;
  size?: number;
};

export type MediaViewerOptions = {
  /** Called after the viewer changed files on disk (edited copy, rename, delete, archive), to refresh the page. */
  onChange?: () => void;
};

export type MediaViewerApi = {
  /** Opens the viewer on `items[index]`; arrow keys browse the rest of the list. */
  open: (items: MediaItem[], index?: number, options?: MediaViewerOptions) => void;
  close: () => void;
};

export const MediaViewerContext = createContext<MediaViewerApi | null>(null);

export function useMediaViewer(): MediaViewerApi {
  const api = useContext(MediaViewerContext);
  if (!api) throw new Error("useMediaViewer requires MediaViewerProvider.");
  return api;
}

/** Same extension lists as the server (modules/media/media.service.ts). */
const KIND_EXTENSIONS: Record<MediaKind, string[]> = {
  image: ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg", "ico"],
  video: ["mp4", "webm", "mov", "m4v", "mkv", "ogv"],
  audio: ["mp3", "wav", "ogg", "oga", "flac", "m4a", "aac", "opus"],
  pdf: ["pdf"],
  text: ["txt", "md", "json", "log", "csv", "xml", "yml", "yaml", "ini", "conf", "env", "sh", "js", "ts", "tsx", "jsx", "css", "html", "sql", "py", "go"],
};

/** Kinds each source may open: the storage tools never serve text files. */
const SOURCE_KINDS: Record<MediaSource, MediaKind[]> = {
  files: ["image", "video", "audio", "pdf", "text"],
  storage: ["image", "video", "audio", "pdf"],
};

export function getMediaKind(fileName: string): MediaKind | null {
  const dot = fileName.lastIndexOf(".");
  const extension = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : "";
  for (const [kind, extensions] of Object.entries(KIND_EXTENSIONS)) {
    if (extensions.includes(extension)) return kind as MediaKind;
  }
  return null;
}

export function canPreview(fileName: string, source: MediaSource): boolean {
  const kind = getMediaKind(fileName);
  return kind !== null && SOURCE_KINDS[source].includes(kind);
}
