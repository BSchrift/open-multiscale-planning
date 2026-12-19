// Mark done, Update end date and Drop for a project. Mark done and Drop ask first, saying the time left, since they
// drop every open task. For a project with a goal and open tasks, the question has one unticked box that moves those
// tasks to the goal's backlog instead, so nothing moves unless you say so.

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { backlogTitle } from '../../../core/backlog';
import { addDays, addMonths, formatDate, formatMinutes, isDay, today } from '../../../core/dates';
import { doneDateError, minutesLeft, moveDone } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { status } from '../../../core/status';
import { getRecord } from '../../../core/records';
import { closeProject } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import { useApp, useMutation, useQuery } from '../../app/store';
import { useToast } from '../Toast';
import { usePlanChange } from './usePlanChange';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';
import { ConfirmQuestion } from '../ds/Parts';


/** A new end date, with 2 weeks, 1 month and 3 months as shortcuts from the end, or from today once it has passed. */
function ChangeEndDate(props: { plan: ProjectPlan; ctx: PlanContext; onDone?(): void }) {
  const { plan, ctx } = props;
  const id = useId();
  const apply = usePlanChange();
  const on = today(ctx.clock);
  const base = status(plan, ctx).ended ? on : plan.project.end;
  const [date, setDate] = useState(() => addMonths(base, 1));
  const error = !isDay(date) ? 'Pick a date.' : date <= on ? `Pick a date after ${formatDate(on)}.` : doneDateError(plan, date);
  const tie = useFieldError(error && isDay(date));

  const save = async () => {
    if (error) return;
    if (await apply(() => moveDone(plan, date, ctx))) props.onDone?.();
  };

  return (
    <div className="stack8">
      <label className="small quiet" htmlFor={id}>
        New end date
      </label>
      <input id={id} className="field datefield" {...tie.field()} type="date" min={addDays(on, 1)} value={date} onChange={(event) => setDate(event.target.value)} />
      <div className="row">
        <button className="dchip" type="button" onClick={() => setDate(addDays(base, 14))}>
          2 weeks
        </button>
        <button className="dchip" type="button" onClick={() => setDate(addMonths(base, 1))}>
          1 month
        </button>
        <button className="dchip" type="button" onClick={() => setDate(addMonths(base, 3))}>
          3 months
        </button>
      </div>
      {error && isDay(date) && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
      <div>
        <Button variant="primary" size="compact" type="button" disabled={!!error} onClick={save}>
          {isDay(date) ? `Update end date to ${formatDate(date)}` : 'Update end date'}
        </Button>
      </div>
    </div>
  );
}

/**
 * Mark done or Drop's question, in place of the button that asked it, so focus goes into it. Cancel, or Esc, backs out of
 * just the question and gives focus to back(), the asking button once it's back: found directly, since a tap on
 * WebKit leaves focus on the dialog around it rather than on the page.
 */
export function CloseQuestion(props: {
  state: 'finished' | 'dropped';
  /** The project's name, and the minutes of work left that closing it drops. */
  name: string;
  left: number;
  onYes(): void;
  onNo(): void;
  back(): HTMLElement | null;
  /** The open tasks, and the goal whose backlog can take them; with none, no box. */
  move?: { line: string; goal: string; checked: boolean; onChange(checked: boolean): void };
}) {
  const done = props.state === 'finished';
  const { move } = props;
  // With the box, the line above it says what's still open.
  const cost = props.left > 0 && !move ? formatMinutes(props.left) : '';
  const question = done ? `Mark ${props.name} done${cost ? ` and drop its ${cost} left` : ''}?` : `Drop ${props.name}${cost ? ` and its ${cost} left` : ''}?`;
  const no = () => {
    flushSync(props.onNo);
    props.back()?.focus();
  };
  return (
    <div
      className="stack8"
      role="alert"
      // Before the dialog around it hears Esc and closes, with whatever was typed in it.
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        no();
      }}
    >
      <div className="strong small">{question}</div>
      {move && (
        <>
          <div className="small">{move.line}</div>
          <label className="row small movecheck">
            <input type="checkbox" checked={move.checked} onChange={(event) => move.onChange(event.target.checked)} />
            Move them to {backlogTitle(move.goal)}
          </label>
        </>
      )}
      <div className="row">
        <Button {...(done ? { variant: 'primary' as const } : { variant: 'destructive' as const, filled: true })} size="compact" className="grow" type="button" onClick={props.onYes}>
          {done ? 'Yes, mark done' : 'Yes, drop'}
        </Button>
        <Button size="compact" type="button" autoFocus onClick={no}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * Mark done…, Update end date and Drop…, which ask in place of the row through ConfirmQuestion. onClosed runs once the
 * project is done or dropped, to leave its page. lead starts the row and extra ends it. changeEnd={false} leaves out
 * Update end date where an Ends field already does it. named says Mark project done… and Drop project…, for planning,
 * where the row sits among tasks and milestones.
 */
export function CloseProject(props: {
  plan: ProjectPlan;
  ctx: PlanContext;
  onClosed?(): void;
  lead?: ReactNode;
  extra?: ReactNode;
  changeEnd?: boolean;
  named?: boolean;
  /** Told as a question opens and closes, so the view's other filled button can step down while its Yes holds the fill. */
  onAsking?(asking: boolean): void;
}) {
  const { plan, ctx, changeEnd = true } = props;
  const noun = props.named ? ' project' : '';
  const name = plan.project.title;
  const { clock } = useApp();
  const toast = useToast();
  const finishRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<'finished' | 'dropped' | null>(null);
  const { onAsking } = props;
  useEffect(() => onAsking?.(!!asking), [asking, onAsking]);
  const [changing, setChanging] = useState(false);
  const [moving, setMoving] = useState(false);
  const close = useMutation(async (w, state: 'finished' | 'dropped', moveToBacklog: boolean) =>
    recorded(w.sql, await closeProject(w, plan.project.id, state, clock, { rest: moveToBacklog ? 'backlog' : 'drop' })),
  );
  const left = status(plan, ctx).leftMin;
  const goalId = plan.project.objective_id ?? '';
  const goal = useQuery((sql) => (goalId ? getRecord(sql, 'objective', goalId) : Promise.resolve(undefined)), [goalId]).data;
  const open = plan.tasks.filter((t) => !t.done_at && !t.cancelled_at);
  const openMin = open.reduce((sum, t) => sum + minutesLeft(t), 0);
  const tasks = `${open.length} ${open.length === 1 ? 'task' : 'tasks'}`;
  const move =
    goal && !goal.deleted_at && open.length > 0
      ? { line: `${tasks} ${open.length === 1 ? 'is' : 'are'} still open${openMin ? `, ${formatMinutes(openMin)}` : ''}.`, goal: goal.title, checked: moving, onChange: setMoving }
      : undefined;

  const confirm = async () => {
    if (!asking) return;
    const moved = !!move && moving;
    const done = await close.run(asking, moved);
    setAsking(null);
    setMoving(false);
    if (!done) return;
    const word = asking === 'finished' ? `Marked ${name} done.` : `Dropped ${name}.`;
    const said = moved ? `${word} ${open.length} open ${open.length === 1 ? 'task' : 'tasks'} moved to ${goal!.title}.` : asking === 'finished' && open.length ? `${word} Open tasks dropped.` : word;
    toast.show(said, { step: { name: asking === 'finished' ? (props.named ? 'Mark project done' : 'Mark done') : props.named ? 'Drop project' : 'Drop', words: word, subject: { type: 'project', id: plan.project.id }, ...done } });
    props.onClosed?.();
  };

  if (asking) {
    const done = asking === 'finished';
    // What goes: the open tasks and their time, which a goal's own list can take instead.
    const line = open.length ? `${tasks} still open${openMin ? `, ${formatMinutes(openMin)}` : ''}.` : left ? `${formatMinutes(left)} left.` : 'Nothing under it is still open.';
    return (
      <ConfirmQuestion<'drop' | 'backlog'>
        question={done ? `Mark ${name} done?` : `Drop ${name}?`}
        line={line}
        yes={done ? 'Yes, mark done' : 'Yes, drop'}
        verb={done ? 'primary' : 'destructive'}
        onYes={confirm}
        onCancel={() => {
          flushSync(() => {
            setAsking(null);
            setMoving(false);
          });
          (done ? finishRef : dropRef).current?.focus();
        }}
        {...(move
          ? {
              choice: {
                label: open.length === 1 ? 'Its open task' : 'Its open tasks',
                options: [
                  ['drop', `Drop ${open.length === 1 ? 'it' : 'them'}${openMin ? `, ${formatMinutes(openMin)} off the project` : ''}`],
                  ['backlog', `Move ${open.length === 1 ? 'it' : 'them'} to ${move.goal}`],
                ] as const,
                value: moving ? 'backlog' : 'drop',
                onChange: (to: 'drop' | 'backlog') => setMoving(to === 'backlog'),
              },
            }
          : {})}
      />
    );
  }
  return (
    <div className="stack8">
      <div className="row pastacts">
        {props.lead}
        <Button ref={finishRef} size="compact" type="button" onClick={() => setAsking('finished')}>
          {props.named ? 'Mark project done…' : 'Mark done…'}
        </Button>
        {changeEnd && (
          <Button size="compact" type="button" aria-expanded={changing} onClick={() => setChanging(!changing)}>
            Update end date
          </Button>
        )}
        <Button ref={dropRef} variant="destructive" size="compact" type="button" onClick={() => setAsking('dropped')}>
          Drop{noun}…
        </Button>
        {props.extra}
      </div>
      {changing && <ChangeEndDate plan={plan} ctx={ctx} onDone={() => setChanging(false)} />}
    </div>
  );
}
