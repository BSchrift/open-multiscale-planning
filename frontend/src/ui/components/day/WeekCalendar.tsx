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
  /** For giving a day: Enter gives the one chosen, as the button under it does, and days before today can't be chosen. */
  onGive?(): void;
  onChange(day: LocalDate | ''): void;
}) {
  const { days, value, onGive } = props;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const gone = (d: LocalDate) => !!onGive && d < props.today;
  // One stop in the Tab order: the chosen day, else today, else the first there is.
  const stop = [value, props.today].find((d) => d && days.includes(d) && !gone(d)) ?? days.find((d) => !gone(d));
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
            tabIndex={d === stop ? 0 : -1}
            autoFocus={props.autoFocus && d === stop}
            onClick={() => props.onChange(d === value ? '' : d)}
            onKeyDown={(e) => {
              if (onGive && e.key === 'Enter') {
                e.preventDefault();
                // Not one still held down from opening it.
                if (!e.repeat) onGive();
                return;
              }
              const step = ARROWS[e.key];
              if (!step) return;
              e.preventDefault();
              let next = i;
              do next = (next + step + days.length) % days.length;
              while (gone(days[next]!));
              props.onChange(days[next]!);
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
