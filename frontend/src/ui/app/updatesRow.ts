// Restart to update reopens the app on Settings › About's Version and updates row, whichever restart it was: the Mac app
// replacing itself says so on its next launch (core/updates.ts updated), and a reload into a new bundle, which forgets
// where the app was, by a note kept over it.

import { useEffect } from 'react';
import type { RefObject } from 'react';

const NOTE = 'multiscale.updatesRow';
let wanted = false;

/** Before a reload into a new bundle. */
export const noteRestart = (): void => sessionStorage.setItem(NOTE, '1');

/** Whether this load came from one. It answers once. */
export function tookRestart(): boolean {
  const noted = sessionStorage.getItem(NOTE) !== null;
  sessionStorage.removeItem(NOTE);
  return noted;
}

/** Settings opens next at the row. */
export const wantUpdatesRow = (): void => void (wanted = true);

/** For the row: takes focus and comes into view if Settings was opened for it, and stays there while the cards above fill in. */
export function useUpdatesRow(row: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = row.current;
    if (!wanted || !el) return;
    wanted = false;
    const show = () => el.scrollIntoView?.({ block: 'center' });
    el.focus({ preventScroll: true });
    show();
    const page = el.closest('.settings');
    if (!page || typeof ResizeObserver === 'undefined') return;
    const grew = new ResizeObserver(show);
    const stop = () => grew.disconnect();
    grew.observe(page);
    const inputs = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;
    for (const input of inputs) window.addEventListener(input, stop, { once: true, passive: true });
    return () => {
      stop();
      for (const input of inputs) window.removeEventListener(input, stop);
    };
  }, [row]);
}
