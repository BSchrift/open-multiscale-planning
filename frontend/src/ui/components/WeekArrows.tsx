// The way through time on a page that steps by the week or the day: arrows either side of what's shown, and the way back
// once somewhere else is showing. No limit either way unless given one; at a limit its arrow stays in the Tab order and
// says it can't go further, so focus is never dropped as the last step is taken.

import { useRef } from 'react';
import type { ReactNode } from 'react';
import { addDays, addWeeks } from '../../core/dates';
import type { LocalDate } from '../../core/types';
import { Button } from './ds/Button';

/** The arrows, with the week or day shown between them, and the way back: This week, or Today. */
export function TimeNav(props: { unit: 'week' | 'day'; onPrevious: (() => void) | null; onNext: (() => void) | null; onBack?: (() => void) | null; children?: ReactNode }) {
  const { unit, onPrevious, onNext, onBack } = props;
  const next = useRef<HTMLButtonElement>(null);
  return (
    <span className="row wkarrows" role="group" aria-label={`Change ${unit}`}>
      <Button variant="icon" icon="chevron-left" label={`Previous ${unit}`} type="button" disabled={!onPrevious} onClick={() => onPrevious?.()} />
      {props.children}
      <Button ref={next} variant="icon" icon="chevron-right" label={`Next ${unit}`} type="button" disabled={!onNext} onClick={() => onNext?.()} />
      {onBack && (
        <Button
          size="compact"
          type="button"
          onClick={() => {
            // It goes once pressed, so focus goes to the arrow before it, which stays.
            next.current?.focus();
            onBack();
          }}
        >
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
}

function Arrows(props: Steps) {
  const { unit, at, current, go, first, last } = props;
  const step = (n: number) => () => go(unit === 'week' ? addWeeks(at, n) : addDays(at, n));
  return (
    <TimeNav unit={unit} onPrevious={first && at <= first ? null : step(-1)} onNext={last && at >= last ? null : step(1)} onBack={at === current ? null : () => go(current)}>
      {props.label}
    </TimeNav>
  );
}

/** first and last: the only weeks to go to, by their Mondays, such as while placing planning. */
export function WeekArrows(props: { week: LocalDate; current: LocalDate; onWeek(week: LocalDate): void; first?: LocalDate; last?: LocalDate; label?: ReactNode }) {
  return <Arrows unit="week" at={props.week} current={props.current} go={props.onWeek} first={props.first} last={props.last} label={props.label} />;
}

/** Any day up to last, such as today. */
export function DayArrows(props: { day: LocalDate; today: LocalDate; onDay(day: LocalDate): void; last?: LocalDate; label?: ReactNode }) {
  return <Arrows unit="day" at={props.day} current={props.today} go={props.onDay} last={props.last} label={props.label} />;
}
