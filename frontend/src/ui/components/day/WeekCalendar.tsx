// A week as a one-row calendar, for giving a task a day of it: in Pick's time popover and from a row's day (GiveDay).

import { useRef } from 'react';
import { formatWeekday } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import './day.css';

/** 'Monday, November 16': each day of the calendar named in full, since it shows only the day's letter and date. */
const dayName = (d: LocalDate) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/** The week as a one-row calendar, Monday to Sunday, each day's letter over its date, today ringed and the chosen day
 * filled. A radio group: the arrows move round the days, choosing each, and the chosen day tapped again is no day. */
export function WeekCalendar(props: {
  days: readonly LocalDate[];
  today: LocalDate;
  value: LocalDate | '';
  labelledBy: string;
  autoFocus: boolean;
  /** Where a choice is made at once: the days before today can't be chosen, and the arrows only move, for Enter or Space
   * to choose, so passing over a day writes nothing. */
  atOnce?: boolean;
  onChange(day: LocalDate | ''): void;
}) {
  const { days, value, atOnce } = props;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // One stop in the Tab order: the chosen day, else today, else the first.
  const stop = Math.max(0, days.indexOf(value || props.today));
  // The day it has can still be taken off once it's gone by.
  const gone = (d: LocalDate) => !!atOnce && d < props.today && d !== value;
  return (
    // At the larger text sizes, where seven would run into each other, they wrap four and three.
    <div className="daycalbox">
      <div className="daycal" role="radiogroup" aria-labelledby={props.labelledBy}>
        {days.map((d, i) => (
          <button
            key={d}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={d === value}
            aria-current={d === props.today ? 'date' : undefined}
            aria-label={dayName(d)}
            disabled={gone(d)}
            tabIndex={i === stop ? 0 : -1}
            autoFocus={props.autoFocus && i === stop}
            onClick={() => props.onChange(d === value ? '' : d)}
            onKeyDown={(e) => {
              const step = ARROWS[e.key];
              if (!step) return;
              e.preventDefault();
              let next = i;
              do next = (next + step + days.length) % days.length;
              while (gone(days[next]!));
              if (!atOnce) props.onChange(days[next]!);
              refs.current[next]?.focus();
            }}
          >
            <span className="daycalwd">{formatWeekday(d)[0]}</span>
            <span className="daycalnum">{Number(d.slice(8))}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
