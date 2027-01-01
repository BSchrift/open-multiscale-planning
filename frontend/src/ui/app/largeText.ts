// The accessibility text sizes, where the phone's layout gives way to the words: Today is a list, and a flow scrolls as
// one page, its bars with it. A computer's larger text in a small window leaves as little room, so it's laid out so too.

import { useEffect, useState } from 'react';
import { useAppIfAny } from './store';

/**
 * Body text past the largest of the usual sizes (23pt at xxxL) is one of the accessibility sizes, from 28pt at AX1. The
 * iPhone app's text follows the phone's setting (docs/design.md); on the web it stays at 17px.
 */
const LARGEST_USUAL_PX = 23;
const largeText = () => parseFloat(getComputedStyle(document.querySelector('[data-layout]') ?? document.body).fontSize) > LARGEST_USUAL_PX;

/**
 * Whether the text is at an accessibility size, or a computer's larger text is in a small window, kept up as the size
 * changes: from Settings, or from Control Center with the app still in front, which the page never sees as hidden and
 * shown again.
 */
export function useLargeText(): boolean {
  const [large, setLarge] = useState(largeText);
  useEffect(() => {
    const check = () => setLarge(largeText());
    const unwatch = watchTextSize(check);
    document.addEventListener('visibilitychange', check);
    return () => {
      unwatch();
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  const tight = useAppIfAny()?.tight ?? false;
  return large || tight;
}

// A box a line of body text wide, unseen, changes size with the text, and so says when the text has. One for every
// screen that asks, put on the page by the first: a screen can mount out of sight, as Today does in its hidden pane when
// its data comes in, and adding a box then would lay out and paint the page in view, under a finger dragging a sheet.
const watchers = new Set<() => void>();
let probe: { el: HTMLElement; sized: ResizeObserver | null } | null = null;

/** Calls it as the text changes size. Returns what stops it. */
export function watchTextSize(check: () => void): () => void {
  watchers.add(check);
  if (!probe) {
    const el = document.createElement('i');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:absolute;width:1em;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
    (document.querySelector('[data-layout]') ?? document.body).append(el);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => watchers.forEach((w) => w()));
    sized?.observe(el);
    probe = { el, sized };
  } else {
    // The probe reported its size when it went on the page, before this screen was watching.
    check();
  }
  return () => {
    watchers.delete(check);
    if (watchers.size || !probe) return;
    probe.sized?.disconnect();
    probe.el.remove();
    probe = null;
  };
}
