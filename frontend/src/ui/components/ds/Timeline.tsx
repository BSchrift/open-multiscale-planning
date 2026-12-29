// Time across weeks (docs/design.md), for Plan, planning's Projects step and Goals: an axis of weeks, a track per row
// with its span, milestone diamonds, the today line, the stretch's band and this week's column, and the key that names
// the diamonds. The band and the column look different, since they're different things: the band is the card's colour on
// the track, the column a wash over it, each between 1px lines.

import { diffDays as daysBetween } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { TimelineDiamond } from '../MilestoneDiamond';
import type { DiamondState } from '../MilestoneDiamond';
import './parts.css';

export interface TimelineRow {
  id: string;
  /** Read out: "Kitchen renovation, Nov 2 to Dec 20". */
  name: string;
  kind: 'project' | 'practice' | 'oneoff';
  from: LocalDate;
  to: LocalDate;
  marks?: readonly { at: LocalDate; state: DiamondState; name: string }[];
}

/** Where a day falls along the timeline, as a percentage of its width. */
export const along = (start: LocalDate, end: LocalDate, day: LocalDate) =>
  Math.max(0, Math.min(100, (daysBetween(start, day) / Math.max(1, daysBetween(start, end) + 1)) * 100));

export function Timeline(props: {
  label: string;
  start: LocalDate;
  end: LocalDate;
  /** The weeks' Mondays and their labels, along the axis. */
  weeks: readonly { at: LocalDate; label: string }[];
  today: LocalDate;
  /** This week's Monday: its column takes the wash. */
  thisWeek?: LocalDate;
  /** The stretch being planned, first day to last, with its dates over it: 'Dec 14 to Jan 10'. */
  band?: { from: LocalDate; to: LocalDate; label: string };
  rows: readonly TimelineRow[];
}) {
  const { start, end } = props;
  const pos = (day: LocalDate) => along(start, end, day);
  const week = props.thisWeek;
  const band = props.band;
  const day = 100 / Math.max(1, daysBetween(start, end) + 1);
  return (
    <div className="timeline" role="group" aria-label={props.label}>
      {band && (
        <p className="tlbandlabel">
          <span className="sr">Stretch: </span>
          {band.label}
        </p>
      )}
      <div className="tlaxis" aria-hidden="true">
        {props.weeks.map((w) => (
          <span key={w.at} style={{ left: `${pos(w.at)}%` }}>
            {w.label}
          </span>
        ))}
      </div>
      <div className="tlbody">
        {band && <span className="tlband" aria-hidden="true" style={{ left: `${pos(band.from)}%`, width: `${pos(band.to) + day - pos(band.from)}%` }} />}
        {week && <span className="tlweek" aria-hidden="true" style={{ left: `${pos(week)}%`, width: `${7 * day}%` }} />}
        <span className="tltoday" aria-hidden="true" style={{ left: `${pos(props.today)}%` }} />
        <ul>
          {props.rows.map((row) => (
            <li key={row.id} aria-label={row.name}>
              <span className="tltrack" aria-hidden="true">
                <span className={`tlspan ${row.kind}`} style={{ left: `${pos(row.from)}%`, width: `${Math.max(1, pos(row.to) - pos(row.from))}%` }} />
                {row.marks?.map((m) => <TimelineDiamond key={m.at + m.name} state={m.state} percent={pos(m.at)} />)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const KEY: [DiamondState, string][] = [
  [{ on: true }, 'In this plan'],
  [{}, 'Not in this plan'],
  [{ met: true }, 'Done'],
  [{ on: true, late: true }, 'Overdue'],
  [{ done: true }, 'Project end'],
];

/** The diamonds named, once, beside the timeline. */
export function TimelineKey() {
  return (
    <ul className="tlkey" aria-label="Key">
      {KEY.map(([state, word]) => (
        <li key={word}>
          <span className="tlkeydia" aria-hidden="true">
            <TimelineDiamond state={state} percent={50} />
          </span>
          {word}
        </li>
      ))}
    </ul>
  );
}
