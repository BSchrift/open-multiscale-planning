// How a week's time is used, on desktop Week: the week-fit ring with what's planned and what's free, the fit bar of the two
// by kind, each kind's time and the events' in words, and the week's warnings, then what changed since the week was planned. The figures are weekNumbers', as every screen's are.

import type { ReactNode } from 'react';
import { formatMinutes } from '../../../core/dates';
import { fitState, KIND_LABELS, numbersWords } from '../../../core/weekNumbers';
import type { NumberKind, WeekNumbers } from '../../../core/weekNumbers';
import { FitBar } from './FitBar';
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
        <FitBar numbers={n} state={fitState(n, false)} />
        <div className="legend">
          {weekSegments(n).map((g) => (
            <span key={g.cls}>
              <i className={g.cls} />
              {g.label} {formatMinutes(g.min)}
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
