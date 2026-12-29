# ServerHub

## Golden rules

### Always scroll with the UI library's `ScrollArea`

Everything that scrolls in the frontend uses `frontend/src/ui/ScrollArea.tsx` (demo in `/ui-library`).

- Never write `overflow-auto`, `overflow-scroll` or their `-x` / `-y` variants in an app, and never import
  `smooth-scrollbar-react`.
- Give it a `label`, put the size on `className` (`max-h-*`, `flex-1`) and the padding or layout on `contentClassName`.
- In a `PanelWindow`, use `bodyClassName="flex min-h-0 flex-1 flex-col"` with the `ScrollArea` inside.
- Large or dense content, or `position: sticky` inside: `inertia={false}` (native scrolling, same look).
- To bring an item into view, call `revealInScrollArea` from `ui/scrollArea.ts`, not `scrollIntoView`.
- If `ScrollArea` lacks something, extend it rather than working around it.
- Only exceptions: elements that scroll by themselves (`textarea`, Monaco, Handsontable).

Older code does not follow this everywhere yet: convert the scrolling parts you touch.
