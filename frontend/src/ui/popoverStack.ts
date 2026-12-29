/** Open floating layers, oldest first: a click inside a newer one (a dropdown or a menu in a panel) is not "outside" the older. */
export const popoverStack: HTMLElement[] = [];

/** Adds a layer on top; call the result when it closes. */
export function pushPopover(element: HTMLElement): () => void {
  popoverStack.push(element);
  return () => {
    const index = popoverStack.indexOf(element);
    if (index >= 0) popoverStack.splice(index, 1);
  };
}
