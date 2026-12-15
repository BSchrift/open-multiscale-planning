// Arrows to any week, with no limit either way unless given one, and This week whenever another week is showing. Done's
// arrows step a day in the same way, with Today. Given a label, such as the week's dates, it sits between the arrows.

import type { ReactNode } from 'react';
import { addDays, addWeeks } from '../../core/dates';
import type { LocalDate } from '../../core/types';
import { Button } from './ds/Button';
import { Icon } from './ds/Icon';

interface Steps {
  unit: 'week' | 'day';
  at: LocalDate;
  current: LocalDate;
  go(to: LocalDate): void;
  first?: LocalDate | undefined;
  last?: LocalDate | undefined;
  label?: ReactNode;
}

function Arrows(props: Steps) {
  const { unit, at, current, go, first, last } = props;
  const step = (n: number) => (unit === 'week' ? addWeeks(at, n) : addDays(at, n));
  return (
    <span className="row wkarrows" role="group" aria-label={`Change ${unit}`}>
      <button className="icon" type="button" aria-label={`Previous ${unit}`} title={`Previous ${unit}`} disabled={!!first && at <= first} onClick={() => go(step(-1))}>
        <Icon name="chevron-left" />
      </button>
      {props.label}
      <button className="icon" type="button" aria-label={`Next ${unit}`} title={`Next ${unit}`} disabled={!!last && at >= last} onClick={() => go(step(1))}>
        <Icon name="chevron-right" />
      </button>
      {at !== current && (
        <Button size="compact" type="button" onClick={() => go(current)}>
          {unit === 'week' ? 'This week' : 'Today'}
        </Button>
      )}
    </span>
  );
}

/** first and last: the only weeks to go to, by their Mondays, such as while placing planning. */
export function WeekArrows(props: { week: LocalDate; current: LocalDate; onWeek(week: LocalDate): void; first?: LocalDate; last?: LocalDate; label?: ReactNode }) {
  return <Arrows unit="week" at={props.week} current={props.current} go={props.onWeek} first={props.first} last={props.last} label={props.label} />;
}

/** Any day up to last, such as today. */
export function DayArrows(props: { day: LocalDate; today: LocalDate; onDay(day: LocalDate): void; last?: LocalDate }) {
  return <Arrows unit="day" at={props.day} current={props.today} go={props.onDay} last={props.last} />;
}
