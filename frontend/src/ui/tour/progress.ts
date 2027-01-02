// What this device remembers of each tutorial, on its own, so skipping one never skips another, and the one being shown again
// from Settings, which is remembered only while somebody's in it.
// shortcut: on this device only, so one begun here doesn't go on on another; keep it in the settings record, which syncs, if
// somebody misses the rest there.

import { tourAgain, tourIs } from './needed';

const IDS = ['first-week', 'around', 'first-stretch'] as const;
type Id = (typeof IDS)[number];

export interface Progress {
  /** The pages it has shown. Gone back to one, only those before it. */
  pages: string[];
  /** The step gone back to, for picking it up there. */
  at?: string;
  over?: 'finished' | 'skipped';
  /** On the first: setup was finished on this device, or the tutorials were started over, so they go on from it. */
  here?: true;
}

const KEY = 'multiscale.tour.';
/** What storage wouldn't take, as with none left or in a private window: kept for the session, or each step would come again. */
const unsaved = new Map<string, string>();

/**
 * One shown again. The others keep quiet meanwhile, and what was remembered of all three stays as it was: leaving it part way
 * leaves nothing to come back later. `round` tells one time from the next.
 */
let rounds = 0;
let again = tourAgain() ? ({ ...tourAgain(), round: rounds } as { id: Id; pages: string[]; at?: string; round: number }) : null;
export const shownAgain = (): { id: Id; round: number } | null => again;

function read(id: string): Partial<Progress> | null {
  try {
    const was: unknown = JSON.parse(unsaved.get(id) ?? localStorage.getItem(KEY + id) ?? 'null');
    return was && typeof was === 'object' ? was : null;
  } catch {
    return null;
  }
}

function stored(id: string): Progress {
  const was = read(id);
  return { pages: Array.isArray(was?.pages) ? was.pages : [], ...(was?.at ? { at: was.at } : {}), ...(was?.over ? { over: was.over } : {}), ...(was?.here ? { here: was.here } : {}) };
}

export const progressOf = (id: string): Progress => (again?.id === id ? { pages: again.pages, ...(again.at ? { at: again.at } : {}), here: true } : stored(id));

/** It has shown a page, or been finished or skipped, or setup has been finished, whether or not it could be shown there. */
export const begun = (id: string): boolean => {
  const { pages, at, over, here } = progressOf(id);
  return pages.length > 0 || !!at || !!over || !!here;
};

function store(id: Id, progress: Progress) {
  const said = JSON.stringify(progress);
  try {
    localStorage.setItem(KEY + id, said);
    unsaved.delete(id);
  } catch {
    unsaved.set(id, said);
  }
}

function write(id: Id, progress: Progress) {
  if (again?.id !== id) store(id, progress);
  else if (progress.over) return endAgain(progress.over);
  else Object.assign(again, { pages: progress.pages, at: progress.at });
  tell();
}

/** Said as setup is finished here, and taken back if that couldn't be saved. */
export function setupFinished(here: boolean) {
  const { here: _, ...was } = stored('first-week');
  store('first-week', here ? { ...was, here } : was);
  tell();
}

/**
 * Past setup. Where it wasn't finished here, as once somebody signs in part way through it, the account was there before,
 * and so were they: whatever setup had begun to show isn't for them.
 */
export function setupPassed() {
  if (!read('first-week') || stored('first-week').here) return;
  for (const id of IDS) if (!stored(id).over) store(id, { ...stored(id), over: 'skipped' });
  tell();
}

/** A page shown, any it was said in place of, and any shown before it was gone back from. The tutorial is finished with its last one. */
export function pageShown(tour: { id: Id; pages: readonly { id: string; setup?: boolean; aside?: boolean; instead?: readonly string[] }[] }, page: string, shown: readonly string[] = []) {
  const { at: _, ...was } = progressOf(tour.id);
  const pages = [...new Set([...was.pages, ...shown, page, ...(tour.pages.find((p) => p.id === page)?.instead ?? [])])];
  // Setup's pages are behind somebody who finished it, but not where they're shown again.
  const past = was.here && again?.id !== tour.id;
  write(tour.id, { ...was, pages, ...(tour.pages.every((p) => p.aside || (p.setup && past) || pages.includes(p.id)) ? { over: 'finished' as const } : {}) });
}

/** Gone back to a step, with the pages before it shown, or on to where it was, with all of them. */
export function goneTo(id: Id, pages: string[], at?: string) {
  const { at: _, ...was } = progressOf(id);
  write(id, { ...was, pages, ...(at ? { at } : {}) });
}

export const tourOver = (id: Id, over: 'finished' | 'skipped') => write(id, { ...progressOf(id), over });

/** That one from its first page, whatever has been seen of it, or from after the pages given. Settings opens where it starts. */
export function showAgain(id: Id, pages: string[] = []) {
  again = { id, pages, round: ++rounds };
  tell();
}

/** Seen to its end or skipped, or, with neither, left. One they were still being shown the first time is over with it. */
export function endAgain(over?: 'finished' | 'skipped') {
  if (!again) return;
  const { id } = again;
  again = null;
  if (over && begun('first-week') && !stored(id).over) store(id, { ...stored(id), over });
  tell();
}

/** All three, each in its turn, as for somebody new. */
export function startOver() {
  again = null;
  rounds++;
  for (const id of IDS) store(id, { pages: [], ...(id === 'first-week' ? { here: true } : {}) });
  tell();
}
export const round = () => rounds;

/** Any of them has something to show yet, once setup has begun the first, or one is shown again. */
const wanted = () => !!again || (!!read('first-week') && begun('first-week') && IDS.some((id) => !stored(id).over));

/** Told to the app, which loads the tour by it (needed.ts). */
function tell() {
  const all = !!read('first-week') && IDS.every((id) => stored(id).over);
  try {
    if (all) localStorage.setItem(`${KEY}over`, 'yes');
    else localStorage.removeItem(`${KEY}over`);
  } catch {
    unsaved.set('over', '');
  }
  tourIs({ needed: again ? true : unsaved.size ? wanted() : undefined, again: again ?? undefined });
}
