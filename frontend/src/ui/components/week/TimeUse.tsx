// How a week's time is used, on desktop Week: the week-fit ring with what's planned and what's free of the hours
// available, a bar of how the busy time splits by kind and events, and the week's warnings, then what changed since the
// week was planned. The figures are weekNumbers', as every screen's are.

import type { ReactNode } from 'react';
import { formatMinutes } from '../../../core/dates';
import { fitState, KIND_LABELS, numbersWords } from '../../../core/weekNumbers';
import type { NumberKind, WeekNumbers } from '../../../core/weekNumbers';
import { FitRing } from './FitRing';
import { Icon } from '../ds/Icon';
import './week.css';

/** Each kind's colour in a bar or a legend. */
export const KIND_SEG: Record<NumberKind, string> = { project: 'seg-project', practice: 'seg-practice', one_off: 'seg-maint' };

/** The kinds, then the events when there are any, with their minutes, in the order every screen names them. */
export function weekSegments(n: WeekNumbers) {
  return [
    ...KIND_LABELS.map(({ kind, label }) => ({ label, cls: KIND_SEG[kind], min: n.planned[kind] })),
    ...(n.events ? [{ label: 'Events', cls: 'seg-events', min: n.events }] : []),
  ];
}

/** How the week's busy time splits: what's planned by kind, then the events. How full the week is is the ring's. */
export function WeekBar(props: { numbers: WeekNumbers }) {
  const n = props.numbers;
  const segs = weekSegments(n);
  const scale = Math.max(1, n.planned.total + n.events);
  return (
    <div className="capbar" role="img" aria-label={`${segs.map((g) => `${g.label} ${formatMinutes(g.min)}`).join(', ')}, ${numbersWords(n).rest}`}>
      {segs.map((g) => (
        <span key={g.cls} className={g.cls} style={{ width: `${Math.round((g.min / scale) * 100)}%` }} />
      ))}
    </div>
  );
}

export function TimeUse(props: {
  numbers: WeekNumbers;
  alerts: readonly { title: string; text: string }[];
  /** The card's last line. */
  foot?: ReactNode;
}) {
  const n = props.numbers;
  const words = numbersWords(n);
  return (
    <section className="card stack" aria-label="How this week's time is used">
      <div className="stack8">
        <div className="timeuse">
          <FitRing share={n.share} state={fitState(n, false)} large />
          <span className="capnum">{words.planned}</span>{' '}
          <span className={n.free < 0 ? 'tufree weekover' : 'tufree'}>
            {n.free < 0 && <Icon name="warning" size={16} className="fwarn" />}
            {words.rest}
          </span>
        </div>
        <WeekBar numbers={n} />
        <div className="legend">
          {weekSegments(n).map((g) => (
            <span key={g.cls}>
              <i className={g.cls} />
              {`${g.label} ${formatMinutes(g.min)}`}
            </span>
          ))}
        </div>
      </div>
      {props.alerts.map((a) => (
        <div key={a.title} className="warn" role="status">
          <div>
            <div className="strong">{a.title}</div>
            <div>{a.text}</div>
          </div>
        </div>
      ))}
      {props.foot}
    </section>
  );
}
