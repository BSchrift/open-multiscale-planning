// What first run leaves on this device for the app that comes after it: where to go, and what was typed on What's on your
// mind?. The app comes once the settings say setup is done, which can be from another device: somebody types a few things,
// goes back and signs in, and it's their account's settings that arrive.

import { useEffect } from 'react';
import { captureTitle } from '../../core/captureTitle';
import { getRecord, newId } from '../../core/records';
import type { Writer } from '../../core/records';
import { stickyValue, useApp, useMutation } from './store';

/** Something on somebody's mind. Its id is its task's too, so saving it twice, as after a reload in the middle, makes one. */
export interface Thought {
  id: string;
  text: string;
}

/** Where they're kept until the app comes (useStickyState), with the one being typed, and the page setup is at. */
export const TYPED = 'setup.items';
export const TYPING = 'setup.typed';
export const AT = 'setup.at';
/** Planning, with what was typed, or Plan, for somebody setting up their own goals. Otherwise Today. */
type Then = 'planning' | 'goals';
const THEN = 'setup.then';
/** Where storage can't be reached, kept here: setup and the app after it are one page's life. */
let unsaved: Then | null = null;

export function goAfterSetup(to: Then | null) {
  unsaved = to;
  try {
    if (to) sessionStorage.setItem(THEN, to);
    else sessionStorage.removeItem(THEN);
  } catch {
    // Storage can be blocked.
  }
}

export function afterSetup(): Then | null {
  try {
    return (sessionStorage.getItem(THEN) as Then | null) ?? unsaved;
  } catch {
    return unsaved;
  }
}

/** Puts them in the Inbox, but for any that's there already. */
export async function saveThoughts(w: Writer, thoughts: readonly Thought[]) {
  for (const { id, text } of thoughts) {
    const title = captureTitle(text);
    if (title && !(await getRecord(w.sql, 'task', id))) await w.create('task', { kind: 'inbox', title }, id);
  }
}

const kept = (key: string) => `multiscale.${key}`;
/** Each line that's something, so a pasted list is one thought a line. */
export const linesOf = (text: string) => text.split('\n').flatMap((line) => line.trim() || []);

/** Once the app has come: saves whatever was typed and didn't come with it, and only then forgets it. */
export function useThoughtsLeft() {
  const { clock } = useApp();
  const save = useMutation(async (w, thoughts: Thought[]) => {
    await saveThoughts(w, thoughts);
    return true;
  });
  useEffect(() => {
    try {
      const lines = linesOf(stickyValue(localStorage.getItem(kept(TYPING)), ''));
      const left = [...stickyValue<Thought[]>(localStorage.getItem(kept(TYPED)), []), ...lines.map((text) => ({ id: newId(clock), text }))];
      if (lines.length) localStorage.setItem(kept(TYPED), JSON.stringify(left));
      for (const key of [TYPING, AT]) localStorage.removeItem(kept(key));
      if (left.length) void save.run(left).then((saved) => saved && localStorage.removeItem(kept(TYPED)));
    } catch {
      // Storage can be blocked, and then nothing's left in it.
    }
    // Once, as the app comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
