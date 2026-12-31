import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';

/** The gap kept from the page's edges, of a side it would be cut off by. */
const EDGE = 8;

/** What cuts it off: the page, or something in it that scrolls, such as Plan today's panel. */
export function cutter(el: HTMLElement): HTMLElement | null {
  let at = el.parentElement;
  while (at && getComputedStyle(at).overflowX === 'visible') at = at.parentElement;
  return at;
}

/**
 * Moves what hangs from a control in from a side that would cut it off, and no wider than there's room for: at the end of
 * a row in a narrow column it can reach under the sidebar, and with a computer's larger text past the window.
 */
export function keepIn(el: HTMLElement): void {
  el.style.translate = el.style.maxWidth = '';
  const by = cutter(el);
  // A field in it that took focus as it opened has the page scrolled sideways to it, which no page does otherwise.
  if (by) by.scrollLeft = 0;
  // Inside its scrollbar, which takes room on Windows and Linux.
  const start = by ? by.getBoundingClientRect().left + by.clientLeft : 0;
  const [left, right] = [Math.max(0, start) + EDGE, Math.min(window.innerWidth, by ? start + by.clientWidth : window.innerWidth) - EDGE];
  if (el.getBoundingClientRect().width > right - left) el.style.maxWidth = `${right - left}px`;
  const box = el.getBoundingClientRect();
  const move = box.left < left ? left - box.left : Math.min(0, right - box.right);
  if (box.width && move) el.style.translate = `${move}px`;
}

/** Places it now, and again as its contents grow or what cuts it off changes size, as with the window. Returns what stops it. */
export function placed(el: HTMLElement, place: () => void): () => void {
  place();
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  const sized = new ResizeObserver(place);
  for (const e of [el, cutter(el) ?? document.documentElement]) sized.observe(e);
  return () => sized.disconnect();
}

export function useKeepIn(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) return placed(el, () => keepIn(el));
  }, [ref]);
}
