// Mark done, Update end date and Drop for a project. On a project with open tasks, Mark done and Drop open one dialog,
// a sheet on phone, that asks where each task goes: Mark done, its goal's backlog, One offs, the Inbox, another project
// or one of its milestones, or Delete. Nothing is dropped unless that's chosen, and one Undo reverses it all. Every place
// that closes a project opens this same dialog. With no open tasks they ask a short question in place.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { backlogTitle } from '../../../core/backlog';
import { addDays, addMonths, formatDate, formatMinutes, isDay, today } from '../../../core/dates';
import { doneDateError, minutesLeft, moveDone, withNoEstimate } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { status } from '../../../core/status';
import { closeProject, isOpenTask, taskHomes } from '../../../core/tasks';
import type { TaskGoes } from '../../../core/tasks';
import type { Project, Task } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useLargeText } from '../../app/largeText';
import { useApp, useMutation, useQuery } from '../../app/store';
import { Sheet, SheetHead } from '../Sheet';
import { useToast } from '../Toast';
import { useProjectWhens } from '../useProjectWhens';
import { usePlanChange } from './usePlanChange';
import { PlacePicker } from './PlacePicker';
import type { PlaceGroup, PlaceOption } from './PlacePicker';
import { sayMinutes } from './PracticeSchedule';
import { Button } from '../ds/Button';
import { Fold } from '../ds/Fold';
import { useFieldError } from '../ds/Controls';
import { Icon } from '../ds/Icon';
import { giveBack } from '../giveBack';
import './close.css';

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
    const { id: project, title } = plan.project;
    if (await apply(() => moveDone(plan, date, ctx), { message: `${title} now ends ${formatDate(date)}.`, name: 'Update end date', subject: { type: 'project', id: project }, focusUndo: true })) props.onDone?.();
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
 * Drop's question for a project with no open tasks, in place of the button that asked it, so focus goes
 * into it. Cancel, or Esc, backs out of just the question and gives focus to back(), the asking button once it's back:
 * found directly, since a tap on WebKit leaves focus on the dialog around it rather than on the page.
 */
export function DropQuestion(props: {
  /** The project's name, and the minutes of work left that closing it drops. */
  name: string;
  left: number;
  onYes(): void;
  onNo(): void;
  back(): HTMLElement | null;
}) {
  const cost = props.left > 0 ? formatMinutes(props.left) : '';
  const no = () => {
    flushSync(props.onNo);
    giveBack(props.back());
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
      <div className="strong small">
        Drop {props.name}
        {cost && ` and its ${cost} left`}?
      </div>
      <div className="row">
        <Button size="compact" type="button" autoFocus onClick={no}>
          Cancel
        </Button>
        <Button variant="destructive" filled size="compact" className="grow" type="button" onClick={props.onYes}>
          Yes, drop
        </Button>
      </div>
    </div>
  );
}

/** What Yes in the close dialog chose: each task's place, where any other goes, and the words that say what happened. */
export interface Closing {
  each: Record<string, TaskGoes>;
  rest: TaskGoes | 'drop';
  said: string;
}

