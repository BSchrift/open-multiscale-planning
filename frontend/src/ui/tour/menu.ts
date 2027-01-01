// What a tutorial says on the rows of the menu it's at. The menu draws the words itself, each on the row it's about, and says
// when a row is chosen.

import { useEffect, useSyncExternalStore } from 'react';

export interface Told {
  /** By the menu's own names for its rows. */
  words: Record<string, string>;
  /** A row is chosen. */
  done(): void;
}

let told: Told | null = null;
let shut: (() => void) | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function tell(next: Told | null) {
  if (told?.words === next?.words) return;
  told = next;
  for (const listener of listeners) listener();
}

/** Closes the menu, for the question Skip asks. */
export const shutMenu = () => shut?.();

/** For the menu: what to say on its rows, if anything. `close` closes it with nothing chosen. */
export function useTold(close: () => void): Told | null {
  useEffect(() => {
    shut = close;
    return () => {
      if (shut === close) shut = null;
    };
  });
  return useSyncExternalStore(subscribe, () => told);
}
