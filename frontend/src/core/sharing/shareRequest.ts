import type { ShareKind } from "../../api/shares";

const EVENT = "share:open";
/** `publish`: the dialog that offers the file to the whole platform. */
export type SharePart = "share" | "publish";
let wanted: { file: string; part: SharePart } | null = null;

/** Opens the share panel of a file: now when it is the open one, else as soon as it is opened. */
export function requestShare(kind: ShareKind, id: string, part: SharePart = "share"): void {
  wanted = { file: `${kind}:${id}`, part };
  // After the menu and the picker it was asked from have closed and given the focus back.
  window.setTimeout(() => window.dispatchEvent(new Event(EVENT)), 0);
}

export function onShareRequest(kind: ShareKind, id: string, open: (part: SharePart) => void): () => void {
  const take = () => {
    if (wanted?.file !== `${kind}:${id}`) return;
    const { part } = wanted;
    wanted = null;
    open(part);
  };
  take();
  window.addEventListener(EVENT, take);
  return () => window.removeEventListener(EVENT, take);
}
