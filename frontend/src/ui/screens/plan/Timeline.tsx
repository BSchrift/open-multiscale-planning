// The parts of a stretch's timeline: this week's place in it, and an aim's week beside it.

import { addDays } from '../../../core/dates';
import type { Stretch } from '../../../core/plan';
import type { LocalDate } from '../../../core/types';
import { axisPercent } from '../../components/TimelineBar';
import type { WeekAim } from './model';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** This week's column on the stretch's timeline, as percents, or null when the week is outside it. */
export function weekColumn(st: Stretch, week: LocalDate) {
  const end = addDays(week, 7);
  if (end <= st.start || week > st.end) return null;
  const left = axisPercent(st, week < st.start ? st.start : week);
  return { left, width: axisPercent(st, end > st.end ? addDays(st.end, 1) : end) - left };
}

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
