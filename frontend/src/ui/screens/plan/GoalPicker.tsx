// Goals, projects and practices made or linked while planning: a picker of goals, a select for a practice, and a New
// goal field beside either that makes the goal and links it in one write. Every write goes through act, so each has
// Undo.

import { useEffect, useRef, useState } from 'react';
import { formatDate, nowInstant } from '../../../core/dates';
import { applyPlanChange } from '../../../core/plan';
import type { PlanChange } from '../../../core/plan';
import { newId } from '../../../core/records';
import { addPractice } from '../../components/editors';
import type { SaidChange } from '../../components/editors';
import type { Writer } from '../../../core/records';
import type { Fields, Objective } from '../../../core/types';
import { useApp } from '../../app/store';
import { Popover } from '../../components/Popover';
import type { Act } from './model';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../../components/ds/Controls';

/** What can be linked: the goal of a project or of a practice. */
export interface Linked {
  type: 'project' | 'practice';
  id: string;
  title: string;
  goal: string | null;
}

/** + New goal is a quiet link on desktop, and a button you can tap on phone. */
const newGoalClass = (layout: string) => (layout === 'phone' ? 'btn' : 'link small');

/** Goals a practice or project can link to: any that isn't archived. */
export const linkable = (goals: readonly Objective[]) => goals.filter((g) => g.state !== 'archived' && !g.deleted_at);

/** A goal, project or practice made in one write, whose Undo deletes it again. Each resolves to the new id once saved. */
export function useAdd(act: Act) {
  const { clock } = useApp();
  const add = async <T extends 'objective' | 'project' | 'practice'>(type: T, fields: Fields<T>, text: string) => {
    const id = newId(clock);
    const saved = await act(`add-${id}`, text, async (w) => {
      await w.create(type, fields, id);
      return { writes: [{ type, id, fields: { deleted_at: nowInstant(clock) } }] };
    });
    return saved ? id : undefined;
  };
  return {
    goal: (title: string) => add('objective', { title, state: 'active' }, `Added goal ${title}.`),
    project: (fields: Fields<'project'>) =>
      add('project', fields, `Added project ${fields.title}, ${formatDate(fields.start!)} to ${formatDate(fields.end!)}.`),
    // A practice at set times is placed as it's added, under the same Undo.
    practice: async (fields: Fields<'practice'>) => {
      const id = newId(clock);
      const saved = await act(
        `add-${id}`,
        (done) => (done as SaidChange).said,
        async (w): Promise<SaidChange> => {
          const { added, said } = await addPractice(w, fields, id, clock);
          return { ...added, said: `Added practice ${fields.title}.${said ? ` ${said}` : ''}` };
        },
      );
      return saved ? id : undefined;
    },
  };
}

/** The writes behind every link: to a goal there is, or to a new one made in the same write. */
export function useLink(act: Act, goals: readonly Objective[]) {
  const { clock } = useApp();
  const name = (id: string | null) => goals.find((g) => g.id === id)?.title;
  const relink = (w: Writer, item: Linked, goal: string | null): Promise<PlanChange> =>
    applyPlanChange(w, { writes: [{ type: item.type, id: item.id, fields: { objective_id: goal } }] });
  return {
    pick: (item: Linked, goal: string | null) =>
      act(`link-${item.id}`, goal ? `${item.title} now under ${name(goal)}.` : `${item.title} has no goal now.`, (w) => relink(w, item, goal)),
    make: (item: Linked, title: string) =>
      act(`link-${item.id}`, `Added goal ${title} and linked ${item.title}.`, async (w) => {
        const id = newId(clock);
        await w.create('objective', { title, state: 'active' }, id);
        const back = await relink(w, item, id);
        return { writes: [...back.writes, { type: 'objective', id, fields: { deleted_at: nowInstant(clock) } }] };
      }),
  };
}

/**
 * A goal's name, added with Enter or its button. Esc goes back, without closing whatever it sits in. It isn't a form
 * element, since a practice's popup, which can hold it, is one.
 */
