// A one off's date, or dates, and its deadline apart from them, edited in place: the plan opens it from its own date
// controls, and Process's card from its Date. On One offs a task's date is in its popup.

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { isDay } from '../../../core/dates';
import { deadlineOf, planOf, setOnceDates, validateSchedule, whenSet } from '../../../core/schedule';
import type { Fields, Task } from '../../../core/types';
import { useApp } from '../../app/store';
import { DATE_UNSET, useLeave } from '../editors/useLeave';
import { LateStatus, plannedLateText } from '../LateWarning';
import './oneoff.css';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';

interface Editing {
  from: string;
  to: string;
  ranged: boolean;
  due: string;
  error: string | null;
}

/** A one off's dates. It closes once they save, or on Cancel, or on Esc unless a date has changed. */
export function OneOffDateForm(props: {
  task: Task;
  /** Saves the fields for the new dates and deadline, resolving to something once saved. */
  commit(fields: Fields<'task'>): Promise<unknown>;
  /** Called as the dates save, so a list can say where focus lands if they take the row out of it. */
  onSave?(): void;
  /** For a caller that can move on with the form still open, as Process's card does: set to save the dates typed, if whole. */
  pending?: { current: (() => Promise<boolean>) | null };
  /** saved: it closed because the dates saved. */
  onClose(saved?: boolean): void;
}) {
  const { task, onClose } = props;
  const { layout } = useApp();
  const { commit } = props;
  const [plan, due] = [planOf(task), deadlineOf(task)];
  const [ed, setEd] = useState<Editing>({ from: plan?.from ?? '', to: plan?.to ?? '', ranged: !!plan?.to, due: due ?? '', error: null });
  const phone = layout === 'phone';
  const put = (patch: Partial<Editing>) => setEd((e) => ({ ...e, error: null, ...patch }));
  const dated = ed.from !== (plan?.from ?? '') || (ed.ranged ? ed.to : '') !== (plan?.to ?? '');
  const changed = dated || ed.due !== (due ?? '');
  const { saveRef, leave } = useLeave(changed, onClose, (error) => put({ error }), DATE_UNSET);
  // Without a start it's the start's error; with one, the end's.
  const tie = useFieldError(ed.error !== DATE_UNSET && ed.error);
  // A save that fails stays open, with the toast saying so, so nothing typed is lost.
  const apply = async (fields: Fields<'task'>) => {
    props.onSave?.();
    if (await commit(fields)) onClose(true);
  };
  const to = ed.ranged && ed.to ? ed.to : null;
  const by = isDay(ed.due) ? ed.due : null;
  const lateId = useId();
  const late = !!by && (to ?? ed.from) > by;
  const warned = late ? { 'aria-describedby': lateId } : {};
  const invalid = ed.from ? validateSchedule(setOnceDates(ed.from, to).schedule!) : by || ed.due !== (due ?? '') ? null : 'Pick a date.';
  // A day on its own keeps the time or time range it had.
  const fields = () => whenSet(task, dated ? (ed.from ? { from: ed.from, to, time: to ? null : (plan?.time ?? null), between: to ? null : (plan?.between ?? null) } : null) : plan, by);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (invalid) return put({ error: invalid });
    await apply(fields());
  };
  if (props.pending) props.pending.current = changed && !invalid ? async () => !!(await commit(fields())) : null;

  return (
    <form
      className="stack8 oodate"
      aria-label={`Dates for ${task.title}`}
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          leave();
        }
      }}
    >
      <div className={phone ? 'stack8' : 'row small'}>
        <label className={phone ? 'stack8 small quiet' : 'popfield'}>
          Date
          <input className="field oodatefield" {...tie.field(!ed.from)} type="date" autoFocus value={ed.from} onChange={(e) => put({ from: e.target.value })} />
        </label>
        {ed.ranged ? (
          <label className={phone ? 'stack8 small quiet' : 'popfield'}>
            End date
            <input className="field oodatefield" {...tie.field(!!ed.from)} type="date" min={ed.from || undefined} value={ed.to} onChange={(e) => put({ to: e.target.value })} />
          </label>
        ) : (
          <div>
            <Button variant={phone ? 'quiet' : 'secondary'} size="compact" icon="plus" type="button" onClick={() => put({ ranged: true })}>
              Add end date
            </Button>
          </div>
        )}
      </div>
      <div className={phone ? 'stack8' : 'row small'}>
        <label className={phone ? 'stack8 small quiet' : 'popfield'}>
          Deadline
          <input className="field oodatefield" {...warned} type="date" value={ed.due} onChange={(e) => put({ due: e.target.value })} />
        </label>
        {ed.due && (
          <div>
            <Button
              variant="quiet"
              size="compact"
              type="button"
              onClick={() => {
                put({ due: '' });
                // Not the field, which opens iOS's calendar as it takes focus.
                saveRef.current?.focus();
              }}
            >
              Clear deadline
            </Button>
          </div>
        )}
      </div>
      <LateStatus id={lateId} text={late ? plannedLateText(by!) : null} />
      {ed.error && (
        <div className="fielderr" {...tie.message} role="alert">
          {ed.error}
        </div>
      )}
      <div className="row">
        <Button ref={saveRef} variant="primary" size="compact" className={phone ? 'grow' : undefined} type="submit">
          Set date
        </Button>
        {plan && (
          <Button size="compact" type="button" onClick={() => void apply(whenSet(task, null, due))}>
            {phone ? 'Clear' : 'Clear date'}
          </Button>
        )}
        <Button size="compact" type="button" onClick={() => onClose()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
