import { useEffect, useRef } from 'react';
import { useAppIfAny } from '../../app/store';

export const UNSAVED = "Your changes aren't saved. Save them, or Cancel to drop them.";
export const DATE_UNSET = "This date isn't set yet. Set it, or Cancel to drop it.";

/** What's open and changed, newest last: the one a quit names. */
const held: { name: string | null }[] = [];

/**
 * The ways out of an editor that say neither Save nor Cancel: Esc, the backdrop, a click outside, a close icon, a
 * row's toggle. With nothing changed they close it. With changes it stays open and says so, with focus on its save
 * button, so nothing typed is thrown away unasked. leave resolves to whether it closed.
 *
 * Leaving the page asks too while there are changes: the browser asks before a tab closes, and the Mac app before it
 * quits, by the name of what's open (electron/main.ts).
 */
export function useLeave(changed: boolean, close: () => void, say: (text: string) => void, text = UNSAVED, name?: string) {
  const saveRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!changed) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [changed]);
  const platform = useAppIfAny()?.platform;
  useEffect(() => {
    if (!changed || !platform?.setUnsaved) return;
    const mine = { name: name?.trim() || null };
    const tell = () => platform.setUnsaved!(held.at(-1)?.name ?? null);
    held.push(mine);
    tell();
    return () => {
      held.splice(held.indexOf(mine), 1);
      tell();
    };
  }, [changed, name, platform]);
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
