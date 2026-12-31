// All of the tour that's in the app's first load: whether there's anything left to show, which for most people is no, and
// whether a step is over the page now. What it has shown is in progress.ts, which comes with the tour.

import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
/** `over`: a step is over the page, with everything under it out of sight and out of reach. `needed`: what storage would say, where it won't take it. */
const now: { over?: boolean; needed?: boolean | undefined } = {};

export function tourIs(next: typeof now) {
  Object.assign(now, next);
  listeners.forEach((listener) => listener());
}

const kept = (key: string) => localStorage.getItem(`multiscale.tour.${key}`);
function read() {
  try {
    // Setup has begun the first here, or one was asked for, and they aren't all over.
    return now.over ? 'over' : (now.needed ?? (kept('first-week') && !kept('over'))) ? 'needed' : null;
  } catch {
    return null;
  }
}

/** Over the page, or needed, or neither. The last step there is stays needed till it has gone, as it's over the page till then. */
export const useTour = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, read);
