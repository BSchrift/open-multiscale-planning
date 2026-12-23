// Today can be open twice: its own page, under the one a link opened on it, such as Plan's to To schedule. Both stay mounted,
// so one of them asks the blocks' questions: the one that shows, else the first.

import { useLayoutEffect, useState, useSyncExternalStore } from 'react';

let todays: { shown: boolean }[] = [];
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export function useIsAsker(shown: boolean): boolean {
  const [me] = useState(() => ({ shown }));
  useLayoutEffect(() => {
    todays = [...todays, me];
    tell();
    return () => {
      todays = todays.filter((t) => t !== me);
      tell();
    };
  }, [me]);
  useLayoutEffect(() => {
    me.shown = shown;
    tell();
  }, [me, shown]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => todays.length === 0 || (todays.find((t) => t.shown) ?? todays[0]) === me,
  );
}