const ALL = 'all';
const tasksWord = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`;

/**
 * Where a task of this project can go: Mark done, which most do as the project is done, then the places Belongs to offers
 * but for this project itself, its goal's backlog, One offs, the Inbox and other projects, each with its open milestones
 * under it, then Delete. Keyed as the dialog keeps them, each with its name and where it sends the task.
 */
function placesOf(project: Project, homes: Awaited<ReturnType<typeof taskHomes>> | undefined, whens: ReadonlyMap<string, string>) {
  const goal = homes?.goals.find((g) => g.id === project.objective_id);
  const goes = new Map<string, TaskGoes>([
    ['backlog', 'backlog'],
    ['oneoffs', 'oneoffs'],
    ['inbox', 'inbox'],
    ['done', 'done'],
    ['delete', 'delete'],
  ]);
  const near: PlaceOption[] = [...(goal ? [{ key: 'backlog', label: backlogTitle(goal.title) }] : []), { key: 'oneoffs', label: 'One offs' }, { key: 'inbox', label: 'Inbox' }];
  const other: PlaceOption[] = [];
  for (const p of homes?.projects ?? []) {
    if (p.id === project.id) continue;
    const when = whens.get(p.id);
    other.push({ key: `p:${p.id}`, label: p.title, kind: 'project', when });
    goes.set(`p:${p.id}`, { project: p.id, milestone: null });
    for (const m of homes!.milestones.filter((x) => x.project_id === p.id)) {
      other.push({ key: `m:${m.id}`, label: `${p.title}, ${m.title}`, shown: m.title, said: `${m.title}, in ${p.title}`, kind: 'milestone', under: `p:${p.id}`, when });
      goes.set(`m:${m.id}`, { project: p.id, milestone: m.id });
    }
  }
  const groups: PlaceGroup[] = [
    { key: 'done', pinned: 'head', options: [{ key: 'done', label: 'Mark done', kind: 'done' }] },
    { key: 'near', options: near },
    ...(other.length ? [{ key: 'other', label: 'Other projects', options: other }] : []),
    { key: 'delete', pinned: 'foot', options: [{ key: 'delete', label: 'Delete', danger: true }] },
  ];
  return { groups, goes, labels: new Map(groups.flatMap((g) => g.options).map((o) => [o.key, o.label])) };
}

/**
 * What closing did, verbs first: "Marked Kitchen renovation done. Moved 2 tasks, marked 1 done, deleted 1.", or with
 * every task moved to one place, "Moved 4 tasks to Home, No project." Each task's place is a key, or drop.
 */
function closedSaid(name: string, state: 'finished' | 'dropped', outcomes: readonly string[], labels: ReadonlyMap<string, string>): string {
  const moved = outcomes.filter((k) => k !== 'done' && k !== 'delete' && k !== 'drop');
  const n = (k: string) => outcomes.filter((o) => o === k).length;
  const to = moved.length === outcomes.length && new Set(moved).size === 1 ? ` to ${labels.get(moved[0]!)}` : '';
  const parts = (
    [
      [moved.length, (t: string) => `moved ${moved.length}${t}${to}`],
      [n('done'), (t: string) => `marked ${n('done')}${t} done`],
      [n('delete'), (t: string) => `deleted ${n('delete')}${t}`],
      [n('drop'), (t: string) => `dropped ${n('drop')}${t}`],
    ] as const
  )
    .filter(([count]) => count > 0)
    // Only the first says what was counted.
    .map(([count, say], i) => say(i === 0 ? ` ${count === 1 ? 'task' : 'tasks'}` : ''));
  const said = parts.join(', ');
  return `${state === 'finished' ? `Marked ${name} done.` : `Dropped ${name}.`} ${said.charAt(0).toUpperCase()}${said.slice(1)}.`;
}

/**
 * Mark done or Drop on a project with open tasks: a dialog, a sheet on phone, asking where each task goes. Its title is
 * the question, with the tasks and their time under it; All N tasks sets every row at once, and each row opens the
 * list of places. Every row starts on Choose. Yes with a row still on Choose doesn't close the project: the dialog's
 * content asks where those tasks go, or to drop them, and Back returns with every choice kept. On Yes, onYes gets each
 * task's place, as one change for one Undo. Cancel or Esc closes it with nothing changed, focus back on the asking
 * button. A task added on another device while it's open joins on Choose, or on All N tasks' place once one is set.
 */
export function CloseDialog(props: {
  plan: ProjectPlan;
  state: 'finished' | 'dropped';
  onYes(closing: Closing): void;
  onNo(): void;
  /** The button that asked, for focus on Cancel. */
  back(): HTMLElement | null;
}) {
  const { plan, state } = props;
  const { layout } = useApp();
  const phone = layout === 'phone';
  const large = useLargeText();
  const big = phone && large;
  const done = state === 'finished';
  const name = plan.project.title;
  const homes = useQuery((sql) => taskHomes(sql), []).data;
  const { groups, goes, labels } = placesOf(plan.project, homes, useProjectWhens());
  const tasks = plan.tasks.filter((t) => isOpenTask(t) && !t.deleted_at);
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  // All N tasks' place, for any row not set on its own, and any task that arrives.
  const [all, setAll] = useState<string | null>(null);
  // The tasks the follow-up asks about, once Yes found them on Choose.
  const [follow, setFollow] = useState<readonly string[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const refs = useRef(new Map<string, HTMLElement | null>());
  const heading = useRef<HTMLHeadingElement>(null);
  // Where focus goes once the content it's waiting for is drawn: the heading as it opens and as the follow-up shows.
  const focusOn = useRef<string | null>('heading');
  useLayoutEffect(() => {
    const at = focusOn.current;
    if (!at) return;
    focusOn.current = null;
    (at === 'heading' ? heading.current : refs.current.get(at))?.focus();
  });

  const placeOf = (id: string) => {
    const key = chosen[id] ?? all;
    return key && labels.has(key) ? key : null;
  };
  const rows = follow ? tasks.filter((t) => follow.includes(t.id) || !placeOf(t.id)) : tasks;
  const n = rows.length;
  const keys = rows.map((t) => placeOf(t.id));
  const shared = keys.length && keys.every((k) => k && k === keys[0]) ? keys[0]! : null;
  const bulkShown = shared ? labels.get(shared)! : keys.every((k) => !k) ? 'Choose' : 'Mixed';
  const bulkLabel = follow && n === 2 ? 'Both tasks' : `All ${n} tasks`;
  const ready = keys.every(Boolean);
  const total = tasks.reduce((sum, t) => sum + minutesLeft(t), 0);
  const title = follow ? (n === 1 ? 'Where does this task go?' : `Where do these ${n} tasks go?`) : done ? `Mark ${name} done?` : `Drop ${name}?`;

  const pick = (key: string) => {
    if (open === ALL) {
      if (follow) setChosen((c) => ({ ...c, ...Object.fromEntries(rows.map((t) => [t.id, key])) }));
      else {
        setAll(key);
        setChosen({});
      }
      setSaid(`${tasksWord(n)}: ${labels.get(key)}.`);
    } else if (open) setChosen((c) => ({ ...c, [open]: key }));
    setOpen(null);
  };
  /** Closes the project, with each task where it was sent; with dropping, the follow-up's tasks are dropped. */
  const finish = (dropping: boolean) => {
    const asked = new Set(rows.map((t) => t.id));
    const each: Record<string, TaskGoes> = {};
    const outcomes: string[] = [];
    for (const t of tasks) {
      const key = dropping && asked.has(t.id) ? null : placeOf(t.id);
      if (key) each[t.id] = goes.get(key)!;
      outcomes.push(key ?? 'drop');
    }
    const rest = !dropping && all && labels.has(all) ? goes.get(all)! : 'drop';
    props.onYes({ each, rest, said: closedSaid(name, state, outcomes, labels) });
  };
  const yes = () => {
    if (!follow) {
      const unplaced = tasks.filter((t) => !placeOf(t.id)).map((t) => t.id);
      if (!unplaced.length) return finish(false);
      setOpen(null);
      setSaid('');
      setFollow(unplaced);
      focusOn.current = 'heading';
      return;
    }
    if (ready) return finish(false);
    // Pressed early, it goes to the choice still to make.
    const to = n === 1 ? rows[0]!.id : ALL;
    refs.current.get(to)?.focus();
    setOpen(to);
  };
  const back = () => {
    setFollow(null);
    setOpen(null);
    focusOn.current = tasks.find((t) => !placeOf(t.id))?.id ?? 'heading';
  };
  const no = () => {
    flushSync(props.onNo);
    giveBack(props.back());
  };
  const esc = () => (follow ? back() : no());

  const chevron = <Icon name={phone ? 'chevron-right' : 'chevron-down'} />;
  const row = (t: Task, button: boolean) => {
    const min = minutesLeft(t);
    if (!button) {
      return (
        <li key={t.id}>
          <div className="clrow">
            <span className="clmain">
              <span className="clname">{t.title}</span>
              {min > 0 && (
                <span className="clmeta">
                  <span aria-hidden="true">{formatMinutes(min)}</span>
                  <span className="sr">{sayMinutes(min)}</span>
                </span>
              )}
            </span>
          </div>
        </li>
      );
    }
    const key = placeOf(t.id);
    const shown = key ? labels.get(key)! : 'Choose';
    const value = <span className={`clval${key ? (key === 'delete' ? ' del' : '') : ' empty'}`}>{shown}</span>;
    return (
      <li key={t.id}>
        <button
          ref={(el) => void refs.current.set(t.id, el)}
          className="clrow"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open === t.id}
          aria-label={[t.title, min > 0 ? sayMinutes(min) : '', shown].filter(Boolean).join(', ')}
          onClick={() => setOpen(open === t.id ? null : t.id)}
        >
          <span className="clmain">
            <span className="clname">{t.title}</span>
            {phone ? (
              <span className="clmeta">
                {min > 0 && <span>{formatMinutes(min)}</span>}
                {min > 0 && !big && <span aria-hidden="true">·</span>}
                <span className="clvline">
                  {value}
                  {big && chevron}
                </span>
              </span>
            ) : (
              min > 0 && <span className="clmeta">{formatMinutes(min)}</span>
            )}
          </span>
          {phone ? (
            !big && chevron
          ) : (
            <span className="clend">
              {value}
              {chevron}
            </span>
          )}
        </button>
      </li>
    );
  };

  const size = phone ? undefined : ('compact' as const);
  const yesButton = (
    <Button
      key="yes"
      {...(done ? { variant: 'primary' as const } : { variant: 'destructive' as const, filled: true })}
      size={size}
      type="button"
      aria-disabled={follow && !ready ? true : undefined}
      onClick={yes}
    >
      {done ? 'Yes, mark done' : 'Yes, drop'}
    </Button>
  );
  const buttons = follow
    ? [
        <Button key="back" variant="quiet" size={size} className="clback" type="button" onClick={back}>
          Back
        </Button>,
        <Button key="drop" variant="destructive" size={size} type="button" onClick={() => finish(true)}>
          {n === 1 ? 'Drop task' : `Drop ${n} tasks`}
        </Button>,
        yesButton,
      ]
    : [
        <Button key="no" size={size} type="button" onClick={no}>
          Cancel
        </Button>,
        yesButton,
      ];
  const picking = open === ALL ? bulkLabel : tasks.find((t) => t.id === open)?.title;

  return (
    <Sheet label={title} className={`cldlg${big ? ' clbig' : n > 6 ? ' clscroll' : ''}`} ownTop onClose={esc}>
      <div className="cltop">
        {phone && <div className="clgrab" aria-hidden="true" />}
        <SheetHead
          title={title}
          headRef={heading}
          under={!follow && <div className="clsub">{`${tasks.length} open ${tasks.length === 1 ? 'task' : 'tasks'}${total ? `, ${formatMinutes(total)}${withNoEstimate(tasks)}` : ''}`}</div>}
          onClose={no}
        />
      </div>
      <div className="clbody">
        {n > 1 && (
          <div className="clall">
            <span className="clalln" aria-hidden="true">
              {bulkLabel}
            </span>
            <Button
              ref={(el) => void refs.current.set(ALL, el)}
              size="compact"
              className="clbulk"
              type="button"
              label={`${bulkLabel}, ${bulkShown}`}
              aria-haspopup="dialog"
              aria-expanded={open === ALL}
              onClick={() => setOpen(open === ALL ? null : ALL)}
            >
              <span>{bulkShown}</span>
              {chevron}
            </Button>
          </div>
        )}
        <span className="sr" aria-live="polite">
          {said}
        </span>
        <ul className="cllist" role="list" aria-label={follow ? 'Tasks with no place' : 'Open tasks'}>
          {rows.map((t) => row(t, !follow || n === 1))}
        </ul>
      </div>
      <div className="clfoot">{buttons}</div>
      {open && picking !== undefined && (
        <PlacePicker
          label={picking}
          anchor={refs.current.get(open) ?? null}
          groups={groups}
          value={open === ALL ? shared : placeOf(open)}
          onChoose={pick}
          onClose={() => setOpen(null)}
        />
      )}
    </Sheet>
  );
}

/**
 * Mark done and Drop for a project: which one is asking, and what it draws. With no open tasks, Mark done does it at
 * once, as a task's does, and question is Drop's short question, drawn in place of the buttons; with open tasks, dialog
 * is the close dialog, drawn wherever suits, such as beside a project's popup, whose place it takes. onClosed runs once
 * the project is done or dropped. `stays` is for a popup still open then, which keeps focus rather than its toast's Undo
 * taking it.
 */
export function useCloseProject(plan: ProjectPlan, ctx: PlanContext, opts: { named?: boolean | undefined; stays?: boolean; onClosed?: ((state: 'finished' | 'dropped') => void) | undefined } = {}) {
  const name = plan.project.title;
  const { clock } = useApp();
  const toast = useToast();
  const finishRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<'finished' | 'dropped' | null>(null);
  const close = useMutation(async (w, state: 'finished' | 'dropped', closing?: Closing) =>
    recorded(w.sql, await closeProject(w, plan.project.id, state, clock, closing)),
  );
  const tasksOpen = plan.tasks.some((t) => isOpenTask(t) && !t.deleted_at);
  const back = () => (asking === 'finished' ? finishRef : dropRef).current;

  const confirm = async (state: 'finished' | 'dropped', closing?: Closing) => {
    const done = await close.run(state, closing);
    setAsking(null);
    if (!done) return;
    const word = state === 'finished' ? `Marked ${name} done.` : `Dropped ${name}.`;
    toast.show(closing?.said ?? word, {
      step: { name: state === 'finished' ? (opts.named ? 'Mark project done' : 'Mark done') : opts.named ? 'Drop project' : 'Drop', words: word, subject: { type: 'project', id: plan.project.id }, ...done },
      // The dialog has gone, or the row its button was in, so focus goes to Undo.
      ...((closing || !opts.onClosed) && !(opts.stays && state === 'finished') ? { focusUndo: true } : {}),
    });
    opts.onClosed?.(state);
  };

  return {
    finishRef,
    dropRef,
    ask: (state: 'finished' | 'dropped') => {
      if (state === 'dropped' || tasksOpen) setAsking(state);
      else if (!close.pending) void confirm(state);
    },
    question: asking && !tasksOpen && (
      <DropQuestion name={name} left={status(plan, ctx).leftMin} onYes={() => void confirm('dropped')} onNo={() => setAsking(null)} back={back} />
    ),
    dialog: asking && tasksOpen && <CloseDialog plan={plan} state={asking} onYes={(closing) => void confirm(asking, closing)} onNo={() => setAsking(null)} back={back} />,
  };
}

type CloseControls = ReturnType<typeof useCloseProject>;

interface CloseProps {
  plan: ProjectPlan;
  ctx: PlanContext;
  extra?: ReactNode;
  finish?: boolean;
  named?: boolean;
  /** From useCloseProject, for a caller that draws the close dialog itself. */
  closing?: CloseControls;
}

/**
 * Mark done, Update end date and Drop. extra sits beside the three buttons. finish={false} leaves out Mark done, where
 * it's beside the project's status already.
 * named says Mark project done and Drop project, for planning, where the row sits among tasks and milestones.
 */
export function CloseProject(props: CloseProps) {
  return props.closing ? <CloseButtons {...props} closing={props.closing} /> : <OwnClose {...props} />;
}

function OwnClose(props: CloseProps) {
  const closing = useCloseProject(props.plan, props.ctx, props);
  return (
    <>
      <CloseButtons {...props} closing={closing} />
      {closing.dialog}
    </>
  );
}

function CloseButtons(props: CloseProps & { closing: CloseControls }) {
  const { plan, ctx, finish = true, closing } = props;
  const noun = props.named ? ' project' : '';
  const [changing, setChanging] = useState(false);
  if (closing.question) return closing.question;
  return (
    <div className="stack8">
      <div className="row pastacts">
        {finish && (
          <Button ref={closing.finishRef} size="compact" type="button" onClick={() => closing.ask('finished')}>
            {props.named ? 'Mark project done' : 'Mark done'}
          </Button>
        )}
        <Button size="compact" type="button" aria-expanded={changing} onClick={() => setChanging(!changing)}>
          Update end date
        </Button>
        <Button ref={closing.dropRef} variant="destructive" size="compact" type="button" onClick={() => closing.ask('dropped')}>
          Drop{noun}
        </Button>
        {props.extra}
      </div>
      <Fold open={changing}>
        <ChangeEndDate plan={plan} ctx={ctx} onDone={() => setChanging(false)} />
      </Fold>
    </div>
  );
}
