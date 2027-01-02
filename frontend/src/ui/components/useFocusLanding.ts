import { useEffect, useRef } from 'react';
import { giveBack } from './giveBack';

type Find = () => HTMLElement | null | undefined;

/**
 * For a control that takes itself away, such as a row's Remove or a question's answer: call land() with where
 * focus should go. Once the control has gone and focus has fallen to the page (or to a container around that
 * place), it moves there. It's forgotten at the next key or press, so it never pulls focus later. With `still` the page
 * doesn't scroll to it, for a place already in view that the browser would scroll to all the same, as one that's stuck.
 * With `again` it isn't forgotten once it has landed, for a place that's drawn again elsewhere as what changed is read.
 * With `back` the place is the button that opened what has closed (giveBack.ts).
 */
export function useFocusLanding() {
  const target = useRef<{ find: Find; still: boolean; again: boolean; back: boolean } | null>(null);
  useEffect(() => {
    const forget = () => {
      target.current = null;
    };
    // Capture runs before the control's own handler, so the press that calls land() doesn't clear it.
    document.addEventListener('keydown', forget, true);
    document.addEventListener('pointerdown', forget, true);
    return () => {
      document.removeEventListener('keydown', forget, true);
      document.removeEventListener('pointerdown', forget, true);
    };
  }, []);
  useEffect(() => {
    if (!target.current) return;
    const { find, still, again, back } = target.current;
    // A tap on phone WebKit focuses the page around the control rather than the control, from the start, so the
    // place may not have arrived yet.
    const place = find();
    const active = document.activeElement;
    if (!place || (active && active !== document.body && !active.contains(place))) return;
    if (!again) target.current = null;
    if (active !== place) (back ? giveBack(place, { preventScroll: still }) : place.focus({ preventScroll: still }));
  });
  return (find: Find, { still = false, again = false, back = false } = {}) => {
    target.current = { find, still, again, back };
  };
}
