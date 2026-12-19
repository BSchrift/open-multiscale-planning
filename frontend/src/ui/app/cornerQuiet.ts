// The one shared state the corner card reads (week-03 A): while a calendar is placing or moving a block, or Shift days
// is open, the card shrinks to its one-line pill so it never covers the grid. A screen holds it with useQuietCorner while
// that's so; any one holding it is enough.

import { useEffect, useSyncExternalStore } from 'react';

const holders = new Set<symbol>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Holds the corner quiet while `on`. */
export function useQuietCorner(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const key = Symbol('quiet');
    holders.add(key);
    emit();
    return () => {
      holders.delete(key);
      emit();
    };
  }, [on]);
}

/** Whether something holds the corner quiet. */
export function useCornerQuiet(): boolean {
  return useSyncExternalStore(subscribe, () => holders.size > 0);
}
