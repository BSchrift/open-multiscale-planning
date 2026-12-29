import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

export const UNSAVED = "Your changes aren't saved. Save them, or Cancel to drop them.";
export const DATE_UNSET = "This date isn't set yet. Set it, or Cancel to drop it.";

/** The editors on screen with changes: each one's save button, and its way out, which says they aren't saved. */
const changedEditors = new Map<RefObject<HTMLButtonElement | null>, () => void>();

/**
 * Whether something in `el` has changes that leaving would throw away, as a page swiped back from or a sheet swiped down
 * may. If so, it says they aren't saved, with focus on its save button.
 */
export function asksFirst(el: Element | null): boolean {
  for (const [save, ask] of changedEditors) {
    if (!save.current || !el?.contains(save.current)) continue;
    ask();
    return true;
  }
  return false;
}

/**
 * The ways out of an editor that say neither Save nor Cancel: Esc, the backdrop, a click outside, a close icon, a
 * row's toggle. With nothing changed they close it. With changes it stays open and says so, with focus on its save
 * button, so nothing typed is thrown away unasked. leave resolves to whether it closed.
 *
 * Leaving the page asks too while there are changes: the browser asks before a tab closes, and the Mac app before it
 * quits (electron/main.ts).
 */
export function useLeave(changed: boolean, close: () => void, say: (text: string) => void, text = UNSAVED) {
  const saveRef = useRef<HTMLButtonElement>(null);
  const ask = () => {
    say(text);
    saveRef.current?.focus();
  };
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!changed) return;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', stay);
    changedEditors.set(saveRef, () => latest.current());
    return () => {
      window.removeEventListener('beforeunload', stay);
      changedEditors.delete(saveRef);
    };
  }, [changed]);
  const leave = () => {
    if (!changed) {
      close();
      return true;
    }
    ask();
    return false;
  };
  return { saveRef, leave };
}
