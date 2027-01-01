import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import { useLargeText, watchTextSize } from '../app/largeText';

/** The least of its size a heading is drawn at. A word too long even then breaks, with a hyphen where it has one. */
const LEAST = 0.5;

/** How many times wider its longest words are than their room, its own or a part of it's, such as beside a pencil. */
const over = (heading: HTMLElement) =>
  [heading, ...heading.querySelectorAll<HTMLElement>(':not(.sr, .sr *)')].reduce((most, e) => (e.clientWidth ? Math.max(most, e.scrollWidth / e.clientWidth) : most), 1);

/** Draws a heading just small enough for its longest word (data-whole, shell.css, has none break). */
function fit(heading: HTMLElement): void {
  heading.style.fontSize = heading.style.lineHeight = '';
  heading.toggleAttribute('data-whole', true);
  if (over(heading) === 1) return;
  const drawn = getComputedStyle(heading);
  const [usual, line] = [parseFloat(drawn.fontSize), parseFloat(drawn.lineHeight) / parseFloat(drawn.fontSize)];
  if (line) heading.style.lineHeight = String(line);
  // More than once, since an icon or a gap beside the words doesn't shrink with them.
  for (let size = usual, i = 0; i < 6 && size > usual * LEAST && over(heading) > 1; i++) {
    size = Math.max(usual * LEAST, Math.floor((size / over(heading)) * 10) / 10);
    heading.style.fontSize = `${size}px`;
  }
  if (over(heading) > 1) heading.removeAttribute('data-whole');
}

/**
 * On a phone at the accessibility text sizes, has no heading in this break inside a word: a sheet's heading has the ×
 * beside it, and a popup's a pencil too, which leaves a word such as Unscheduled no line it fits at its full size. Read
 * again as its words, its width or the text's size change.
 */
export function useWholeWords(ref: RefObject<HTMLElement | null>, phone: boolean): void {
  const on = useLargeText() && phone;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const all = () => el.querySelectorAll<HTMLElement>('h2, h3, h4').forEach(fit);
    all();
    const said = new MutationObserver(all);
    said.observe(el, { childList: true, characterData: true, subtree: true });
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(all);
    sized?.observe(el);
    const unwatch = watchTextSize(all);
    return () => {
      said.disconnect();
      sized?.disconnect();
      unwatch();
    };
  }, [ref, on]);
}
