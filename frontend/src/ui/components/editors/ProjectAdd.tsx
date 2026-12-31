// Adds a project under a goal. It needs a name and an end date on or after its start. Planning gives it the end of the
// stretch it plans, and saves it its own way, so the project lands on its Undo line rather than in a toast. Made from a
// backlog's tasks, it says how many go in it, and keeps a typed name from being lost to Esc or a click outside.

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { addMonths, formatDate, isDay, nowInstant, today } from '../../../core/dates';
import { currentStretch, planStretch } from '../../../core/plan';
import { getSettings } from '../../../core/records';
import { recorded } from '../../../core/undo';
import type { Fields, LocalDate, Objective } from '../../../core/types';
import { useApp, useMutation, useQuery } from '../../app/store';
import { useToast } from '../Toast';
import { SheetOnPhone } from './SheetOnPhone';
import { useLeave } from './useLeave';
import { Button } from '../ds/Button';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../ds/Controls';

// The one error about Ends. Leaving a form with a name typed says something else, which is not about a field.
const ENDS_BEFORE = 'Pick an end date on or after the start.';

export function ProjectAdd(props: {
  objectiveId: string | null;
  goalTitle?: string;
  /** The end it starts with, in place of the stretch's. */
  end?: LocalDate;
  /** Saves the project instead of the form, resolving to its id. The caller then reports it. */
  write?(fields: Fields<'project'>): Promise<string | undefined>;
  onClose(): void;
  onAdded?(id: string): void;
  /** Saves the project in the caller's own change instead, with what goes with it, so one Undo takes it all back. True once saved. */
  save?(fields: Fields<'project'> & { title: string }): Promise<boolean>;
  /** Goals to put it under, which shows a Goal field. */
  goals?: readonly Objective[];
  /** How many backlog tasks go in it, which makes it "New project from 2 tasks". */
  fromTasks?: number;
}) {
  const { clock } = useApp();
  const toast = useToast();
  const on = today(clock);
  const [title, setTitle] = useState('');
  const [start, setStart] = useState(on);
  const settings = useQuery((sql) => getSettings(sql), []).data;
  // The end of the stretch being planned, the next one once its planning opens, or 3 months without a cadence, until the
  // person picks one.
  const [picked, setEnd] = useState<string | null>(null);
  const end = picked ?? props.end ?? (settings && currentStretch(settings, on) ? planStretch(settings, on).end : addMonths(on, 3));
  const [error, setError] = useState('');
  const tie = useFieldError(error);
  const named = tie.field(!title.trim());
  const [goal, setGoal] = useState(props.objectiveId ?? '');
  // Undo deletes it, which the undo history refuses once something else has been put in it.
  const add = useMutation(async (w, fields: Fields<'project'>) => {
    const id = await w.create('project', fields);
    return { id, undo: await recorded(w.sql, { writes: [{ type: 'project', id, fields: { deleted_at: nowInstant(clock) } }] }) };
  });
  const goalLine = useId();
  const from = props.fromTasks;
  const label = from ? `New project from ${from} task${from === 1 ? '' : 's'}` : 'Add project';
  const { saveRef, leave } = useLeave(!!title.trim(), props.onClose, setError, from ? "This project isn't made yet. Make it, or Cancel to drop it." : "This project isn't added yet. Add it, or Cancel to drop it.");

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return setError('Give it a name.');
    if (!isDay(start) || !isDay(end) || end < start) return setError(ENDS_BEFORE);
    const fields: Fields<'project'> = { objective_id: props.goals ? goal || null : props.objectiveId, title: name, state: 'active', start, end, added_on: on };
    if (props.save) {
      if (await props.save({ ...fields, title: name })) props.onClose();
      return;
    }
    let id: string | undefined;
    if (props.write) id = await props.write(fields);
    else {
      const added = await add.run(fields);
      id = added?.id;
      if (added) toast.show(`Project added, ${formatDate(start)} to ${formatDate(end)}.`, { step: { name: 'Add project', words: `Added project ${name}.`, subject: { type: 'project', id: added.id }, ...added.undo } });
    }
    if (!id) return;
    props.onAdded?.(id);
    props.onClose();
  };

  const change = (set: (v: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setError('');
  };

  return (
    <SheetOnPhone
      label={label}
      title={label}
      under={
        props.goalTitle && (
          <div id={goalLine} className="small quiet">
            {props.goalTitle}
          </div>
        )
      }
      onClose={leave}
    >
      <form className="stack8 editor" aria-label={label} onSubmit={save}>
        <label className="popfield">
          Name
          <input
            maxLength={MAX_TITLE}
            className="field"
            autoFocus
            {...named}
            aria-describedby={[props.goalTitle && goalLine, named['aria-describedby']].filter(Boolean).join(' ') || undefined}
            value={title}
            onChange={change(setTitle)}
          />
        </label>
        {props.goals && (
          <label className="popfield">
            Goal
            <select className="field" value={goal} onChange={change(setGoal)}>
              <option value="">No goal</option>
              {props.goals
                .filter((g) => g.state !== 'archived' && !g.deleted_at)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
            </select>
          </label>
        )}
        <div className="row nowrap">
          <label className="popfield grow">
            Starts
            <input className="field datefield" type="date" value={start} onChange={change(setStart)} />
          </label>
          <label className="popfield grow">
            Ends
            <input className="field datefield" {...tie.field(error === ENDS_BEFORE)} type="date" value={end} onChange={change(setEnd)} />
          </label>
        </div>
        {error && (
          <div className="fielderr" {...tie.message} role="alert">
            {error}
          </div>
        )}
        <div className="row">
          <Button ref={saveRef} variant="primary" size="compact" className="grow" type="submit">
            {from ? 'Make project' : 'Add project'}
          </Button>
          <Button size="compact" type="button" onClick={props.onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </SheetOnPhone>
  );
}
