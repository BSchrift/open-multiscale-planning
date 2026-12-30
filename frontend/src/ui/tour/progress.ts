// What this device remembers of each tutorial, on its own, so skipping one never skips another. It's in the first load, to
// say whether the tour is needed at all, so it knows the tutorials only by name.
// shortcut: on this device only, so one begun here doesn't go on on another; keep it in the settings record, which syncs, if
// somebody misses the rest there.

import { useSyncExternalStore } from 'react';

const IDS = ['first-week', 'around', 'first-stretch'] as const;
type Id = (typeof IDS)[number];

export interface Progress {
  /** The pages it has shown. */
  pages: string[];
  over?: 'finished' | 'skipped';
  /** Asked for in Settings, so it's shown whatever came before it. */
  asked?: true;
}

const KEY = 'multiscale.tour.';
const listeners = new Set<() => void>();

function read(id: string): Partial<Progress> | null {
  try {
    const was: unknown = JSON.parse(localStorage.getItem(KEY + id) ?? 'null');
    return was && typeof was === 'object' ? was : null;
  } catch {
    return null;
  }
}

export function progressOf(id: string): Progress {
  const was = read(id);
  return { pages: Array.isArray(was?.pages) ? was.pages : [], ...(was?.over ? { over: was.over } : {}), ...(was?.asked ? { asked: was.asked } : {}) };
}

/** It has shown a page, or been finished or skipped. */
export const begun = (id: string): boolean => {
  const { pages, over } = progressOf(id);
  return pages.length > 0 || !!over;
};

function write(id: Id, progress: Progress) {
  try {
    localStorage.setItem(KEY + id, JSON.stringify(progress));
  } catch {
    // Storage can be blocked. It shows again next time.
  }
  for (const listener of listeners) listener();
}

/** A page shown, and any it was said in place of. The tutorial is finished with its last one. */
export function pageShown(tour: { id: Id; pages: readonly { id: string; aside?: boolean; instead?: readonly string[] }[] }, page: string) {
  const was = progressOf(tour.id);
  const pages = [...new Set([...was.pages, page, ...(tour.pages.find((p) => p.id === page)?.instead ?? [])])];
  write(tour.id, { ...was, pages, ...(tour.pages.every((p) => p.aside || pages.includes(p.id)) ? { over: 'finished' as const } : {}) });
}

export const tourOver = (id: Id, over: 'finished' | 'skipped') => write(id, { ...progressOf(id), over });

/** From its start, for someone who asks for it: that one alone, for somebody the others were never for. */
export function showAgain(tour: { id: Id; pages: readonly { id: string; setup?: boolean }[] }) {
  if (!read('first-week')) for (const id of IDS) if (id !== tour.id && !read(id)) tourOver(id, 'skipped');
  write(tour.id, { pages: tour.pages.filter((p) => p.setup).map((p) => p.id), asked: true });
}

/** Any of them has something to show yet, once setup has begun the first, or one is asked for. */
const wanted = () => IDS.some((id) => progressOf(id).asked && !progressOf(id).over) || (begun('first-week') && IDS.some((id) => !progressOf(id).over));

/** Whether the tour is needed, `setup` being where the first one begins. */
export function useTourWanted(setup: boolean): boolean {
  const on = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, wanted);
  return on || setup;
}
