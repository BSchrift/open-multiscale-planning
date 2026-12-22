// A section that opens and closes in place, under the button whose aria-expanded says which: its height eases between
// none and its content's (styles/motion.css). Its content is drawn while it's open, and while it closes, inert, so
// nothing in it takes focus or is read as it goes. Closed, it stays in the page, hidden and inert, for the button's
// aria-controls to name. With reduced motion, or where nothing moves, it opens and closes at once.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { still } from '../../app/motion';

/** Opening starts shut for one layout, unpainted, so the browser has a height to ease from. */
type Phase = 'closed' | 'start' | 'opening' | 'open' | 'closing';

/**
 * The gap a flex column puts beside the fold once it shows, which it takes back below itself while shut, so what's below
 * doesn't jump and what's in it starts where it ends. A grid's gap can't be taken back, so in a grid it shows and goes as
 * the fold starts to open and finishes shutting.
 */
function gapBeside(fold: HTMLElement): number {
  const parent = fold.parentElement;
  if (!parent || !(fold.previousElementSibling || fold.nextElementSibling)) return 0;
  const style = getComputedStyle(parent);
  const column = style.display.endsWith('flex') && style.flexDirection.startsWith('column');
  return column ? parseFloat(style.rowGap) || 0 : 0;
}

/** `className` goes on the box that holds the content, as on the element the content would have been put in. */
export function Fold(props: { open: boolean; children: ReactNode; id?: string; className?: string }) {
  const { open } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>(open ? 'open' : 'closed');
  // A tap while it moves turns it around from where it is.
  const now: Phase = open ? (phase === 'closed' ? 'start' : phase === 'closing' ? 'opening' : phase) : phase === 'closed' ? phase : 'closing';
  if (now !== phase) setPhase(now);
  const settled = useRef(0);

  useLayoutEffect(() => {
    const el = ref.current;
    const turn = ++settled.current;
    if (!el || phase === 'open' || phase === 'closed') return;
    const end = phase === 'closing' ? 'closed' : 'open';
    if (still()) return setPhase(end);
    if (phase === 'start' || phase === 'closing') el.style.setProperty('--fold-gap', `${gapBeside(el)}px`);
    if (phase === 'start') {
      // Reading the style lays it out shut, so the change to open is one the browser eases.
      void getComputedStyle(el).gridTemplateRows;
      return setPhase('opening');
    }
    const moving = [el, el.firstElementChild].flatMap((box) => box?.getAnimations?.() ?? []);
    if (!moving.length) return setPhase(end);
    // A motion cut short, as when its page is hidden while it moves, ends it too; one turned around has a later turn.
    void Promise.allSettled(moving.map((a) => a.finished)).then(() => turn === settled.current && setPhase(end));
  }, [phase]);

  const drawn = phase !== 'closed';
  return (
    <div
      ref={ref}
      className="foldbox"
      id={props.id}
      data-shut={phase === 'opening' || phase === 'open' ? undefined : ''}
      data-moving={phase === 'start' || phase === 'opening' || phase === 'closing' ? '' : undefined}
      hidden={!drawn}
      inert={!drawn || phase === 'closing'}
    >
      <div className={props.className ? `foldin ${props.className}` : 'foldin'}>{drawn && props.children}</div>
    </div>
  );
}
