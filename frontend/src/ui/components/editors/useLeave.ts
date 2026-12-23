import { useEffect, useRef } from 'react';

export const UNSAVED = "Your changes aren't saved. Save them, or Cancel to drop them.";
export const DATE_UNSET = "This date isn't set yet. Set it, or Cancel to drop it.";
export const DAY_UNSET = "This day isn't set yet.";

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
  useEffect(() => {
    if (!changed) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [changed]);
  const leave = () => {
    if (!changed) {
      close();
      return true;
    }
    say(text);
    saveRef.current?.focus();
    return false;
  };
  return { saveRef, leave };
}
