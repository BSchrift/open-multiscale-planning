// A milestone's date, or Done's: one date field with Set date and Cancel. Stretch planning sets a milestone's date with
// it, and Pick's Update date on an overdue milestone uses the same one, where extra adds the tick for its open tasks.

import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { LocalDate } from '../../../core/types';
import { Sheet } from '../Sheet';
import { DATE_UNSET, useLeave } from './useLeave';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';

/** The non-drag path for every diamond: in place on desktop, a sheet on phone. Returns an error to show, or null. */
export function DateForm(props: {
  label: string;
  initial: LocalDate;
  min: LocalDate;
  phone: boolean;
  clear?: { label: string; run(): void } | null;
  hint?: string | null;
  extra?(date: string): ReactNode;
  onSet(date: string): string | null;
  onClose(): void;
}) {
  const [date, setDate] = useState(props.initial);
  const [error, setError] = useState('');
  const { saveRef, leave } = useLeave(date !== props.initial, props.onClose, setError, DATE_UNSET);
  const tie = useFieldError(error !== DATE_UNSET && error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(props.onSet(date) ?? '');
  };
  const form = (
    <form
      className={props.phone ? 'stack8' : 'stack8 planform'}
      aria-label={props.label}
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => event.key === 'Escape' && leave()}
    >
      <div className={props.phone ? 'stack8' : 'row small'}>
        <label className={props.phone ? 'popfield' : 'row datelabel'}>
          {props.phone ? 'Date' : props.label}
          <input
            className="field datefield"
            aria-label={props.label}
            {...tie.field()}
            type="date"
            autoFocus
            min={props.min}
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              setError('');
            }}
          />
        </label>
        <div className="row">
          <Button ref={saveRef} variant="primary" size="compact" type="submit">
            Set date
          </Button>
          {props.clear && (
            <Button size="compact" type="button" onClick={props.clear.run}>
              {props.clear.label}
            </Button>
          )}
          <Button size="compact" type="button" onClick={props.onClose}>
            Cancel
          </Button>
        </div>
      </div>
      {props.extra?.(date)}
      {props.hint && <div className="small quiet">{props.hint}</div>}
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
    </form>
  );
  return props.phone ? (
    <Sheet label={props.label} onClose={leave}>
      {form}
    </Sheet>
  ) : (
    form
  );
}
