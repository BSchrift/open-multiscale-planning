// Where desktop's Needs you strip draws: at the top of Today, Week and Done, whichever shows. Today works out the
// questions, since its pane stays mounted behind the others, and draws them into the place the page in view gives it.

import { useContext, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { PaneShown } from './nav';

let place: HTMLElement | null = null;
const listeners = new Set<() => void>();
const set = (to: HTMLElement | null) => {
  place = to;
  listeners.forEach((l) => l());
};

/** The strip's place at the top of a page, which takes no room while there's nothing in it. */
export function StripSlot() {
  const shown = useContext(PaneShown) ?? true;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!shown) return;
    set(el);
    return () => {
      if (place === el) set(null);
    };
  }, [shown]);
  return <div ref={ref} className="stripslot" />;
}

export function useStripSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => place,
  );
}
