// The browser's and the Mac's Text size, from Settings, kept on this device only: Default, Large or Larger. Each marks the
// root with data-textsize, which sets --pt, the point every text style is written in (tokens.css), so one scale drives
// both layouts as the iPhone's own setting does there. It changes type alone: the layout goes by the window's width.
// public/appearance.js marks it before the first paint from the same key, and this keeps it in step after that.

import { useSyncExternalStore } from 'react';

export type TextSize = 'default' | 'large' | 'larger';
export const TEXT_SIZE_KEY = 'multiscale.textsize';
const listeners = new Set<() => void>();
let current: TextSize = 'default';

function read(): TextSize {
  try {
    const stored = localStorage.getItem(TEXT_SIZE_KEY);
    current = stored === 'large' || stored === 'larger' ? stored : 'default';
  } catch {
    // Storage can be blocked; the choice still holds for this session.
  }
  return current;
}

export function setTextSize(next: TextSize): void {
  current = next;
  try {
    if (next === 'default') localStorage.removeItem(TEXT_SIZE_KEY);
    else localStorage.setItem(TEXT_SIZE_KEY, next);
  } catch {
    // As above.
  }
  if (next === 'default') delete document.documentElement.dataset.textsize;
  else document.documentElement.dataset.textsize = next;
  for (const notify of listeners) notify();
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

export function useTextSize(): TextSize {
  return useSyncExternalStore(subscribe, read);
}
