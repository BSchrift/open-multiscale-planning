// PROTOTYPE: Plan as cards. What the page and its opened views share: menus, changes to a goal, adding, and Archived.

import { useState } from 'react';
import type { FormEvent, MouseEvent, ReactNode } from 'react';
import { MAX_TITLE } from '../../../../core/captureTitle';
import { localDate, nowInstant } from '../../../../core/dates';
import { cadenceBefore, nextStretch, restoreProject } from '../../../../core/plan';
import type { PlanContext } from '../../../../core/plan';
import type { Fields, Objective } from '../../../../core/types';
import { recorded } from '../../../../core/undo';
import { useApp, useMutation, useToday } from '../../../app/store';
import { Button } from '../../../components/ds/Button';
import { Fold } from '../../../components/ds/Fold';
import { PracticeAdd, ProjectAdd, usePlanChange } from '../../../components/editors';
import { Menu } from '../../../components/Menu';
import type { MenuEntry } from '../../../components/Menu';
import { Pill } from '../../../components/Pill';
import { useToast } from '../../../components/Toast';
import { BacklogAdd } from '../../goals/BacklogView';
import { DeleteGoal } from '../../goals/GoalsPage';
import type { PlanData } from '../data';

/** A button that opens a menu under it. */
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
        setAt({ x: r.left, y: r.bottom + 4, from: e.currentTarget });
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

/** Where a goal stands with nothing active under it: resting until a date, or asked about, as Goals asked. */
export function useGoalState(data: PlanData, ctx: PlanContext) {
  const { clock } = useApp();
  const on = useToday();
  return (goal: Objective, has: boolean) => {
    const notNow = !has && goal.state === 'not_now' && !!goal.not_now_until && goal.not_now_until > on;
    const changed = data.changed[goal.id];
    const quiet = changed !== undefined && localDate(changed, clock.zone()) <= cadenceBefore(ctx.settings, on);
    return { notNow, asks: !has && !notNow && (goal.state === 'not_now' || quiet) };
  };
}

/** What changes a goal: rename, delete, Not now, Drop and Restore, each with its Undo. */
export function useGoalChanges(ctx: PlanContext) {
  const on = useToday();
  const toast = useToast();
  const set = useMutation(async (w, id: string, fields: Fields<'objective'>) => recorded(w.sql, { writes: [{ type: 'objective', id, fields: await w.set('objective', id, fields) }] }));
  const change = async (goal: Objective, fields: Fields<'objective'>, name: string, message: string) => {
    const done = await set.run(goal.id, fields);
    if (done) toast.show(message, { step: { name, subject: { type: 'objective', id: goal.id }, ...done } });
    return done;
  };
  return {
    rename: (goal: Objective, title: string) => change(goal, { title }, 'Rename', `Renamed to ${title}.`),
    notNow: (goal: Objective) => change(goal, { state: 'not_now', not_now_until: nextStretch(ctx.settings, on).start }, 'Not now', `${goal.title}: not now.`),
    drop: (goal: Objective) => change(goal, { state: 'archived' }, 'Drop', `Dropped ${goal.title}.`),
    restore: (goal: Objective) => change(goal, { state: 'active', not_now_until: null }, 'Restore', `Restored ${goal.title}.`),
  };
}

export type Adding = 'project' | 'practice' | 'task';

/** + Add in a goal's view, by its title and at its foot: a project, a practice or a task under it. With no goal, not a task. */
export function AddButton(props: { goal: Objective | null; iconOnly?: boolean; onChoose(what: Adding): void }) {
  const { goal } = props;
  const name = goal ? `Add to ${goal.title}` : 'Add with no goal';
  return (
      <MenuButton
        label={name}
        entries={[{ id: 'project', label: 'Add project' }, { id: 'practice', label: 'Add practice' }, ...(goal ? [{ id: 'task', label: 'Add task' }] : [])]}
        onChoose={(id) => props.onChoose(id as Adding)}
      >
        {(open, on) =>
          props.iconOnly ? (
            <Button variant="icon" icon="plus" label={name} type="button" aria-haspopup="menu" aria-expanded={on} onClick={open} />
          ) : (
            <Button variant="quiet" icon="plus" type="button" aria-haspopup="menu" aria-expanded={on} aria-label={name} onClick={open}>
              Add
            </Button>
          )
        }
      </MenuButton>
  );
}

