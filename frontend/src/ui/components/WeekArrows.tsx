// The way through time on a page that steps by the week or the day: arrows either side of what's shown, and the way back
// once somewhere else is showing. No limit either way unless given one; at a limit its arrow stays in the Tab order and
// says it can't go further, so focus is never dropped as the last step is taken.

import type { ReactNode } from 'react';
import { addDays, addWeeks } from '../../core/dates';
import type { LocalDate } from '../../core/types';
import { Button } from './ds/Button';

/** The arrows, with the week or day shown between them, what comes after them, and the way back: This week, or Today. */
export function TimeNav(props: { unit: 'week' | 'day'; onPrevious: (() => void) | null; onNext: (() => void) | null; onBack?: (() => void) | null; children?: ReactNode; after?: ReactNode }) {
  const { unit, onPrevious, onNext, onBack } = props;
  return (
    <span className="row wkarrows" role="group" aria-label={`Change ${unit}`}>
      <Button variant="icon" icon="chevron-left" label={`Previous ${unit}`} type="button" disabled={!onPrevious} onClick={() => onPrevious?.()} />
      {props.children}
      <Button variant="icon" icon="chevron-right" label={`Next ${unit}`} type="button" disabled={!onNext} onClick={() => onNext?.()} />
      {props.after}
      {onBack && (
        <Button size="compact" type="button" onClick={onBack}>
          {unit === 'week' ? 'This week' : 'Today'}
        </Button>
      )}
    </span>
  );
}

interface Steps {
  unit: 'week' | 'day';
  at: LocalDate;
  current: LocalDate;
  go(to: LocalDate): void;
  first?: LocalDate | undefined;
  last?: LocalDate | undefined;
  label?: ReactNode;
  after?: ReactNode;
}

function Arrows(props: Steps) {
  const { unit, at, current, go, first, last } = props;
  const step = (n: number) => () => go(unit === 'week' ? addWeeks(at, n) : addDays(at, n));
  return (
    <TimeNav unit={unit} onPrevious={first && at <= first ? null : step(-1)} onNext={last && at >= last ? null : step(1)} onBack={at === current ? null : () => go(current)} after={props.after}>
      {props.label}
    </TimeNav>
  );
}

/**
 * first and last: the only weeks to go to, by their Mondays, such as while placing planning. label goes between the
 * arrows, and after, whose width changes from week to week, past them, so neither arrow moves under the pointer.
 */
export function WeekArrows(props: { week: LocalDate; current: LocalDate; onWeek(week: LocalDate): void; first?: LocalDate; last?: LocalDate; label?: ReactNode; after?: ReactNode }) {
  return <Arrows unit="week" at={props.week} current={props.current} go={props.onWeek} first={props.first} last={props.last} label={props.label} after={props.after} />;
}

/** Any day up to last, such as today. */
export function DayArrows(props: { day: LocalDate; today: LocalDate; onDay(day: LocalDate): void; last?: LocalDate }) {
  return <Arrows unit="day" at={props.day} current={props.today} go={props.onDay} last={props.last} />;
}
