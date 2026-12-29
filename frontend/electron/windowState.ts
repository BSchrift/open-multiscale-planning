// The main window's size and place, kept in the data folder as the capture shortcut is, so each launch opens it where it
// was left. A window whose display has gone, such as an unplugged second one, keeps its size and opens on the main display.

import { readFileSync, writeFileSync } from 'node:fs';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  /** As it is out of full screen. */
  bounds: Rect;
  fullScreen: boolean;
}

/** What a window opens with. Without x and y, macOS centres it on the main display. */
export type Opening = { width: number; height: number; x?: number; y?: number; fullScreen: boolean };

/** How much of the window's top strip has to be on a display for it to be dragged from there. */
const GRIP = { width: 120, height: 24 };

const isRect = (r: unknown): r is Rect => typeof r === 'object' && r !== null && ['x', 'y', 'width', 'height'].every((k) => Number.isSafeInteger((r as Record<string, unknown>)[k]));

export function readWindowState(file: string): WindowState | null {
  try {
    const { bounds, fullScreen } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    return isRect(bounds) && typeof fullScreen === 'boolean' ? { bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, fullScreen } : null;
  } catch {
    return null;
  }
}

export const writeWindowState = (file: string, state: WindowState): void => writeFileSync(file, JSON.stringify(state));

/** How a window opens: as it was kept, no larger than its display's free area nor smaller than the window may be. */
export function opening(kept: WindowState | null, usual: { width: number; height: number }, least: { width: number; height: number }, areas: readonly Rect[]): Opening {
  if (!kept) return { ...usual, fullScreen: false };
  const { x, y } = kept.bounds;
  const overlap = (from: number, size: number, start: number, length: number) => Math.min(from + size, start + length) - Math.max(from, start);
  const on = areas.find((a) => overlap(x, kept.bounds.width, a.x, a.width) >= GRIP.width && overlap(y, GRIP.height, a.y, a.height) >= GRIP.height);
  const area = on ?? areas[0];
  const fit = (size: number, room: number | undefined, min: number) => Math.max(min, Math.min(size, room ?? size));
  const width = fit(kept.bounds.width, area?.width, least.width);
  const height = fit(kept.bounds.height, area?.height, least.height);
  return { width, height, ...(on ? { x, y } : {}), fullScreen: kept.fullScreen };
}
