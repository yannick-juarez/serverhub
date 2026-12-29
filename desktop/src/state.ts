import { app, screen, type Rectangle } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

/** What the app remembers between two launches. */
export type State = { bounds?: Rectangle; maximized?: boolean; lastPath?: string; zoomLevel?: number };

const file = () => path.join(app.getPath('userData'), 'state.json');

export function readState(): State {
  try {
    const state = JSON.parse(fs.readFileSync(file(), 'utf8')) as State;
    return state && typeof state === 'object' ? state : {};
  } catch {
    return {}; // first launch, or unreadable: start fresh
  }
}

export function writeState(state: State): void {
  try {
    // Written aside then renamed: a crash never leaves half a file.
    fs.writeFileSync(`${file()}.tmp`, JSON.stringify(state));
    fs.renameSync(`${file()}.tmp`, file());
  } catch (error) {
    console.error('Unable to save the window state', error);
  }
}

/** Saved bounds, unless the screen they were on is gone. */
export function visibleBounds(bounds: Rectangle | undefined): Partial<Rectangle> {
  if (!bounds) return {};
  const { workArea } = screen.getDisplayMatching(bounds);
  const reachable = bounds.x < workArea.x + workArea.width - 80 && bounds.x + bounds.width > workArea.x + 80
    && bounds.y >= workArea.y - 10 && bounds.y < workArea.y + workArea.height - 40;
  return reachable ? bounds : { width: bounds.width, height: bounds.height };
}
