// Whether a block's question would cover the work under way on desktop: a task or block being placed or moved on Week, Shift
// days, or a planning flow. While it would, the corner card shrinks to a line (BlockPrompts.tsx).

import { useContext, useLayoutEffect, useSyncExternalStore } from 'react';
import { PaneShown, useOptionalNav } from './nav';

const holds = new Set<object>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

/** Holds the corner card down to its line while `on` and its page shows. */
export function useHoldCorner(on: boolean): void {
  const shown = useContext(PaneShown) ?? true;
  useLayoutEffect(() => {
    if (!on || !shown) return;
    const me = {};
    holds.add(me);
    tell();
    return () => {
      holds.delete(me);
      tell();
    };
  }, [on, shown]);
}

export function useCornerHeld(): boolean {
  const flow = !!useOptionalNav()?.flow;
  const held = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => holds.size > 0,
  );
  return flow || held;
}