export function NewGoalForm(props: { label: string; submit: string; onAdd(title: string): Promise<boolean>; onCancel?(): void; autoFocus?: boolean }) {
  const { layout } = useApp();
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const tie = useFieldError(error);
  const btn = { size: 'compact' as const };
  const save = async () => {
    const name = title.trim();
    if (!name) return setError('Give it a name.');
    if (await props.onAdd(name)) setTitle('');
  };
  // Heard on the element itself, before the popup or sheet around it, whose Enter saves and whose Esc closes.
  const box = useRef<HTMLDivElement>(null);
  const onKey = useRef<(event: KeyboardEvent) => void>(() => {});
  onKey.current = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && (event.target as Element).matches('input')) void save();
    else if (event.key === 'Escape' && props.onCancel) props.onCancel();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  useEffect(() => {
    const el = box.current!;
    const listen = (event: KeyboardEvent) => onKey.current(event);
    el.addEventListener('keydown', listen);
    return () => el.removeEventListener('keydown', listen);
  }, []);
  return (
    <div ref={box} className="stack8 newgoal" role="form" aria-label={props.submit}>
      <div className={layout === 'phone' ? 'row' : 'row nowrap'}>
        <input
          maxLength={MAX_TITLE}
          {...tie.field()}
          className="field grow"
          aria-label={props.label}
          placeholder={props.label}
          autoFocus={props.autoFocus ?? true}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setError('');
          }}
        />
        <Button {...btn} variant="primary" type="button" onClick={() => void save()}>
          {props.submit}
        </Button>
        {props.onCancel && (
          <Button {...btn} type="button" onClick={props.onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** Under a practice's Goal: Add goal, which makes the goal and links it at once, with Undo, while a pick waits for Save. */
export function AddGoalTo(props: { item: Linked; goals: readonly Objective[]; act: Act }) {
  const { item } = props;
  const link = useLink(props.act, props.goals);
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const back = () => {
    setAdding(false);
    setTimeout(() => add.current?.focus());
  };
  if (!adding) {
    return (
      <div className="addgoal">
        <Button ref={add} variant="quiet" size="compact" icon="plus" type="button" aria-label={`Add goal for ${item.title}`} onClick={() => setAdding(true)}>
          Add goal
        </Button>
      </div>
    );
  }
  return (
    <NewGoalForm
      label="Goal name"
      submit="Add and link"
      onCancel={back}
      onAdd={async (title) => {
        const saved = await link.make(item, title);
        if (saved) back();
        return saved;
      }}
    />
  );
}

/** Every goal, No goal, and + New goal. A choice applies at once and closes it. */
export function GoalPicker(props: { item: Linked; goals: readonly Objective[]; act: Act; onClose(): void }) {
  const { item } = props;
  const { layout } = useApp();
  const link = useLink(props.act, props.goals);
  const [adding, setAdding] = useState(false);
  const btn = { size: 'compact' as const };
  const rows = [...linkable(props.goals).map((g) => ({ id: g.id as string | null, title: g.title })), { id: null, title: 'No goal' }];
  const pick = async (goal: string | null) => {
    props.onClose();
    if (goal !== item.goal) await link.pick(item, goal);
  };
  return (
    <Popover label={`Goal for ${item.title}`} onClose={props.onClose}>
      {layout === 'phone' && <h2>Goal for {item.title}</h2>}
      <div className="stack8 goalpick">
        {rows.map((r) => (
          <Button key={r.id ?? 'none'} {...btn} className="pickrow" type="button" aria-pressed={r.id === item.goal} onClick={() => void pick(r.id)}>
            {r.title}
          </Button>
        ))}
      </div>
      {adding ? (
        <NewGoalForm
          label="Goal name"
          submit="Add and link"
          onCancel={() => setAdding(false)}
          onAdd={async (title) => {
            const saved = await link.make(item, title);
            if (saved) props.onClose();
            return saved;
          }}
        />
      ) : (
        <div>
          <button className={newGoalClass(layout)} type="button" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} />
            Add goal
          </button>
        </div>
      )}
    </Popover>
  );
}
