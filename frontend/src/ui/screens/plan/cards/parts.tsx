// What the Plan page and its opened views share: a menu under a button, changes to a goal, adding, and Archived.

import { useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { MAX_TITLE } from '../../../../core/captureTitle';
import { nowInstant } from '../../../../core/dates';
import { nextStretch } from '../../../../core/plan';
import type { Fields, Objective } from '../../../../core/types';
import { recorded } from '../../../../core/undo';
import { useApp, useMutation, useToday } from '../../../app/store';
import { Button } from '../../../components/ds/Button';
import { Fold } from '../../../components/ds/Fold';
import { PracticeAdd, ProjectAdd, useProjectChanges } from '../../../components/editors';
import { Menu } from '../../../components/Menu';
import type { MenuEntry } from '../../../components/Menu';
import { Pill } from '../../../components/Pill';
import { useToast } from '../../../components/Toast';
import { useFocusLanding } from '../../../components/useFocusLanding';
import { BacklogAdd } from '../../goals/BacklogView';
import { DeleteGoal } from '../../goals/GoalDialogs';
import type { PlanData } from '../data';
import { isGoing } from './model';
import { useOneSave } from '../../../components/useOneSave';
import { giveBack } from '../../../components/giveBack';

/** Where a button's menu opens: this far below it, as a block's Move…'s does. */
const MENU_GAP = 8;

/** A button that opens a menu under it. Focus is back on the button as its choice runs. */
export function MenuButton(props: { label: string; entries: readonly MenuEntry[]; onChoose(id: string): void; children(open: (e: MouseEvent<HTMLButtonElement>) => void, on: boolean): ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  const close = () => {
    at?.from.focus({ preventScroll: true });
    setAt(null);
  };
  return (
    <>
      {props.children((e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setAt({ x: r.left, y: r.bottom + MENU_GAP, from: e.currentTarget });
      }, !!at)}
      {at && (
        <Menu
          label={props.label}
          entries={props.entries}
          at={at}
          onClose={close}
          onChoose={(id) => {
            close();
            props.onChoose(id);
          }}
        />
      )}
    </>
  );
}

/** What changes a goal: rename, Not now, Drop and Restore, each with its Undo. */
export function useGoalChanges(data: PlanData) {
  const on = useToday();
  const toast = useToast();
  const set = useMutation(async (w, id: string, fields: Fields<'objective'>) => recorded(w.sql, { writes: [{ type: 'objective', id, fields: await w.set('objective', id, fields) }] }));
  const change = async (goal: Objective, fields: Fields<'objective'>, name: string, message: string, focusUndo = false) => {
    const done = await set.run(goal.id, fields);
    if (done) toast.show(message, { step: { name, subject: { type: 'objective', id: goal.id }, ...done }, focusUndo });
    return !!done;
  };
  return {
    rename: (goal: Objective, title: string) => (title === goal.title ? Promise.resolve(true) : change(goal, { title }, 'Rename', `Renamed to ${title}.`)),
    notNow: (goal: Objective) => change(goal, { state: 'not_now', not_now_until: nextStretch(data.settings, on).start }, 'Not now', `${goal.title}: not now.`),
    drop: (goal: Objective) => change(goal, { state: 'archived' }, 'Drop', `Dropped ${goal.title}.`),
    // Its row goes with it, so focus goes to Undo.
    restore: (goal: Objective) => change(goal, { state: 'active', not_now_until: null }, 'Restore', `Restored ${goal.title}.`, true),
  };
}

export type Adding = 'project' | 'practice' | 'task';

/**
 * Add in a goal's view: a project, a practice or a task under it. With no goal, not a task. By the title it's a page button,
 * outlined, or on phone its icon; at the foot, quiet.
 */
export function AddButton(props: { goal: Objective | null; variant: 'secondary' | 'icon' | 'quiet'; onChoose(what: Adding): void }) {
  const { goal, variant } = props;
  const name = goal ? `Add to ${goal.title}` : 'Add with no goal';
  return (
    <MenuButton
      label={name}
      entries={[{ id: 'project', label: 'Add project' }, { id: 'practice', label: 'Add practice' }, ...(goal ? [{ id: 'task', label: 'Add task' }] : [])]}
      onChoose={(id) => props.onChoose(id as Adding)}
    >
      {(open, on) => (
        <Button variant={variant} icon="plus" label={name} type="button" aria-haspopup="menu" aria-expanded={on} onClick={open}>
          {variant !== 'icon' && 'Add'}
        </Button>
      )}
    </MenuButton>
  );
}

/** The form for what Add was asked for, where it was asked. */
export function AddForm(props: { goal: Objective | null; data: PlanData; adding: Adding | null; onClose(): void }) {
  const { goal, data, adding, onClose } = props;
  return (
    <>
      {adding === 'project' && <ProjectAdd objectiveId={goal?.id ?? null} {...(goal ? { goalTitle: goal.title } : { goals: data.objectives })} onClose={onClose} />}
      {adding === 'practice' && <PracticeAdd goals={data.objectives} objectiveId={goal?.id ?? null} onClose={onClose} />}
      {adding === 'task' && goal && <BacklogAdd goal={goal} onClose={onClose} />}
    </>
  );
}

/** Under the goals' cards: Add project, for any of them or none. */
export function AddProject({ data }: { data: PlanData }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pcfoot">
      <Button variant="quiet" size="compact" icon="plus" type="button" onClick={() => setOpen(true)}>
        Add project
      </Button>
      {open && <ProjectAdd objectiveId={null} goals={data.objectives} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The foot of the cards: Add goal, and Add practice while nothing is without a goal, since No goal has its own then. */
export function AddGoalOrPractice(props: { data: PlanData; loose: boolean }) {
  const { clock } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [practice, setPractice] = useState(false);
  const [title, setTitle] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const add = useMutation(async (w, name: string) => {
    const id = await w.create('objective', { title: name, state: 'active' });
    return { id, ...(await recorded(w.sql, { writes: [{ type: 'objective', id, fields: { deleted_at: nowInstant(clock) } }] })) };
  });
  const close = () => {
    giveBack(button.current);
    setOpen(false);
  };
  const submit = useOneSave(async () => {
    const name = title.trim();
    if (!name) return;
    const added = await add.run(name);
    if (!added) return;
    const { id, ...done } = added;
    setTitle('');
    close();
    toast.show(`Added ${name}.`, { step: { name: 'Add', subject: { type: 'objective', id }, ...done } });
  });
  return (
    <div className="pcfoot">
      <div className="row">
        <Button ref={button} variant="quiet" icon="plus" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          Add goal
        </Button>
        {!props.loose && (
          <Button variant="quiet" icon="plus" type="button" onClick={() => setPractice(true)}>
            Add practice
          </Button>
        )}
      </div>
      <Fold open={open}>
        <form className="row nowrap pcnewgoal" onSubmit={submit} onKeyDown={(event) => event.key === 'Escape' && close()}>
          <input maxLength={MAX_TITLE} className="field grow" aria-label="New goal" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
          <Button type="submit">Add</Button>
        </form>
      </Fold>
      {practice && <PracticeAdd goals={props.data.objectives} objectiveId={null} onClose={() => setPractice(false)} />}
    </div>
  );
}

/** Dropped goals, and done and dropped projects, each with Restore. A project's name opens its page. */
export function Archived({ data, onProject }: { data: PlanData; onProject(id: string): void }) {
  const goals = useGoalChanges(data);
  const changes = useProjectChanges();
  const land = useFocusLanding();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<Objective | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dropped = data.objectives.filter((g) => g.state === 'archived');
  const closed = data.plans.filter((p) => !isGoing(p));
  if (!dropped.length && !closed.length) return null;
  return (
    <div className="stack8 archived">
      <div>
        <button ref={button} className="seclabel" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          Archived ({dropped.length + closed.length})
        </button>
      </div>
      <Fold open={open} className="card">
        {dropped.map((g) => (
          <div key={g.id} className="between archrow">
            <span>{g.title}</span>
            <span className="row">
              <Button size="compact" type="button" aria-label={`Restore ${g.title}`} onClick={() => void goals.restore(g)}>
                Restore
              </Button>
              <Button variant="destructive" size="compact" type="button" aria-label={`Delete ${g.title}`} onClick={() => setDeleting(g)}>
                Delete…
              </Button>
            </span>
          </div>
        ))}
        {closed.map((plan) => (
          <div key={plan.project.id} className="between archrow">
            <span className="row">
              <button type="button" className="taskname rowname" data-project={plan.project.id} onClick={() => onProject(plan.project.id)}>
                {plan.project.title}
              </button>
              <Pill tone="grey">{plan.project.state === 'finished' ? 'Done' : 'Dropped'}</Pill>
            </span>
            <Button
              size="compact"
              type="button"
              aria-label={`Restore ${plan.project.title}`}
              onClick={() => {
                land(() => button.current);
                void changes.reopen(plan.project, 'Restore');
              }}
            >
              Restore
            </Button>
          </div>
        ))}
      </Fold>
      {deleting && <DeleteGoal goal={deleting} onClose={() => setDeleting(null)} onDeleted={() => {}} />}
    </div>
  );
}
