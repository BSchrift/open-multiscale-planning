// How a week's time is used, on desktop Week: what's planned and what's free of the hours available, a bar of what's
// planned by kind and the events, and the week's warnings. The figures are weekNumbers', as every screen's are.

import { formatMinutes } from '../../../core/dates';
import { KIND_LABELS, numbersWords } from '../../../core/weekNumbers';
import type { NumberKind, WeekNumbers } from '../../../core/weekNumbers';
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

/** The week's hours available as a bar: what's planned by kind, then the events, then what's free. */
export function WeekBar(props: { numbers: WeekNumbers }) {
  const n = props.numbers;
  const segs = weekSegments(n);
  const scale = Math.max(1, n.available, n.planned.total + n.events);
  return (
    <div className="capbar" role="img" aria-label={`${segs.map((g) => `${g.label} ${formatMinutes(g.min)}`).join(', ')}, ${numbersWords(n).rest}`}>
      {segs.map((g) => (
        <span key={g.cls} className={g.cls} style={{ width: `${Math.round((g.min / scale) * 100)}%` }} />
      ))}
    </div>
  );
}

export function TimeUse(props: { numbers: WeekNumbers; alerts: readonly { title: string; text: string }[] }) {
  const n = props.numbers;
  const words = numbersWords(n);
  return (
    <section className="card stack" aria-label="How this week's time is used">
      <div className="stack8">
        <div className="timeuse">
          <span className="capnum">{words.planned}</span> <span className={n.free < 0 ? 'tufree weekover' : 'tufree'}>{words.rest}</span>
        </div>
        <WeekBar numbers={n} />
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
    </section>
  );
}
