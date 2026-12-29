import type { ShareKind } from "../../api/shares";

const EVENT = "share:open";
let wanted: string | null = null;

/** Opens the share panel of a file: now when it is the open one, else as soon as it is opened. */
export function requestShare(kind: ShareKind, id: string): void {
  wanted = `${kind}:${id}`;
  // After the menu and the picker it was asked from have closed and given the focus back.
  window.setTimeout(() => window.dispatchEvent(new Event(EVENT)), 0);
}

export function onShareRequest(kind: ShareKind, id: string, open: () => void): () => void {
  const take = () => {
    if (wanted !== `${kind}:${id}`) return;
    wanted = null;
    open();
  };
  take();
  window.addEventListener(EVENT, take);
  return () => window.removeEventListener(EVENT, take);
}
