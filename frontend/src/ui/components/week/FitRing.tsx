// The week-fit meter: an arc on a track that fills clockwise from 12 o'clock with the share of the week's open time
// used, and sweeps to each new share. Blue while there's room; amber where a screen asks for Nearly full; past full,
// the whole ring red with a thin line inside for how far over, up to a second lap. The words beside it say all of
// this, so the ring is hidden from screen readers.

import type { FitState } from '../../../core/weekNumbers';
import './week.css';

const R = 15;
const C = 2 * Math.PI * R;
/** A stroke dash filling a share of the circle. Lengths rather than pathLength, which older WebKit ignores on circles. */
const dash = (share: number) => `${(Math.max(0, Math.min(1, share)) * C).toFixed(2)} ${C.toFixed(2)}`;

export function FitRing(props: {
  share: number;
  state: FitState;
  /** A change shown before it's made, such as what a selection would add, drawn pale after the fill. */
  extra?: number;
  large?: boolean;
}) {
  const { share, state } = props;
  const extra = state === 'over' ? 0 : Math.max(0, Math.min(props.extra ?? 0, 1 - share));
  return (
    <svg className={`fitring ${state}${props.large ? ' large' : ''}`} viewBox="0 0 36 36" aria-hidden="true">
      <circle className="ftrack" cx="18" cy="18" r={R} />
      {extra > 0 && <circle className="fnew" cx="18" cy="18" r={R} strokeDasharray={dash(share + extra)} />}
      <circle className="ffill" cx="18" cy="18" r={R} strokeDasharray={dash(state === 'over' ? 1 : share)} />
      {state === 'over' && <circle className="flap" cx="18" cy="18" r={R} strokeDasharray={dash(share - 1)} />}
    </svg>
  );
}
