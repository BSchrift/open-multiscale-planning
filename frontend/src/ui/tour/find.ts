// Finds a step's component on the page by its data-tour name, and where it is in the window.

import type { Box } from './types';
import type { View } from './place';

/** The shell's own buttons, found by what they are: it's in the app's first load, which carries no names for the tour. */
export const SHELL: Record<string, string> = {
  capture: '.fab, .side .capture:first-child',
  'more-search': '.tabs > :last-child, .tabsearch, .side .capture + .capture',
  'today-page': '.pane[aria-hidden="false"]:has(.today:not([aria-busy="true"]))',
};
const named = (name: string) => [...document.querySelectorAll<HTMLElement>(SHELL[name] ?? `[data-tour="${name}"]`)];

/** Laid out and on a page that's showing: not in a hidden tab, nor a page on its way out. */
export function onPage(el: HTMLElement): boolean {
  if (el.parentElement?.closest('[aria-hidden="true"], [inert]')) return false;
  const { width, height } = el.getBoundingClientRect();
  return width > 0 && height > 0 && getComputedStyle(el).visibility !== 'hidden';
}

/** A step's component: the first drawn, or every one drawn for a step that lights them together. */
export function componentsOf(name: string, together = false): HTMLElement[] {
  const all = named(name).filter(onPage);
  return together ? all : all.slice(0, 1);
}

export interface Clip {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Bars drawn over the page they're on, which a component scrolls under. */
const FOOT = '.tabs, [data-dock]';
const HEAD = '.planning .planpin, .today :is(.sffold, .pinned)';

const scrolls = (el: HTMLElement) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1;

/** The nearest thing the component scrolls in. */
export function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) if (scrolls(at)) return at;
  return null;
}

/**
 * The part of the window a component can show in: inside everything that cuts it off, and clear of the bars over it.
 * From its scroller out, it's where the component can be scrolled to.
 */
export function clipOf(el: HTMLElement, from = el.parentElement): Clip {
  const clip = { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
  for (let at = from; at && at !== document.body; at = at.parentElement) {
    if (getComputedStyle(at).overflowY === 'visible') continue;
    const r = at.getBoundingClientRect();
    clip.top = Math.max(clip.top, r.top);
    clip.bottom = Math.min(clip.bottom, r.bottom);
    clip.left = Math.max(clip.left, r.left);
    clip.right = Math.min(clip.right, r.right);
  }
  // Above everything, such as a sheet or the tab bar itself, nothing is over it.
  if (el.closest(`${FOOT}, .fab, .tabsearch, [role="dialog"]`)) return clip;
  const over = (find: string) => [...document.querySelectorAll<HTMLElement>(find)].filter((b) => !b.contains(el) && onPage(b)).map((b) => b.getBoundingClientRect());
  const middle = (clip.top + clip.bottom) / 2;
  for (const r of over(FOOT)) if (r.top > middle) clip.bottom = Math.min(clip.bottom, r.top);
  if (el.closest('.planning, .today')) for (const r of over(HEAD)) if (r.bottom < middle) clip.top = Math.max(clip.top, r.bottom);
  return clip;
}

/** Where to scroll a component to: also clear of the + over the page's corner, which it could go under. */
export function clearOf(el: HTMLElement, scroller: HTMLElement): Clip {
  const clip = clipOf(el, scroller);
  const add = document.querySelector<HTMLElement>('.fab');
  if (!add || add.contains(el) || !onPage(add)) return clip;
  const r = add.getBoundingClientRect();
  return el.getBoundingClientRect().right > r.left ? { ...clip, bottom: Math.min(clip.bottom, r.top) } : clip;
}

/** Around all of them, whole, wherever that is. */
export function boxOf(els: readonly HTMLElement[]): Box {
  const rects = els.map((el) => el.getBoundingClientRect());
  const x = Math.min(...rects.map((r) => r.left));
  const y = Math.min(...rects.map((r) => r.top));
  const r = Math.max(...els.map((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0));
  return { x, y, w: Math.max(...rects.map((b) => b.right)) - x, h: Math.max(...rects.map((b) => b.bottom)) - y, r };
}

/** A little larger than the component, and no more of it than shows. */
export function litBox(els: readonly HTMLElement[], pad: number): Box {
  const box = boxOf(els);
  const clip = clipOf(els[0]!);
  const x = Math.max(box.x - pad, 0);
  const y = Math.max(box.y - pad, clip.top);
  return {
    x,
    y,
    w: Math.min(box.x + box.w + pad, window.innerWidth) - x,
    h: Math.max(0, Math.min(box.y + box.h + pad, clip.bottom) - y),
    // A square corner is lit with a small round one, and a round button stays round.
    r: Math.min(Math.max(box.r, 6) + pad, (box.h + 2 * pad) / 2),
  };
}

/** What the tour hides while it's up (tour.css). */
const TOASTS = '.toast, .toastgone, .pktoast';

/** Some of it is on top of whatever else is there, but for a toast. */
function seen(el: HTMLElement, { left, top, right, bottom }: Clip): boolean {
  const at = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]] as const;
  return at.some(([x, y]) => {
    const hit = document.elementsFromPoint(left + (right - left) * x, top + (bottom - top) * y).find((e) => !e.closest(TOASTS));
    return !!hit && (el.contains(hit) || hit.contains(el));
  });
}

/** On its page and on top of it, not under a sheet or another screen. Below the fold is on its page: it's scrolled to. */
export function onShow(name: string): HTMLElement | null {
  const el = componentsOf(name)[0];
  if (!el) return null;
  const box = boxOf([el]);
  const clip = clipOf(el);
  const [left, right] = [Math.max(box.x, clip.left), Math.min(box.x + box.w, clip.right)];
  const [top, bottom] = [Math.max(box.y, clip.top), Math.min(box.y + box.h, clip.bottom)];
  if (right <= left) return null;
  if (bottom <= top) {
    const page = scrollerOf(el);
    return page && seen(page, clipOf(el, page)) ? el : null;
  }
  return seen(el, { left, top, right, bottom }) ? el : null;
}

/** All of its height is in sight, to a pixel or two. */
export function showsWhole(el: HTMLElement): boolean {
  const [box, clip] = [boxOf([el]), clipOf(el)];
  return box.y >= clip.top - 2 && box.y + box.h <= clip.bottom + 2;
}

/** Nothing it's in is part way through moving, such as a page sliding in. */
export const settled = (el: HTMLElement) =>
  !document.getAnimations().some((a) => {
    const effect = a.effect as KeyframeEffect | null;
    return a.playState !== 'finished' && effect?.getComputedTiming().endTime !== Infinity && !!effect?.target?.contains(el);
  });

/** The size of body text here, which the person's own text size sets. */
export function textSize(): number {
  const probe = document.createElement('p');
  probe.style.fontSize = 'var(--fs-body)';
  (document.querySelector('[data-layout]') ?? document.body).append(probe);
  const size = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return size;
}

/** The window, less the phone's notch and home bar, which the tour's own padding measures, and a margin. */
export function viewOf(root: HTMLElement): View {
  const edge = getComputedStyle(root);
  const inset = (side: 'Top' | 'Right' | 'Bottom' | 'Left') => parseFloat(edge[`padding${side}`]) || 0;
  return { w: window.innerWidth, h: window.innerHeight, top: inset('Top'), right: inset('Right'), bottom: inset('Bottom'), left: inset('Left') };
}
