// The week-fit ring, larger for a moment as someone adds to the week in planning: it grows out of the small ring, sweeps
// to the share now with what was added in its middle, and fades as it shrinks back, 650ms in all. The part added is
// drawn thicker, after what was there before drawn paler, and never too short to see, since half an hour is about half
// a percent of a week. It ends where the small ring does. Another add while it shows carries on from what's drawn and
// starts its time again. It takes no taps or focus, and screen readers skip it: the message for the add, or Does it
// fit's words, say the same.

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatMinutes } from '../../../core/dates';
import type { Minutes } from '../../../core/types';
import type { FitState } from '../../../core/weekNumbers';
import { ms } from '../../app/motion';
import { dash, R, round } from './FitRing';
import './week.css';

export interface Fit {
  share: number;
  state: FitState;
}

/** One add: the ring as it was and as it is, and the minutes between. `n` tells it from the one before. */
export interface FitAdd {
  n: number;
  minutes: Minutes;
  from: Fit;
  to: Fit;
}

/** The shortest the added part is drawn, as a share of the circle, reaching back over what was there before. */
const SEEN = 0.05;
/** The least it ends at, with next to nothing in the week or just past full. */
const LEAST = 0.025;
/** What's left between it and what was there before, so they're told apart by more than their tone. */
const SPLIT = 0.012;
/** How far the ring keeps from the window's edges and what it keeps off, in pixels. */
const GAP = 8;

/** The arcs: what was there before, how far over, and where the added part starts and how long it is, on the ring or, past full, on the line inside it. */
function arcs({ from, to }: Pick<FitAdd, 'from' | 'to'>) {
  const lap = to.state === 'over' ? 1 : 0;
  const end = Math.max(LEAST, Math.min(1, to.share - lap));
  const start = Math.max(0, Math.min(from.share - lap, end - SEEN));
  return { state: to.state, lap, before: lap || start - SPLIT, over: lap && to.share - 1, start, added: end - start };
}

/** ring: the small ring it grows from. off: what it never covers, such as the row just added. */
export function FitPop(props: { add: FitAdd; ring(): Element | null; off(): Element | null; onGone(): void }) {
  const { add } = props;
  const el = useRef<HTMLDivElement>(null);
  const [root] = useState(() => document.querySelector<HTMLElement>('[data-layout]') ?? document.body);
  // Drawn first with nothing added yet, in the colour the week had, and past full, as full as it was.
  const [drawn, setDrawn] = useState(() => {
    const to = arcs(add);
    return { ...to, state: add.from.state, before: to.lap ? add.from.share : to.before, over: to.lap && add.from.share - 1, added: 0 };
  });
  /** Where its middle was and how it was drawn when the next add took over. */
  const was = useRef<{ x: number; y: number; opacity: string; transform: string } | null>(null);

  useLayoutEffect(() => {
    const box = el.current!;
    const small = props.ring()?.getBoundingClientRect();
    if (!small || typeof box.animate !== 'function') return props.onGone();
    const half = box.offsetWidth / 2 + GAP;
    // Below the status bar, where the flow starts at the accessibility text sizes, with the small ring scrolled away.
    const top = props.ring()!.closest('.flowpane')?.getBoundingClientRect().top ?? 0;
    const [ringX, ringY] = [small.left + small.width / 2, small.top + small.height / 2];
    // Where it first showed, for as long as it shows, though the small ring moves along as the words beside it change.
    const last = was.current;
    const x = last?.x ?? Math.max(half, Math.min(innerWidth - half, ringX));
    let y = last?.y ?? Math.max(top + half, Math.min(innerHeight - half, ringY));
    const off = props.off()?.getBoundingClientRect();
    if (off && off.left < x + half && off.right > x - half && off.top < y + half && off.bottom > y - half) {
      y = off.bottom + half;
      if (y + half > innerHeight) return props.onGone();
    }
    Object.assign(box.style, { left: `${x}px`, top: `${y}px` });
    // Read before the new share is drawn, so the arcs have somewhere to sweep from.
    void getComputedStyle(box.querySelector('.ffill')!).strokeDasharray;
    setDrawn(arcs(add));
    const [appears, sweeps, fades] = [ms('--dur-fast'), ms('--dur-slow'), ms('--dur-medium')];
    const duration = sweeps + 2 * fades;
    const easing = getComputedStyle(box).getPropertyValue('--ease').trim() || 'ease-out';
    // Out of the small ring and back into it while that's in sight, and in its own place while it isn't.
    const seen = document.elementFromPoint?.(ringX, ringY)?.closest('.fitbar, .fitline');
    const away = { opacity: 0, transform: `translate(${seen ? ringX - x : 0}px, ${seen ? ringY - y : 0}px) scale(${small.width / box.offsetWidth})` };
    const start = last ? { opacity: last.opacity, transform: `translateY(${last.y - y}px) ${last.transform.replace('none', '')}` } : away;
    const whole = { opacity: 1, transform: 'none' };
    // It fades in the second half of its shrink, so it covers the small ring until it's near its size.
    const going = { opacity: 1, offset: 1 - fades / 2 / duration };
    const run = box.animate([{ ...start, easing }, { ...whole, offset: appears / duration }, { ...whole, offset: 1 - fades / duration }, going, away], duration);
    run.finished.then(props.onGone, () => undefined);
    return () => {
      const { opacity, transform } = getComputedStyle(box);
      was.current = { x, y, opacity, transform };
      run.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [add.n]);

  const said = `+${formatMinutes(add.minutes)}`;
  return createPortal(
    <div ref={el} className={add.n > 1 ? 'fitpop again' : 'fitpop'} aria-hidden="true">
      <svg className={`fitring ${drawn.state}`} viewBox="-0.5 -0.5 37 37">
        <circle className="ftrack" cx="18" cy="18" r={R} />
        <circle className="ffill" cx="18" cy="18" r={R} strokeDasharray={dash(drawn.before)} />
        <circle className="flap" cx="18" cy="18" r={R} strokeDasharray={dash(drawn.over)} />
        {/* A new one once over, so it never sweeps back round the ring to the line inside. */}
        <circle key={drawn.lap} className="fadd" cx="18" cy="18" r={R} strokeDasharray={dash(drawn.added)} strokeDashoffset={-round(drawn.start)} />
        <text x="18" y="18" textAnchor="middle" dominantBaseline="central" transform="rotate(90 18 18)" fontSize={Math.min(6.5, 37 / said.length)}>
          {said}
        </text>
      </svg>
    </div>,
    root,
  );
}
