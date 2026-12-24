// The parts of a stretch's timeline: its months, a project's track in it, its key, and an aim's week beside it.

import { addDays, formatMonth } from '../../../core/dates';
import type { Stretch } from '../../../core/plan';
import type { LocalDate } from '../../../core/types';
import { MilestoneDiamond, TimelineDiamond } from '../../components/MilestoneDiamond';
import { axisMonths, axisPercent } from '../../components/TimelineBar';
import type { StretchRow, WeekAim } from './model';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** This week's column on the stretch's timeline, as percents, or null when the week is outside it. */
export function weekColumn(st: Stretch, week: LocalDate) {
  const end = addDays(week, 7);
  if (end <= st.start || week > st.end) return null;
  const left = axisPercent(st, week < st.start ? st.start : week);
  return { left, width: axisPercent(st, end > st.end ? addDays(st.end, 1) : end) - left };
}

/** A row's track: the project's span inside the stretch, its milestones, this week's column and today's line. The
 * words are the row's. */
export function Track(props: { row: StretchRow; st: Stretch; on: string; week: LocalDate }) {
  const { row, st } = props;
  const { project } = row.plan;
  const pos = (d: string) => axisPercent(st, d);
  const from = project.start > st.start ? project.start : st.start;
  const to = project.end < st.end ? project.end : st.end;
  const left = pos(from);
  const cls = `stbar${project.start < st.start ? ' before' : ''}${project.end > st.end ? ' after' : ''}`;
  const col = weekColumn(st, props.week);
  return (
    <div className="gtrack sttrack" aria-hidden="true">
      {axisMonths(st).map((m) => (
        <i key={m} className="gtick" style={{ left: `${pos(m)}%` }} />
      ))}
      {from <= to && <span className={cls} style={{ left: `${left}%`, width: `${Math.max(0, pos(addDays(to, 1)) - left)}%` }} />}
      {/* Over the span, which shows through it. */}
      {col && <i className="stweek" style={{ left: `${col.left}%`, width: `${col.width}%` }} />}
      {row.marks.map((m) => (
        <TimelineDiamond key={m.key} percent={pos(m.date)} state={m.state} />
      ))}
      {/* Today's line runs through the middle of today. */}
      <i className="gtoday sttoday" style={{ left: `${(pos(props.on) + pos(addDays(props.on, 1))) / 2}%` }} />
    </div>
  );
}

export function Axis(props: { st: Stretch; week: LocalDate }) {
  const col = weekColumn(props.st, props.week);
  return (
    <div className="staxis" aria-hidden="true">
      {col && (
        <b className="staxisweek" style={{ left: `${col.left + col.width / 2}%` }}>
          This week
        </b>
      )}
      {axisMonths(props.st).map((m) => (
        <span key={m} style={{ left: `${axisPercent(props.st, m)}%` }}>
          {formatMonth(m)}
        </span>
      ))}
    </div>
  );
}

export const Legend = () => (
  <div className="stlegend small" aria-hidden="true">
    <span>
      <MilestoneDiamond state={{ on: true }} />
      Milestone
    </span>
    <span>
      <MilestoneDiamond state={{ met: true }} />
      Done
    </span>
    <span>
      <MilestoneDiamond state={{ on: true, late: true }} />
      Late
    </span>
    <span>
      <MilestoneDiamond state={{ on: true, done: true }} />
      Project end
    </span>
    <span>
      <i className="sttodaykey" />
      Today
    </span>
  </div>
);

/** An aim's week on desktop: done solid, planned striped, the aim as a tick. Its words are beside it and in the row's name. */
export function AimBar(props: { aim: WeekAim; practice?: boolean }) {
  const { aim, done, ahead } = props.aim;
  const pct = (n: number) => `${(n / Math.max(aim, done + ahead, 1)) * 100}%`;
  return (
    <span className={`staim${props.practice ? ' pr' : ''}`} aria-hidden="true">
      <span className="stdone" style={{ width: pct(done) }} />
      <span className="stplanned" style={{ left: pct(done), width: pct(ahead) }} />
      <span className="stmtick" style={{ left: pct(aim) }} />
    </span>
  );
}
