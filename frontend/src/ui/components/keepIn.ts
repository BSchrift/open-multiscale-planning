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
  const edges = by?.getBoundingClientRect();
  const [left, right] = [Math.max(0, edges?.left ?? 0) + EDGE, Math.min(window.innerWidth, edges?.right ?? window.innerWidth) - EDGE];
  if (el.getBoundingClientRect().width > right - left) el.style.maxWidth = `${right - left}px`;
  const box = el.getBoundingClientRect();
  const move = box.left < left ? left - box.left : Math.min(0, right - box.right);
  if (box.width && move) el.style.translate = `${move}px`;
}

/** keepIn, as it opens and as its contents grow. */
export function useKeepIn(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    keepIn(el);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => keepIn(el));
    sized?.observe(el);
    return () => sized?.disconnect();
  }, [ref]);
}
