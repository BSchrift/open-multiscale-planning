// All of the tour that's in the app's first load: whether there's anything left to show, which for most people is no, and
// whether a step is over the page now. What it has shown is in progress.ts, which comes with the tour.

import { useSyncExternalStore } from 'react';
import { kept as goesBackTo } from '../app/again';

const listeners = new Set<() => void>();
/**
 * `over`: a step is over the page, with everything under it out of sight and out of reach. `needed`: what storage would say,
 * where it won't take it. `again`: the one being shown again from Settings, which a page started afresh goes on with.
 */
interface Now {
  over?: boolean;
  needed?: boolean | undefined;
  again?: { id: string; pages: string[] } | undefined;
}
const now: Now = { needed: goesBackTo.tour && true, again: goesBackTo.tour };
export const tourAgain = () => now.again;

export function tourIs(next: Now) {
  Object.assign(now, next);
  listeners.forEach((listener) => listener());
}

const kept = (key: string) => localStorage.getItem(`multiscale.${key}`);
function read() {
  try {
    // Setup has begun the first here, and they aren't all over. Or the page went while setup was open again, and the
    // tour puts what was typed there in the Inbox.
    return now.over ? 'over' : (now.needed ?? ((kept('tour.first-week') && !kept('tour.over')) || kept('setup.again'))) ? 'needed' : null;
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
