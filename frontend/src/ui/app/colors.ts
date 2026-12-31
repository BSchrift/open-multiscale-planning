// The app's colours, from Settings, kept on this device only: Brown, the default, Orange or Blue, each in light and dark.
// Orange and Blue mark the root with data-colors, which tokens.css reads. public/appearance.js marks it before the first
// paint from the same key, and this keeps it in step after that. What's drawn outside the page is told by
// useNativeAppearance (appearance.ts) and, for the iPhone's widgets, in their snapshot (widgets.ts).

import { useSyncExternalStore } from 'react';
import type { Colors } from '../../platform/types';

export const COLORS_KEY = 'multiscale.colors';
const listeners = new Set<() => void>();
let current: Colors = 'brown';
/** Set where storage wouldn't take the choice, which then holds for this session whatever storage still reads as. */
let unsaved = false;

function read(): Colors {
  if (unsaved) return current;
  try {
    const stored = localStorage.getItem(COLORS_KEY);
    current = stored === 'orange' || stored === 'blue' ? stored : 'brown';
  } catch {
    // Storage can be blocked; the choice still holds for this session.
  }
  return current;
}

export function setColors(next: Colors): void {
  current = next;
  unsaved = false;
  try {
    if (next === 'brown') localStorage.removeItem(COLORS_KEY);
    else localStorage.setItem(COLORS_KEY, next);
  } catch {
    unsaved = true;
  }
  if (next === 'brown') delete document.documentElement.dataset.colors;
  else document.documentElement.dataset.colors = next;
  for (const notify of listeners) notify();
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

export function useColors(): Colors {
  return useSyncExternalStore(subscribe, read);
}
