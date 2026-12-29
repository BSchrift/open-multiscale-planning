// Days of the week as seven checkboxes, Monday first and named in full, drawn as Toggles, with Every day, Weekdays and
// Weekends to fill them in one tap. The one off form's weekly days and the practice editor's use it.

import { useId } from 'react';
import type { Ref } from 'react';
import type { Weekday } from '../../core/types';
import './daychips.css';
import './ds/parts.css';
import { Button } from './ds/Button';
import { FieldError } from './ds/Form';
import { Icon } from './ds/Icon';

const NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const FILLS: readonly [string, Weekday[]][] = [
  ['Every day', [0, 1, 2, 3, 4, 5, 6]],
  ['Weekdays', [0, 1, 2, 3, 4]],
  ['Weekends', [5, 6]],
];

/** error shows under the chips, tied to Monday, which firstRef reaches so focus can go there. */
export function DayChips(props: { legend: string; days: readonly Weekday[]; onChange(days: Weekday[]): void; error?: string; firstRef?: Ref<HTMLInputElement> }) {
  const errorId = useId();
  const toggle = (d: Weekday) =>
    props.onChange(props.days.includes(d) ? props.days.filter((x) => x !== d) : [...props.days, d].sort((a, b) => a - b));
  return (
    <fieldset className="daychipset stack8">
      <legend className="fieldlabel">{props.legend}</legend>
      <div className="daychipfill" role="group" aria-label="Fill in days">
        {FILLS.map(([label, days]) => (
          <Button key={label} variant="quiet" type="button" size="compact" onClick={() => props.onChange(days)}>
            {label}
          </Button>
        ))}
      </div>
      <div className="daychipbox">
        <div className="daychips">
          {NAMES.map((name, i) => {
            const d = i as Weekday;
            const on = props.days.includes(d);
            return (
              <label key={name} className="toggle daychip">
                <input
                  ref={d === 0 ? props.firstRef : undefined}
                  type="checkbox"
                  className="chipbox"
                  aria-label={name}
                  aria-invalid={(d === 0 && !!props.error) || undefined}
                  aria-describedby={d === 0 && props.error ? errorId : undefined}
                  checked={on}
                  onChange={() => toggle(d)}
                />
                {on && <Icon name="done" size={16} />}
                <span aria-hidden="true">{name.slice(0, 3)}</span>
              </label>
            );
          })}
        </div>
      </div>
      {props.error && <FieldError id={errorId}>{props.error}</FieldError>}
    </fieldset>
  );
}
