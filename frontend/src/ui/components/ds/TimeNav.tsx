// Stepping through time: the date label between its arrows, as wide for any week's range, with This week or Today at
// the end of the row whenever another week or day shows, so the arrows never move. It fills PageHead's Meta slot on Week, phone Today, Analytics
// and Done, and gives the planning flows their week arrows. No limit either way unless given one.

import type { ReactNode } from 'react';
import { addDays, addWeeks } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { Button } from './Button';
import './parts.css';

export function TimeNav(props: {
  unit: 'week' | 'day';
  at: LocalDate;
  /** This week's Monday, or today. */
  current: LocalDate;
  onGo(to: LocalDate): void;
  /** The only weeks or days to go to, such as while placing planning. */
  first?: LocalDate | undefined;
  last?: LocalDate | undefined;
  /** The dates shown, between the arrows. */
  label?: ReactNode;
  /** More about them, such as a planning time still to come: past the arrows, as its width changes from week to week. */
  after?: ReactNode;
}) {
  const { unit, at, current, onGo, first, last } = props;
  const step = (n: number) => (unit === 'week' ? addWeeks(at, n) : addDays(at, n));
  const atFirst = !!first && at <= first;
  const atLast = !!last && at >= last;
  return (
    <span className="timenav" role="group" aria-label={`Change ${unit}`}>
      <span className="timenavstep">
        <Button variant="icon" type="button" icon="chevron-left" label={`Previous ${unit}`} aria-disabled={atFirst || undefined} onClick={() => !atFirst && onGo(step(-1))} />
        {props.label && <span className="timenavlabel">{props.label}</span>}
        <Button variant="icon" type="button" icon="chevron-right" label={`Next ${unit}`} aria-disabled={atLast || undefined} onClick={() => !atLast && onGo(step(1))} />
      </span>
      {props.after && <span>{props.after}</span>}
      {at !== current && (
        <Button size="compact" type="button" onClick={() => onGo(current)}>
          {unit === 'week' ? 'This week' : 'Today'}
        </Button>
      )}
    </span>
  );
}
