// Time across weeks (docs/design.md), for Plan, planning's Projects step and Goals. TimelineAxis names the months, this week
// and the stretch over the tracks; TimelineTrack is one row's track, on its --wash: a line at each month, the stretch's band,
// the span, this week's column, milestone diamonds and the today line; TimelineKey names the marks. The band and the column
// look different, since they're different things: the band is the card's colour on the track, the column a wash over it,
// each between 1px lines. A row's words are the screen's own, beside or over its track.

import type { ReactNode } from 'react';
import { addDays, diffDays as daysBetween, formatMonth } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { diamondClass, TimelineDiamond } from '../MilestoneDiamond';
import type { DiamondState } from '../MilestoneDiamond';
import { axisMonths } from '../TimelineBar';
import './parts.css';

/** The days a timeline covers, first to last. */
interface Days {
  start: LocalDate;
  end: LocalDate;
}

/** Where a day falls along the timeline, as a percentage of its width. */
export const along = (start: LocalDate, end: LocalDate, day: LocalDate) =>
  Math.max(0, Math.min(100, (daysBetween(start, day) / Math.max(1, daysBetween(start, end) + 1)) * 100));

/** From the start of one day to the end of another, kept within the timeline, or null when they're outside it. */
function across(days: Days, from: LocalDate, to: LocalDate) {
  if (to < days.start || from > days.end || to < from) return null;
  const left = along(days.start, days.end, from);
  return { left: `${left}%`, width: `${along(days.start, days.end, addDays(to, 1)) - left}%` };
}

/** A month starting past here has no room for its name, which would hang over the edge. */
const LAST_LABEL = 92;

/** The months over the tracks, with This week and the stretch named over their column and band. */
export function TimelineAxis(props: Days & { thisWeek?: LocalDate; band?: { from: LocalDate; to: LocalDate; label: string } }) {
  const { start, end, thisWeek: week, band } = props;
  const pos = (day: LocalDate) => along(start, end, day);
  const weekAt = week && across(props, week, addDays(week, 6)) ? (pos(week) + pos(addDays(week, 7))) / 2 : null;
  const months = axisMonths(props);
  // An axis starting mid-month, as a first plan's does, names that month at its start, where the next leaves it room.
  const named = months[0] && pos(months[0]) < 10 ? months : [start, ...months];
  return (
    <div className={`tlaxis${weekAt !== null || band ? ' named' : ''}`} aria-hidden="true">
      {weekAt !== null && (
        // Kept inside the card where the week sits at the axis's start.
        <b className={weekAt < 10 ? undefined : 'mid'} style={{ left: weekAt < 10 ? 0 : `${weekAt}%` }}>
          This week
        </b>
      )}
      {band && <b style={{ left: `${pos(band.from)}%` }}>{band.label}</b>}
      {named
        .filter((m) => pos(m) <= LAST_LABEL)
        .map((m) => (
          <span key={m} style={{ left: `${pos(m)}%` }}>
            {formatMonth(m)}
          </span>
        ))}
    </div>
  );
}

export function TimelineTrack(
  props: Days & {
    /** Null when it's off the timeline. */
    today: LocalDate | null;
    /** The work's dates. Cut square where it runs on past the timeline. */
    span?: { from: LocalDate; to: LocalDate };
    marks?: readonly { key: string; at: LocalDate; state?: DiamondState }[];
    /** This week's Monday: its column takes the wash. */
    thisWeek?: LocalDate;
    /** The stretch being planned, first day to last. */
    band?: { from: LocalDate; to: LocalDate };
    /** Named, a group of its own controls; otherwise hidden from screen readers, whose row says what it draws. */
    label?: string;
    className?: string;
    /** Drawn over the track by the row itself, such as diamonds that drag, placed with `along`. */
    children?: ReactNode;
  },
) {
  const { start, end, span, band, thisWeek: week } = props;
  const pos = (day: LocalDate) => along(start, end, day);
  const spanAt = span && across(props, span.from < start ? start : span.from, span.to > end ? end : span.to);
  const bandAt = band && across(props, band.from, band.to);
  const weekAt = week && across(props, week, addDays(week, 6));
  return (
    <div className={`tltrack${props.className ? ` ${props.className}` : ''}`} {...(props.label ? { role: 'group', 'aria-label': props.label } : { 'aria-hidden': true })}>
      {bandAt && <span className="tlband" style={bandAt} />}
      {axisMonths(props).map((m) => (
        <i key={m} className="tltick" style={{ left: `${pos(m)}%` }} />
      ))}
      {spanAt && <span className={`tlspan${span!.from < start ? ' before' : ''}${span!.to > end ? ' after' : ''}`} style={spanAt} />}
      {/* Over the span, which shows through it. */}
      {weekAt && <i className="tlweek" style={weekAt} />}
      {props.marks?.map((m) => <TimelineDiamond key={m.key} percent={pos(m.at)} {...(m.state ? { state: m.state } : {})} />)}
      {/* Through the middle of the day. */}
      {props.today && <i className="tltoday" style={{ left: `${(pos(props.today) + pos(addDays(props.today, 1))) / 2}%` }} />}
      {props.children}
    </div>
  );
}

/** The key's words, in its one order, each with its diamonds: Overdue and Project end are solid in the plan, hollow when not. */
const KEY: readonly [string, readonly DiamondState[]][] = [
  ['In this plan', [{ on: true }]],
  ['Not in this plan', [{}]],
  ['Done', [{ met: true }]],
  ['Overdue', [{ on: true, late: true }, { late: true }]],
  ['Project end', [{ on: true, done: true }, { done: true }]],
];

/** Which of the key's diamonds one drawn is: an overdue Project end is both. */
function keyMarks({ on, met, late, done }: DiamondState): DiamondState[] {
  if (done) return [{ on, done }, ...(late ? [{ on, late }] : [])];
  return met ? [{ met }] : [{ on, late }];
}

/**
 * The one key for every timeline (Plan, planning's Projects step, Goals): the diamonds drawn, as they're drawn, then the
 * today line, in one order and one set of words, listing only the marks drawn. Hidden from screen readers: each row's
 * name says its marks in words.
 */
export function TimelineKey(props: { marks: Iterable<DiamondState>; today?: boolean }) {
  const drawn = new Set([...props.marks].flatMap(keyMarks).map(diamondClass));
  return (
    <ul className="tlkey" aria-hidden="true">
      {KEY.map(([word, states]) => {
        const marks = states.filter((s) => drawn.has(diamondClass(s)));
        return (
          marks.length > 0 && (
            <li key={word}>
              {marks.map((s) => (
                <span key={diamondClass(s)} className="tlkeydia">
                  <TimelineDiamond state={s} percent={50} />
                </span>
              ))}
              {word}
            </li>
          )
        );
      })}
      {props.today && (
        <li>
          <span className="tlkeydia">
            <i className="tlkeytoday" />
          </span>
          Today
        </li>
      )}
    </ul>
  );
}
