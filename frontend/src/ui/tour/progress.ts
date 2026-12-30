// What this device remembers of each tutorial, on its own, so skipping one never skips another. It's in the first load, to
// say whether the tour is needed at all, so it knows the tutorials only by name.
// shortcut: on this device only, so one begun here doesn't go on on another; keep it in the settings record, which syncs, if
// somebody misses the rest there.

import { useEffect, useSyncExternalStore } from 'react';

const IDS = ['first-week', 'around', 'first-stretch'] as const;
type Id = (typeof IDS)[number];

export interface Progress {
  /** The pages it has shown. */
  pages: string[];
  over?: 'finished' | 'skipped';
  /** Asked for in Settings, so it's shown whatever came before it. */
  asked?: true;
  /** On the first: setup was finished on this device, so the tutorials go on from it. */
  here?: true;
}

const KEY = 'multiscale.tour.';
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
/** What storage wouldn't take, as with none left or in a private window: kept for the session, or each step would come again. */
const unsaved = new Map<string, string>();

function read(id: string): Partial<Progress> | null {
  try {
    const was: unknown = JSON.parse(unsaved.get(id) ?? localStorage.getItem(KEY + id) ?? 'null');
    return was && typeof was === 'object' ? was : null;
  } catch {
    return null;
  }
}

export function progressOf(id: string): Progress {
  const was = read(id);
  return { pages: Array.isArray(was?.pages) ? was.pages : [], ...(was?.over ? { over: was.over } : {}), ...(was?.asked ? { asked: was.asked } : {}), ...(was?.here ? { here: was.here } : {}) };
}

/** It has shown a page, or been finished or skipped, or setup has been finished, whether or not it could be shown there. */
export const begun = (id: string): boolean => {
  const { pages, over, here } = progressOf(id);
  return pages.length > 0 || !!over || !!here;
};

function write(id: Id, progress: Progress) {
  const said = JSON.stringify(progress);
  try {
    localStorage.setItem(KEY + id, said);
    unsaved.delete(id);
  } catch {
    unsaved.set(id, said);
  }
  tell();
}

/** Said as setup is finished here, and taken back if that couldn't be saved. */
export function setupFinished(here: boolean) {
  const { here: _, ...was } = progressOf('first-week');
  write('first-week', here ? { ...was, here } : was);
}

/**
 * Past setup. Where it wasn't finished here, as once somebody signs in part way through it, the account was there before,
 * and so were they: whatever setup had begun to show isn't for them.
 */
export function setupPassed() {
  if (!read('first-week') || progressOf('first-week').here || IDS.some((id) => progressOf(id).asked)) return;
  for (const id of IDS) if (!progressOf(id).over) tourOver(id, 'skipped');
}

/** A page shown, and any it was said in place of. The tutorial is finished with its last one. */
export function pageShown(tour: { id: Id; pages: readonly { id: string; setup?: boolean; aside?: boolean; instead?: readonly string[] }[] }, page: string) {
  const was = progressOf(tour.id);
  const pages = [...new Set([...was.pages, page, ...(tour.pages.find((p) => p.id === page)?.instead ?? [])])];
  write(tour.id, { ...was, pages, ...(tour.pages.every((p) => p.aside || (p.setup && was.here) || pages.includes(p.id)) ? { over: 'finished' as const } : {}) });
}

export const tourOver = (id: Id, over: 'finished' | 'skipped') => write(id, { ...progressOf(id), over });

/** From its start, for someone who asks for it: that one alone, for somebody the others were never for. */
export function showAgain(tour: { id: Id; pages: readonly { id: string; setup?: boolean }[] }) {
  if (!read('first-week')) for (const id of IDS) if (id !== tour.id && !read(id)) tourOver(id, 'skipped');
  write(tour.id, { pages: tour.pages.filter((p) => p.setup).map((p) => p.id), asked: true });
}

/** A step is over the page now. */
let over = false;

/** Any of them has something to show yet, once setup has begun the first, or one is asked for. */
const wanted = () => IDS.some((id) => progressOf(id).asked && !progressOf(id).over) || (begun('first-week') && IDS.some((id) => !progressOf(id).over));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether the tour is needed, `setup` being where the first one begins. Its last step is still needed till it has gone. */
export function useTourWanted(setup: boolean): boolean {
  useEffect(() => {
    if (!setup) setupPassed();
  }, [setup]);
  return useSyncExternalStore(subscribe, () => over || wanted()) || setup;
}

/** Whether a step is over the page, with everything under it out of sight and out of reach. */
export const useTourOver = () => useSyncExternalStore(subscribe, () => over);
export function setTourOver(on: boolean) {
  over = on;
  tell();
}