/** The form for what Add was asked for, where it was asked. */
export function AddForm(props: { goal: Objective | null; data: PlanData; adding: Adding | null; onClose(): void }) {
  const { goal, data, adding, onClose: close } = props;
  return (
    <>
      {adding === 'project' && <ProjectAdd objectiveId={goal?.id ?? null} {...(goal ? { goalTitle: goal.title } : { goals: data.objectives })} onClose={close} />}
      {adding === 'practice' && <PracticeAdd goals={data.objectives} objectiveId={goal?.id ?? null} onClose={close} />}
      {adding === 'task' && goal && <BacklogAdd goal={goal} onClose={close} />}
    </>
  );
}

/** The foot of the cards: Add goal, and Add practice while nothing is without a goal, since No goal has its own then. */
export function AddGoalOrPractice(props: { data: PlanData; loose: boolean }) {
  const { clock } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [practice, setPractice] = useState(false);
  const [title, setTitle] = useState('');
  const add = useMutation(async (w, name: string) => {
    const id = await w.create('objective', { title: name, state: 'active' });
    return { id, ...(await recorded(w.sql, { writes: [{ type: 'objective', id, fields: { deleted_at: nowInstant(clock) } }] })) };
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return;
    const added = await add.run(name);
    if (!added) return;
    const { id, ...done } = added;
    setTitle('');
    setOpen(false);
    toast.show(`Added ${name}.`, { step: { name: 'Add', subject: { type: 'objective', id }, ...done } });
  };
  return (
    <div className="pcfoot">
      <div className="row">
        <Button variant="quiet" icon="plus" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          Add goal
        </Button>
        {!props.loose && (
          <Button variant="quiet" icon="plus" type="button" onClick={() => setPractice(true)}>
            Add practice
          </Button>
        )}
      </div>
      <Fold open={open}>
        <form className="row nowrap pcnewgoal" onSubmit={submit}>
          <input maxLength={MAX_TITLE} className="field grow" aria-label="New goal" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
          <Button type="submit">Add</Button>
        </form>
      </Fold>
      {practice && <PracticeAdd goals={props.data.objectives} objectiveId={null} onClose={() => setPractice(false)} />}
    </div>
  );
}

/** Done and dropped projects, and dropped goals, each with Restore. */
export function Archived(props: { data: PlanData; ctx: PlanContext }) {
  const { data } = props;
  const goals = useGoalChanges(props.ctx);
  const apply = usePlanChange();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<Objective | null>(null);
  const dropped = data.objectives.filter((g) => g.state === 'archived');
  const closed = data.plans.filter((p) => p.project.state !== 'active' && p.project.state !== 'paused');
  if (!dropped.length && !closed.length) return null;
  return (
    <div className="stack8 archived">
      <div>
        <button className="seclabel" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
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
              <Button size="compact" type="button" aria-label={`Delete ${g.title}`} onClick={() => setDeleting(g)}>
                Delete
              </Button>
            </span>
          </div>
        ))}
        {closed.map((plan) => (
          <div key={plan.project.id} className="between archrow">
            <span className="row">
              <span>{plan.project.title}</span>
              <Pill tone="grey">{plan.project.state === 'finished' ? 'Done' : 'Dropped'}</Pill>
            </span>
            <Button
              size="compact"
              type="button"
              aria-label={`Restore ${plan.project.title}`}
              onClick={() => apply(() => restoreProject(plan), { message: `Restored ${plan.project.title}.`, name: 'Restore', subject: { type: 'project', id: plan.project.id } })}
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
