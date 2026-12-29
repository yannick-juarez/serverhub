import { apiRequest } from "./http";
import { apiUrl } from "../config/api";

export type MediaSource = "files" | "storage";
export type MediaKind = "image" | "video" | "audio" | "pdf" | "text";

export interface MediaTicket {
  ticket: string;
  name: string;
  size: number;
  kind: MediaKind | null;
  modified: string;
}

/** Asks the server for a short-lived link to one file; `files` paths are relative to the Folders root, `storage` paths absolute. */
export const createMediaTicket = (source: MediaSource, path: string) =>
  apiRequest<MediaTicket>(`/media/ticket/${source}`, { method: "POST", body: { path } });

export const mediaStreamUrl = (ticket: string, download = false) =>
  apiUrl(`/media/stream?ticket=${encodeURIComponent(ticket)}${download ? "&download=1" : ""}`);

export type MediaEdit =
  | { op: "resize"; width: number }
  | { op: "crop"; x: number; y: number; width: number; height: number }
  | { op: "rotate"; degrees: 90 | -90 | 180 }
  | { op: "flip"; axis: "horizontal" | "vertical" }
  | { op: "convert"; format: "jpg" | "png" | "webp" }
  | { op: "frame"; time: number };

/** Image formats the server can edit (ImageMagick); GIF, SVG and ICO are view-only. */
export const EDITABLE_IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "bmp"];

/** Applies one edit and saves the result as a new file next to the original; the original is never changed. */
export const editMedia = (source: MediaSource, path: string, edit: MediaEdit) =>
  apiRequest<{ path: string; name: string; size: number }>(`/media/edit/${source}`, { method: "POST", body: { path, edit } });
