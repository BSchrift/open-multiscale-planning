// The week-fit ring, larger for a moment as someone adds to the week in planning: it grows out of the small ring, sweeps
// from the share before to the share now with what was added in its middle, and fades back into it, 650ms in all. The
// part added is drawn thicker, over what was there before drawn paler, and never too short to see, since half an hour is
// about half a percent of a week. It ends where the small ring does. Another add while it shows carries on from what's
// drawn and starts its time again. It takes no taps or focus, and screen readers skip it: the toast and Does it fit's
// words say the same.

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

/** The shortest the added part is drawn, as a share of the circle. */
const SEEN = 0.05;
/** How far it keeps from the window's edges and the row added, in pixels. */
const GAP = 8;

/** The arcs: how full, how far over, and where the added part starts and how long it is, on the ring or, past full, on the line inside it. */
function arcs({ from, to }: Pick<FitAdd, 'from' | 'to'>) {
  const lap = to.state === 'over' ? 1 : 0;
  const end = Math.max(SEEN, Math.min(1, to.share - lap));
  const start = Math.max(0, Math.min(from.share - lap, end - SEEN));
  return { state: to.state, full: lap || to.share, over: lap && to.share - 1, start, added: end - start };
}

/** ring: the small ring it grows from. row: the row just added, if one was, which it never covers. */
export function FitPop(props: { add: FitAdd; ring(): Element | null; row(): Element | null; onGone(): void }) {
  const { add } = props;
  const el = useRef<HTMLDivElement>(null);
  const [root] = useState(() => document.querySelector<HTMLElement>('[data-layout]') ?? document.body);
  // Drawn first as the week was, with nothing added yet where that will go.
  const [drawn, setDrawn] = useState(() => ({ ...arcs({ from: add.from, to: add.from }), start: arcs(add).start, added: 0 }));
  /** Where its middle is, once placed, and how it was drawn when the next add took over. */
  const at = useRef<{ x: number; y: number } | null>(null);
  const was = useRef<Keyframe | null>(null);

  useLayoutEffect(() => {
    const box = el.current!;
    const small = props.ring()?.getBoundingClientRect();
    if (!small || typeof box.animate !== 'function') return props.onGone();
    const [x, y] = [small.left + small.width / 2, small.top + small.height / 2];
    if (!at.current) {
      const half = box.offsetWidth / 2 + GAP;
      // Below the status bar, where the flow starts at the accessibility text sizes, with the small ring scrolled away.
      const top = props.ring()!.closest('.flowpane')?.getBoundingClientRect().top ?? 0;
      const within = (n: number, from: number, to: number) => Math.max(from + half, Math.min(to - half, n));
      const middle = { x: within(x, 0, innerWidth), y: within(y, top, innerHeight) };
      const row = props.row()?.getBoundingClientRect();
      if (row && row.left < middle.x + half && row.right > middle.x - half && row.top < middle.y + half && row.bottom > middle.y - half) middle.y = within(row.bottom + half, top, innerHeight);
      Object.assign(box.style, { left: `${middle.x}px`, top: `${middle.y}px` });
      at.current = middle;
    }
    // Read before the new share is drawn, so the arcs have somewhere to sweep from.
    void getComputedStyle(box.querySelector('.ffill')!).strokeDasharray;
    setDrawn(arcs(add));
    const [appears, sweeps, fades] = [ms('--dur-fast'), ms('--dur-slow'), ms('--dur-medium')];
    const duration = sweeps + 2 * fades;
    const easing = getComputedStyle(box).getPropertyValue('--ease').trim() || 'ease-out';
    const away = { opacity: 0, transform: `translate(${x - at.current.x}px, ${y - at.current.y}px) scale(${small.width / box.offsetWidth})` };
    const whole = { opacity: 1, transform: 'none' };
    const run = box.animate([{ ...(was.current ?? away), easing }, { ...whole, offset: appears / duration }, { ...whole, offset: 1 - fades / duration }, away], duration);
    run.finished.then(props.onGone, () => undefined);
    return () => {
      const { opacity, transform } = getComputedStyle(box);
      was.current = { opacity, transform };
      run.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [add.n]);

  const said = `+${formatMinutes(add.minutes)}`;
  return createPortal(
    <div ref={el} className="fitpop" aria-hidden="true">
      <svg className={`fitring ${drawn.state}`} viewBox="0 0 36 36">
        <circle className="ftrack" cx="18" cy="18" r={R} />
        <circle className="ffill" cx="18" cy="18" r={R} strokeDasharray={dash(drawn.full)} />
        <circle className="flap" cx="18" cy="18" r={R} strokeDasharray={dash(drawn.over)} />
        <circle className="fadd" cx="18" cy="18" r={R} strokeDasharray={dash(drawn.added)} strokeDashoffset={-round(drawn.start)} />
        <text x="18" y="18" textAnchor="middle" dominantBaseline="central" transform="rotate(90 18 18)" fontSize={Math.min(6.5, 41 / said.length)}>
          {said}
        </text>
      </svg>
    </div>,
    root,
  );
}
