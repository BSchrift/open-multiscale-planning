// What's typed on What's on your mind?, which goes to the Inbox whichever way somebody leaves setup. The app comes once the
// settings say setup is done, which can be from another device: somebody types a few things, goes back and signs in, and
// it's their account's settings that arrive.

import { captureTitle } from '../../../core/captureTitle';
import type { Clock } from '../../../core/clock';
import type { Db } from '../../../core/db';
import { getRecord, getSettings, newId, transact } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { stickyValue } from '../../app/store';

/** Something on somebody's mind. Its id is its task's too, so saving it twice, as after a reload in the middle, makes one. */
export interface Thought {
  id: string;
  text: string;
}

/** Where they're kept until they're saved (useStickyState), with the one being typed, and the page setup is at. */
export const TYPED = 'setup.items';
export const TYPING = 'setup.typed';
export const AT = 'setup.at';
/** There while setup's pages are open again (Again.tsx), so the next launch knows if the page went from them (needed.ts). */
export const AGAIN = 'setup.again';
const kept = (key: string) => `multiscale.${key}`;

/** Each line that's something, so a pasted list is one thought a line. */
export const linesOf = (text: string) => text.split('\n').flatMap((line) => line.trim() || []);

/** Puts them in the Inbox, but for any that's there already. */
export async function saveThoughts(w: Writer, thoughts: readonly Thought[]) {
  for (const { id, text } of thoughts) {
    const title = captureTitle(text);
    if (title && !(await getRecord(w.sql, 'task', id))) await w.create('task', { kind: 'inbox', title }, id);
  }
}

/**
 * As the app comes: saves whatever setup hadn't, and only then forgets it. Should the page go before it's done, or it fail,
 * the tour does it again the next time (TourHost.tsx), as it's the one thing after setup that knows there was one.
 */
export async function saveLeft(db: Db, clock: Clock) {
  try {
    await save(db, clock);
  } catch (error) {
    console.error('Save failed', error);
  }
}

async function save(db: Db, clock: Clock) {
  // Setup can go from the page before it's over, and then it's all still wanted there.
  if (!(await getSettings(db)).setup_done_at) return;
  const lines = linesOf(stickyValue(localStorage.getItem(kept(TYPING)), ''));
  const left = [...stickyValue<Thought[]>(localStorage.getItem(kept(TYPED)), []), ...lines.map((text) => ({ id: newId(clock), text }))];
  if (lines.length) localStorage.setItem(kept(TYPED), JSON.stringify(left));
  for (const key of [TYPING, AT, AGAIN]) localStorage.removeItem(kept(key));
  if (left.length) await transact(db, clock, (w) => saveThoughts(w, left));
  localStorage.removeItem(kept(TYPED));
}
