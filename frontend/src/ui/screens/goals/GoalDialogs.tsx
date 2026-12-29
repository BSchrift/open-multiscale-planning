// Renaming a goal, in place of its title, and the dialog that asks before deleting one.

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { MAX_TITLE } from '../../../core/captureTitle';
import { deleteGoal, goalContents } from '../../../core/tasks';
import type { Objective } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { plural } from '../../../core/words';
import { useApp, useMutation, useQuery } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { useFieldError } from '../../components/ds/Controls';
import { UNSAVED, useLeave } from '../../components/editors/useLeave';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';

/** A goal's title as a name field, with Save, Cancel (or Esc) and Delete goal. A blank name is never saved. */
export function RenameGoal(props: { goal: Objective; save(title: string): Promise<unknown>; onDone(): void; onDelete(): void }) {
  const [name, setName] = useState(props.goal.title);
  const [error, setError] = useState('');
  const tie = useFieldError(error !== UNSAVED && error);
  const btn = { size: 'compact' as const };
  // Going back from the page asks first, once the name has changed.
  const { saveRef } = useLeave(name !== props.goal.title, props.onDone, setError);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = name.trim();
    if (!title) return setError('Give it a name.');
    if (await props.save(title)) props.onDone();
  };
  return (
    <form className="stack8 grow goalname" onSubmit={submit} onKeyDown={(event) => event.key === 'Escape' && props.onDone()}>
      <div className="row">
        <input
          maxLength={MAX_TITLE}
          {...tie.field()}
          className="field grow"
          aria-label="Goal name"
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
        <Button ref={saveRef} {...btn} variant="primary" type="submit">
          Save
        </Button>
        <Button {...btn} type="button" onClick={props.onDone}>
          Cancel
        </Button>
        <Button {...btn} type="button" onClick={props.onDelete}>
          Delete goal
        </Button>
      </div>
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

/** Asks before deleting a goal, naming everything that goes with it. Undo brings it all back. */
export function DeleteGoal(props: { goal: Objective; onClose(): void; onDeleted(): void }) {
  const { goal } = props;
  const { clock, layout } = useApp();
  const toast = useToast();
  const id = useId();
  const { data } = useQuery((sql) => goalContents(sql, goal.id), [goal.id]);
  const remove = useMutation(async (w) => recorded(w.sql, await deleteGoal(w, goal.id, clock)));
  const projects = data?.projects ?? [];
  const practices = data?.practices ?? [];
  const total = (key: 'milestones' | 'tasks') => projects.reduce((sum, p) => sum + p[key].length, 0);
  const btn = { className: layout === 'phone' ? 'grow' : undefined };

  const confirm = async () => {
    const done = await remove.run();
    if (!done) return;
    props.onDeleted();
    props.onClose();
    toast.show(`Deleted ${goal.title}.`, { step: { name: 'Delete goal', subject: { type: 'objective', id: goal.id }, ...done }, focusUndo: true });
  };

  return (
    <Sheet label={`Delete ${goal.title}?`} describedBy={id} onClose={props.onClose}>
      <h2>{`Delete ${goal.title}?`}</h2>
      <div id={id}>
        {data &&
          (projects.length + practices.length ? (
            <>
              <p>Everything under it goes too:</p>
              <ul>
                {projects.length > 0 && (
                  <li>
                    {`${plural(projects.length, 'project')}: ${projects.map((p) => p.title).join(', ')}, with ${plural(total('milestones'), 'milestone')} and ${plural(total('tasks'), 'task')}`}
                  </li>
                )}
                {practices.length > 0 && (
                  <li>{`${plural(practices.length, 'practice')}: ${practices.map((p) => p.title).join(', ')}`}</li>
                )}
              </ul>
            </>
          ) : (
            <p>Nothing else is under it.</p>
          ))}
      </div>
      <div className="row">
        <Button {...btn} variant="primary" type="button" disabled={!data || remove.pending} onClick={confirm}>
          Yes, delete
        </Button>
        <Button {...btn} type="button" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}
