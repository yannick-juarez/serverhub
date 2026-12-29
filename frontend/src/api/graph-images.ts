const SIGNED_PREFIX = "/api/graph-photos/";
/** Sizes the server makes (longest side, in pixels): THUMB_SIZES in the backend. */
export type ImageWidth = 128 | 256 | 512 | 1024;

/** The reduced copy of an image served by a graph; other addresses (data:) stay as they are. */
export const reducedImage = (url: string, width: ImageWidth): string => url.startsWith(SIGNED_PREFIX) && !url.includes("?") ? `${url}?w=${width}` : url;
