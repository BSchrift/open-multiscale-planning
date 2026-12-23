// A one off's day on its row's meta line, which is the control that changes it: 'Fri', 'Due Wed', or Add day with none.
// It opens the editor under the row. A one off's day is when it happens, so the words say day; a deadline's is a due
// date, so its editor says date. The plan opens OneOffDateForm from its own date controls, with commit putting the
// change on its Undo line.

import { useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { oneOffLine } from '../../../core/dayWords';
import { applyPlanChange } from '../../../core/plan';
import { isRepeating, onceWhen, setOnceDates, validateSchedule } from '../../../core/schedule';
import type { Fields, LocalDate, Task } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useApp, useMutation, useToday } from '../../app/store';
import { DATE_UNSET, DAY_UNSET, useLeave } from '../editors/useLeave';
import { useToast } from '../Toast';
import './oneoff.css';
import { ActionBar } from '../ds/ActionBar';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';
import { dayMoved, oneSentence } from '../../../core/sentence';

interface Editing {
  from: string;
  to: string;
  ranged: boolean;
  error: string | null;
}

/** What a one off's day is called: a date only when it's a deadline. */
const nounOf = (task: Task) => (task.deadline === true ? 'date' : 'day');

/** The button that opens a one off's editor, which its save repeats: 'Add day', or 'Update day' with one. */
const verbOf = (task: Task, noun: 'day' | 'date') => `${task.schedule?.type === 'once' && task.schedule.from ? 'Update' : 'Add'} ${noun}`;

/** A one off's dates. It closes once they save, or on Cancel, or on Esc unless a date has changed. */
export function OneOffDateForm(props: {
  task: Task;
  /** Says date and Set date throughout, as planning's and Process's own controls around it do. */
  asDate?: boolean;
  /** Saves new dates, null clearing them, resolving to something once saved. Defaults to writing them to the task, with Undo. */
  commit?(from: LocalDate | null, to: LocalDate | null): Promise<unknown>;
  /** Called as the dates save, so a list can say where focus lands if they take the row out of it. */
  onSave?(): void;
  /** For a caller that can move on with the form still open, as Process's card does: set to save the dates typed, if whole. */
  pending?: { current: (() => Promise<boolean>) | null };
  onClose(): void;
}) {
  const { task, onClose } = props;
  const { clock, layout } = useApp();
  const toast = useToast();
  const noun = props.asDate ? 'date' : nounOf(task);
  const verb = props.asDate ? 'Set date' : verbOf(task, noun);
  // A one off at a time of day takes its block to the new date, in the same Undo.
  const write = useMutation(async (w, fields: Fields<'task'>) => {
    const back = await applyPlanChange(w, { writes: [{ type: 'task', id: task.id, fields }] });
    const { followOneOff } = await import('../../../core/setTimes');
    const follow = await followOneOff(w, task, { ...task, ...fields }, clock);
    return { said: follow.said, ...(await recorded(w.sql, { writes: [...follow.writes, ...back.writes] })) };
  });
  const save = async (from: LocalDate | null, to: LocalDate | null) => {
    const done = await write.run(setOnceDates(from, to));
    if (!done) return done;
    const { said, ...rec } = done;
    const first = dayMoved(task.title, onceWhen({ type: 'once', from, to }));
    toast.show(oneSentence(first, said), { step: { name: verb, words: first, subject: { type: 'task', id: task.id }, ...rec } });
    return done;
  };
  const commit = props.commit ?? save;
  const s = task.schedule?.type === 'once' ? task.schedule : null;
  const [ed, setEd] = useState<Editing>({ from: s?.from ?? '', to: s?.to ?? '', ranged: !!s?.to, error: null });
  const phone = layout === 'phone';
  const put = (patch: Partial<Editing>) => setEd((e) => ({ ...e, error: null, ...patch }));
  const changed = ed.from !== (s?.from ?? '') || (ed.ranged ? ed.to : '') !== (s?.to ?? '');
  const unset = noun === 'date' ? DATE_UNSET : DAY_UNSET;
  const { saveRef, leave } = useLeave(changed, onClose, (error) => put({ error }), unset);
  // Without a start it's the start's error; with one, the end's.
  const tie = useFieldError(ed.error !== unset && ed.error);
  // A save that fails stays open, with the toast saying so, so nothing typed is lost.
  const apply = async (from: LocalDate | null, to: LocalDate | null) => {
    props.onSave?.();
    if (await commit(from, to)) onClose();
  };
  const to = ed.ranged && ed.to ? ed.to : null;
  const invalid = ed.from ? validateSchedule(setOnceDates(ed.from, to).schedule!) : `Pick a ${noun}.`;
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
          {noun === 'date' ? 'Date' : 'Day'}
          <input className="field oodatefield" {...tie.field(!ed.from)} type="date" autoFocus value={ed.from} onChange={(e) => put({ from: e.target.value })} />
        </label>
        {ed.ranged ? (
          <label className={phone ? 'stack8 small quiet' : 'popfield'}>
            {`End ${noun}`}
            <input className="field oodatefield" {...tie.field(!!ed.from)} type="date" min={ed.from || undefined} value={ed.to} onChange={(e) => put({ to: e.target.value })} />
          </label>
        ) : null}
        {(!ed.ranged || s?.from) && (
          <div className="ooquiet">
            {!ed.ranged && (
              <Button variant="quiet" size="compact" icon="plus" type="button" onClick={() => put({ ranged: true })}>
                {`Add end ${noun}`}
              </Button>
            )}
            {s?.from && (
              <Button variant="quiet" size="compact" type="button" onClick={() => void apply(null, null)}>
                {`Clear ${noun}`}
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
            {verb}
          </Button>
        }
      >
        <Button size="compact" type="button" onClick={onClose}>
          Cancel
        </Button>
      </ActionBar>
    </form>
  );
}

/**
 * The day on a one off's meta line, as a quiet button that opens its editor, and the editor for under the row: null for
 * a repeat or a finished one. Closing puts focus back on the button. Its name is the words it shows, then what it does.
 * more: words follow it on the line, so it ends with the comma before them, which then never starts a line of its own.
 */
export function useOneOffDay(task: Task, more = false): { control: ReactNode; editor: ReactNode } {
  const today = useToday();
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  if (isRepeating(task) || task.done_at) return { control: null, editor: null };
  const verb = verbOf(task, nounOf(task));
  const day = oneOffLine({ task, checked: false }, today).day;
  const close = () => {
    setOpen(false);
    toggleRef.current?.focus();
  };
  return {
    control: (
      <Button
        ref={toggleRef}
        variant="quiet"
        size="compact"
        className="ooday"
        type="button"
        aria-expanded={open}
        aria-label={`${day ? `${day.shown}, ${verb.toLowerCase()}` : verb} for ${task.title}`}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span>
          {day?.shown ?? verb}
          {more && <span className="oocomma">,</span>}
        </span>
      </Button>
    ),
    editor: open && <OneOffDateForm task={task} onClose={close} />,
  };
}
