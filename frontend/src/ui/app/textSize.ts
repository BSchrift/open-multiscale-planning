// Desktop's Text size, from Settings, kept on this device only: Default, Large or Larger. Large and Larger mark the root
// with data-textsize, which tokens.css reads to scale every desktop text style by one factor per step. Text size changes
// type only, never the layout. public/appearance.js marks it before the first paint from the same key, and this keeps it
// in step after that. The phone follows the phone's own text size setting instead.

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
