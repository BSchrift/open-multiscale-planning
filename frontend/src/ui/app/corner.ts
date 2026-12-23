// Whether a block's question would cover the work under way: a task or block being placed or moved on Week, or Shift days,
// for which the corner card shrinks to a line (BlockPrompts.tsx), or a planning flow, for which the question waits.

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

/** Inside a flow no question asks by itself: it waits until the flow closes. */
export const useInFlow = (): boolean => !!useOptionalNav()?.flow;

export function useCornerHeld(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => holds.size > 0,
  );
}
