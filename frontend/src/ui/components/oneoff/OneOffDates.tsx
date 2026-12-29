// A one off's date, edited in place: the plan opens it from its own date controls, and Process's card from its Date. On One
// offs a task's day is changed in its popup.

import { useState } from 'react';
import type { FormEvent } from 'react';
import { setOnceDates, validateSchedule } from '../../../core/schedule';
import type { LocalDate, Task } from '../../../core/types';
import { useApp } from '../../app/store';
import { DATE_UNSET, useLeave } from '../editors/useLeave';
import './oneoff.css';
import { ActionBar } from '../ds/Bars';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';

interface Editing {
  from: string;
  to: string;
  ranged: boolean;
  error: string | null;
}

/** A one off's dates. It closes once they save, or on Cancel, or on Esc unless a date has changed. */
export function OneOffDateForm(props: {
  task: Task;
  /** Saves new dates, null clearing them, resolving to something once saved. */
  commit(from: LocalDate | null, to: LocalDate | null): Promise<unknown>;
  /** Called as the dates save, so a list can say where focus lands if they take the row out of it. */
  onSave?(): void;
  /** For a caller that can move on with the form still open, as Process's card does: set to save the dates typed, if whole. */
  pending?: { current: (() => Promise<boolean>) | null };
  onClose(): void;
}) {
  const { task, commit, onClose } = props;
  const { layout } = useApp();
  const s = task.schedule?.type === 'once' ? task.schedule : null;
  const [ed, setEd] = useState<Editing>({ from: s?.from ?? '', to: s?.to ?? '', ranged: !!s?.to, error: null });
  const phone = layout === 'phone';
  const put = (patch: Partial<Editing>) => setEd((e) => ({ ...e, error: null, ...patch }));
  const changed = ed.from !== (s?.from ?? '') || (ed.ranged ? ed.to : '') !== (s?.to ?? '');
  const { saveRef, leave } = useLeave(changed, onClose, (error) => put({ error }), DATE_UNSET);
  // Without a start it's the start's error; with one, the end's.
  const tie = useFieldError(ed.error !== DATE_UNSET && ed.error);
  // A save that fails stays open, with the toast saying so, so nothing typed is lost.
  const apply = async (from: LocalDate | null, to: LocalDate | null) => {
    props.onSave?.();
    if (await commit(from, to)) onClose();
  };
  const to = ed.ranged && ed.to ? ed.to : null;
  const invalid = ed.from ? validateSchedule(setOnceDates(ed.from, to).schedule!) : 'Pick a date.';
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (invalid) return put({ error: invalid });
    await apply(ed.from, to);
  };
  if (props.pending) props.pending.current = changed && !invalid ? async () => !!(await commit(ed.from, to)) : null;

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
        ) : null}
        {(!ed.ranged || s?.from) && (
          <div className="ooquiet">
            {!ed.ranged && (
              <Button variant="quiet" size="compact" icon="plus" type="button" onClick={() => put({ ranged: true })}>
                Add end date
              </Button>
            )}
            {s?.from && (
              <Button variant="quiet" size="compact" type="button" onClick={() => void apply(null, null)}>
                Clear date
              </Button>
            )}
          </div>
        )}
      </div>
      {ed.error && (
        <div className="fielderr" {...tie.message} role="alert">
          {ed.error}
        </div>
      )}
      <ActionBar
        primary={
          <Button ref={saveRef} variant="primary" size="compact" type="submit">
            Set date
          </Button>
        }
        secondary={
          <Button size="compact" type="button" onClick={onClose}>
            Cancel
          </Button>
        }
      />
    </form>
  );
}
