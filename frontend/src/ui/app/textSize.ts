// A computer's Text size, from Settings, kept on this device only: Default, Large or Larger. Large and Larger mark the
// root with data-textsize, which tokens.css reads to set the text styles and --text, how many times the usual size words
// are. Widths that hold words are multiplied by it, and a window takes the layout one that many times narrower would, as
// the browser's own zoom has it, since that's the room its words leave. public/appearance.js marks it before the first
// paint from the same key, and this keeps it in step after that. The iPhone app follows the phone's setting instead.

import { useSyncExternalStore } from 'react';

export type TextSize = 'default' | 'large' | 'larger';
export const TEXT_SIZE_KEY = 'multiscale.textsize';
/** How many times the usual size words are: --text in tokens.css (textSize.test.ts checks they agree). */
export const TEXT_SCALE: Record<TextSize, number> = { default: 1, large: 19 / 15, larger: 23 / 15 };
const listeners = new Set<() => void>();
let current: TextSize = 'default';
/** Set where storage wouldn't take the choice, which then holds for this session whatever storage still reads as. */
let unsaved = false;

function read(): TextSize {
  if (unsaved) return current;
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
  unsaved = false;
  try {
    if (next === 'default') localStorage.removeItem(TEXT_SIZE_KEY);
    else localStorage.setItem(TEXT_SIZE_KEY, next);
  } catch {
    unsaved = true;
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

/** How many times the usual size a computer's words are, for what's measured in px in code, such as a calendar's hours. */
export const useTextScale = (): number => TEXT_SCALE[useTextSize()];
