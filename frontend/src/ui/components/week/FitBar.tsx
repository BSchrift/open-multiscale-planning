// How full a week is, drawn one way everywhere: a bar of what's planned, by kind, on a track of the week's open time. Named
// against the total it's drawn against ('13 hours 45 minutes planned of 67 hours'), or, `apart`, hidden beside words that
// say the same. Past full, the bar is all fill and the words beside it say how far over.

import { numbersWords } from '../../../core/weekNumbers';
import type { FitState, WeekNumbers } from '../../../core/weekNumbers';
import type { Minutes } from '../../../core/types';
import { Meter } from '../ds/Parts';

export function FitBar(props: { numbers: WeekNumbers; state: FitState; /** A change shown before it's made, drawn pale after the fill. */ extra?: Minutes; apart?: boolean }) {
  const { numbers: n, state } = props;
  const { project, practice, one_off } = n.planned;
  const open = Math.max(1, n.planned.total, n.planned.total + n.free);
  return (
    <span className={`fitmeter ${state}`}>
      <Meter
        label="Planned this week"
        now={n.planned.total}
        max={open}
        parts={{ project, practice, oneoff: one_off }}
        {...(props.extra ? { extra: props.extra } : {})}
        said={numbersWords(n).said}
        apart={props.apart}
      />
    </span>
  );
}
