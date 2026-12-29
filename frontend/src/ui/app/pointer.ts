// Whether this window is worked with a mouse and a keyboard: every desktop layout, and the phone layout too in a window
// narrowed or zoomed on a computer. Keys and right-clicks go by it, not by the layout, so zooming in takes none of them
// away. A phone has neither: its presses and holds do the same.

import { useSyncExternalStore } from 'react';
import { useApp } from './store';

const MOUSE = '(hover: hover) and (pointer: fine)';

/** Read once, as for a key press, where nothing is drawn by it. */
export const hasMouse = () => window.matchMedia?.(MOUSE).matches ?? false;

const watch = (notify: () => void) => {
  const media = window.matchMedia?.(MOUSE);
  media?.addEventListener('change', notify);
  return () => media?.removeEventListener('change', notify);
};

export function useMouse(): boolean {
  const { layout } = useApp();
  const mouse = useSyncExternalStore(watch, hasMouse);
  return layout === 'desktop' || mouse;
}
