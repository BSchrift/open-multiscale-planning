// PROTOTYPE, for the proposal to make Plan and Goals one page. Two arrangements of the same rows, under the stretch card:
//   A, by goal (the default): each goal in turn, with its projects on the stretch's timeline, its practices and its own
//      tasks. The months stay pinned over the projects, so every goal's tracks read as one timeline. What needs a look is
//      at the top.
//   B, by when (?option=b): every project on one timeline, late first, its goal named small, then practices, one offs
//      and the goals themselves. A goal chosen at the top narrows all of them to it.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, MouseEvent, ReactNode } from 'react';
import { backlogId } from '../../../core/backlog';
import { MAX_TITLE } from '../../../core/captureTitle';
import { formatDate, formatMinutes, localDate, nowInstant, thisWeek } from '../../../core/dates';
import { cadenceBefore, minutesLeft, nextStretch, restoreProject } from '../../../core/plan';
import type { PlanContext, Stretch } from '../../../core/plan';
import { colourOf } from '../../../core/tags';
import { isOpenTask } from '../../../core/tasks';
import type { Fields, Objective, Practice } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useLargeText } from '../../app/largeText';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useStickyState, useToday } from '../../app/store';
import { useOpenPractice } from '../../components/blocks/BlockName';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { PracticeAdd, ProjectAdd, usePlanChange } from '../../components/editors';
import { practiceRule } from '../../components/editors/PracticeSchedule';
import { Menu } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { Pill } from '../../components/Pill';
import { useOpenTask } from '../../components/task/TaskName';
import { useToast } from '../../components/Toast';
import { useFocusLanding } from '../../components/useFocusLanding';
import { BacklogAdd, BacklogBody } from '../goals/BacklogView';
import { DeleteGoal, RenameGoal } from '../goals/GoalsPage';
import { ProjectBody } from '../goals/ProjectView';
import { GoalNotes } from '../notes/NoteList';
import type { PlanData } from './data';
import { oneOffsIn, oneOffWhen } from './model';
import type { StretchRow, WeekOnPlan } from './model';
import { AimBar, Axis, Legend, plural, Track } from './Timeline';

/** Which arrangement to draw: A, or B with ?option=b. */
export const planOption = () => (new URLSearchParams(location.search).get('option') === 'b' ? 'b' : 'a');

export interface OnePageProps {
  data: PlanData;
  /** Every project going, late ones first. */
  rows: StretchRow[];
  st: Stretch;
  ctx: PlanContext;
  phone: boolean;
  wk: WeekOnPlan | null;
  /** A goal, practice or project a link opens. */
  show?: string | undefined;
  /** A project the top of the page opens. */
  jump: { id: string } | null;
  /** The next stretch's plan, once it's planned, which A puts over Archived. */
  next?: ReactNode;
}

const NO_GOAL = 'nogoal';

/** The goals still held, in their order, and which of them something is under. */
function goalsOf(data: PlanData) {
  const goals = data.objectives.filter((g) => g.state !== 'archived').sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const ids = new Set(goals.map((g) => g.id));
  return { goals, homeOf: (id: string | null | undefined) => (id && ids.has(id) ? id : NO_GOAL) };
}

const going = (data: PlanData) => data.practices.filter((p) => p.state !== 'ended');
const backlogOf = (data: PlanData, goal: Objective) => data.backlogs.find((b) => b.project.id === backlogId(goal.id));

/** What a project can need a look for, worst first, by its pill (core/status.ts), and how a folded goal counts it. */
const NEEDS: Record<string, { rank: number; count: string }> = {
  Overdue: { rank: 0, count: 'overdue' },
  'Past end date': { rank: 1, count: 'past end date' },
  Behind: { rank: 2, count: 'behind' },
  'No tasks': { rank: 3, count: 'with no tasks' },
};

/** The projects that need a look, worst first. A paused one doesn't. */
export const needsALook = (rows: readonly StretchRow[]) => rows.filter((r) => r.st.pill in NEEDS).toSorted((a, b) => NEEDS[a.st.pill]!.rank - NEEDS[b.st.pill]!.rank);

/** "1 overdue, 2 behind", each in its colour, for a folded goal. */
function NeedsLine(props: { rows: readonly StretchRow[] }) {
  const needs = needsALook(props.rows);
  return Object.entries(NEEDS).map(([pill, { count }]) => {
    const of = needs.filter((r) => r.st.pill === pill);
    return of.length > 0 && <span key={pill} className={of[0]!.st.tone === 'red' ? 'latetext' : 'pgwarn'}>{` · ${of.length} ${count}`}</span>;
  });
}

/** How many rows the card at the top shows before Show more. */
const NEEDS_SHOWN = 5;

/** Each project that needs a look, at the top of the page: a line with its status, one press from its tasks. */
export function NeedsCard(props: { rows: StretchRow[]; phone: boolean; onOpen(id: string): void }) {
  const [all, setAll] = useState(false);
  const id = useId();
  const line = ({ plan: { project }, st }: StretchRow) => (
    <button key={project.id} type="button" className="stitem" aria-label={`${project.title}, ${st.pill}`} onClick={() => props.onOpen(project.id)}>
      <span className="stitemtext">
        <span className="grow">{project.title}</span> <Pill tone={st.tone}>{st.pill}</Pill>
      </span>
      <Icon name="chevron-right" size={16} />
    </button>
  );
  const rest = props.rows.slice(NEEDS_SHOWN);
  return (
    <section className="card stlist needscard" aria-label="Needs a look">
      {!props.phone && <h2 className="sttitle">Needs a look</h2>}
      {props.rows.slice(0, NEEDS_SHOWN).map(line)}
      {rest.length > 0 && (
        <>
          <Fold open={all} id={id}>
            {rest.map(line)}
          </Fold>
          <div className="pgadd">
            <Button variant="quiet" size="compact" type="button" aria-expanded={all} aria-controls={id} onClick={() => setAll(!all)}>
              {all ? 'Show less' : `Show ${rest.length} more`}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/** An aim's or a practice's week in the This week column, whose head says which week. */
const inColumn = (text: string) => text.replace(' this week', '');

/** A button that opens a menu under it. */
function MenuButton(props: { label: string; entries: readonly MenuEntry[]; onChoose(id: string): void; children(open: (e: MouseEvent<HTMLButtonElement>) => void, on: boolean): ReactNode }) {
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

/** A project on the timeline. It opens on its own page on phone, and in place on desktop. */
function ProjectRow(props: OnePageProps & { row: StretchRow; aims: boolean; open: boolean; goal?: string | undefined; onToggle(): void; onMoved?(goal: string | null): void }) {
  const { row, st, ctx, data, phone, wk, aims, open: isOpen, goal } = props;
  const nav = useNav();
  const on = useToday();
  const { clock } = useApp();
  const { project } = row.plan;
  const aim = wk?.aims[project.id];
  // The words shown, in their order, then what only the timeline shows (WCAG 2.5.3 Label in Name).
  const name = `${project.title}, ${plural(row.tasks, 'task')}. ${goal ? `${goal}. ` : ''}${row.st.pill}. ${row.next.text}. ${aim ? `${aim.text}. ` : ''}${row.span}`;
  return (
    <div className="strowwrap" data-project={project.id}>
      <button
        type="button"
        className={`strow${isOpen ? ' open' : ''}`}
        aria-label={name}
        {...(phone ? {} : { 'aria-expanded': isOpen })}
        onClick={() => (phone ? nav.go('plan', { project: project.id }) : props.onToggle())}
      >
        <span className="stname">
          <span className="stline">
            <span className="strong grow">{project.title}</span>{' '}
            <span className="sttasks">
              {plural(row.tasks, 'task')}
              <Icon name={!phone && isOpen ? 'chevron-down' : 'chevron-right'} size={16} />
            </span>
          </span>{' '}
          {goal && <span className="small quiet stgoal">{goal}</span>}{' '}
          <span className="stnext">
            <Pill tone={row.st.tone}>{row.st.pill}</Pill> <span className={row.next.late ? 'latetext' : undefined}>{row.next.text}</span>
          </span>{' '}
          {phone && aim && <span className="stweekline">{aim.text}</span>}
        </span>{' '}
        <Track row={row} st={st} on={on} week={thisWeek(clock)} />{' '}
        {aims && (
          <span className="stweekcol">
            {aim && (
              <>
                <AimBar aim={aim} />
                <span className="small">{inColumn(aim.text)}</span>
              </>
            )}
          </span>
        )}
      </button>
      <Fold open={isOpen} className="stdetail">
        <ProjectBody plan={row.plan} ctx={ctx} goals={data.objectives} colourOf={(tag) => colourOf(tag, data.settings)} {...(props.onMoved ? { onMoved: props.onMoved } : {})} />
      </Fold>
    </div>
  );
}

/** A practice, in the timeline's columns: its name, when it is, and this week's time. It opens its popup. */
function PracticeRow(props: { practice: Practice; phone: boolean; wk: WeekOnPlan | null; goal?: string | undefined }) {
  const { practice: p, phone, wk, goal } = props;
  const openPractice = useOpenPractice();
  const week = p.state === 'active' ? wk?.practices[p.id] : undefined;
  const rule = practiceRule(p);
  return (
    <button
      type="button"
      className="strow stmarked"
      aria-label={[p.title, p.state === 'paused' && 'Paused', goal, rule, week?.text].filter(Boolean).join(', ')}
      aria-haspopup="dialog"
      onClick={() => openPractice({ practice: p.id })}
    >
      <span className="stname">
        <span className="stline">
          <i className="stdot pr" aria-hidden="true" />
          <span className="grow">
            {p.title} {p.state === 'paused' && <Pill tone="grey">Paused</Pill>}
          </span>
          <span className="sttasks stchev">
            <Icon name="chevron-right" size={16} />
          </span>
        </span>
        {(goal || phone) && (
          <span className="stsub small quiet">
            {goal && <span>{goal}</span>}
            {phone && <span>{rule}</span>}
            {phone && week && <span>{week.text}</span>}
          </span>
        )}
      </span>
      {!phone && <span className="small quiet">{rule}</span>}
      {!phone && (
        <span className="stweekcol">
          {week && (
            <>
              <AimBar aim={week} practice />
              <span className="small">{inColumn(week.text)}</span>
            </>
          )}
        </span>
      )}
    </button>
  );
}

/** A goal's own tasks, called No project under it. They open as a page on phone, and in place on desktop. */
function OwnTasksRow(props: { goal: Objective; data: PlanData; phone: boolean }) {
  const { goal, data, phone } = props;
  const nav = useNav();
  const [open, setOpen] = useState(false);
  const plan = backlogOf(data, goal);
  const tasks = plan?.tasks.filter(isOpenTask) ?? [];
  const minutes = tasks.reduce((sum, t) => sum + minutesLeft(t), 0);
  const count = tasks.length ? plural(tasks.length, 'task') : 'No tasks';
  const time = minutes ? `${formatMinutes(minutes)} left` : '';
  return (
    <div className="strowwrap">
      <button
        type="button"
        className={`strow stmarked${open ? ' open' : ''}`}
        aria-label={['No project', count, time].filter(Boolean).join(', ')}
        {...(phone ? {} : { 'aria-expanded': open })}
        onClick={() => (phone ? nav.go('plan', { backlog: goal.id }) : setOpen(!open))}
      >
        <span className="stname">
          <span className="stline">
            <i className="stdot own" aria-hidden="true" />
            <span className="grow">No project</span>
            <span className="sttasks">
              {count}
              <Icon name={!phone && open ? 'chevron-down' : 'chevron-right'} size={16} />
            </span>
          </span>
        </span>
        {!phone && <span className="small quiet">{time}</span>}
      </button>
      <Fold open={open} className="stdetail">
        <BacklogBody goal={goal} plan={plan} touches={data.touches} colourOf={(tag) => colourOf(tag, data.settings)} />
      </Fold>
    </div>
  );
}

/** Where a goal stands with nothing active under it: resting until a date, or asked about, as Goals asked. */
function useGoalState(data: PlanData, ctx: PlanContext) {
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
function useGoalChanges(ctx: PlanContext) {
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

/** Under a goal: its notes, and Still a goal? once nothing is active. */
function GoalRest(props: { goal: Objective; data: PlanData; asks: boolean; ctx: PlanContext }) {
  const { goal, data, asks } = props;
  const goals = useGoalChanges(props.ctx);
  return (
    <>
      <GoalNotes
        goal={goal}
        homes={[
          ...data.plans.filter((p) => p.project.objective_id === goal.id).map((p) => ({ home: { type: 'project' as const, id: p.project.id }, title: p.project.title })),
          ...going(data).filter((p) => p.objective_id === goal.id).map((p) => ({ home: { type: 'practice' as const, id: p.id }, title: p.title })),
        ]}
      />
      {asks && (
        <div className="row pgasks">
          <span className="grow">Still a goal?</span>
          <Button size="compact" type="button" onClick={() => void goals.notNow(goal)}>
            Yes, not now
          </Button>
          <Button size="compact" type="button" onClick={() => void goals.drop(goal)}>
            No, drop it
          </Button>
        </div>
      )}
    </>
  );
}

type Adding = 'project' | 'practice' | 'task';

/** + Add at a goal's foot: a project, a practice or a task under it. With no goal, a practice. */
function AddUnder(props: { goal: Objective | null; data: PlanData }) {
  const { goal, data } = props;
  const [adding, setAdding] = useState<Adding | null>(null);
  const close = () => setAdding(null);
  const entries: MenuEntry[] = [...(goal ? [{ id: 'project', label: 'Add project' }] : []), { id: 'practice', label: 'Add practice' }, ...(goal ? [{ id: 'task', label: 'Add task' }] : [])];
  return (
    <div className="pgadd">
      <MenuButton label={goal ? `Add to ${goal.title}` : 'Add with no goal'} entries={entries} onChoose={(id) => setAdding(id as Adding)}>
        {(open, on) => (
          <Button variant="quiet" size="compact" icon="plus" type="button" aria-haspopup="menu" aria-expanded={on} aria-label={goal ? `Add to ${goal.title}` : 'Add with no goal'} onClick={open}>
            Add
          </Button>
        )}
      </MenuButton>
      {adding === 'project' && goal && <ProjectAdd objectiveId={goal.id} goalTitle={goal.title} onClose={close} />}
      {adding === 'practice' && <PracticeAdd goals={data.objectives} objectiveId={goal?.id ?? null} onClose={close} />}
      {adding === 'task' && goal && <BacklogAdd goal={goal} onClose={close} />}
    </div>
  );
}

/** New goal, in place under its button. */
function AddGoal(props: { onAdded?(): void; bare?: boolean }) {
  const { clock } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState(!!props.bare);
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
    props.onAdded?.();
    toast.show(`Added ${name}.`, { step: { name: 'Add', subject: { type: 'objective', id }, ...done } });
  };
  return (
    <div className="stack8">
      {!props.bare && (
        <div>
          <Button variant="quiet" icon="plus" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            Add goal
          </Button>
        </div>
      )}
      <Fold open={open}>
        <form className="row nowrap pgnewgoal" onSubmit={submit}>
          <input maxLength={MAX_TITLE} className="field grow" aria-label="New goal" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
          <Button type="submit">Add</Button>
        </form>
      </Fold>
    </div>
  );
}

/** One offs dated in the stretch: each opens as it does everywhere. */
function OneOffsCard(props: { data: PlanData; st: Stretch; phone: boolean }) {
  const openTask = useOpenTask();
  const oneOffs = oneOffsIn(props.data.oneOffs, props.st);
  if (!oneOffs.length) return null;
  return (
    <section className="card stproj staims pglist" aria-label="One offs">
      <h2 className="sttitle">One offs</h2>
      {oneOffs.map((t) => (
        <button key={t.id} type="button" className="strow stmarked" aria-label={`${t.title}, ${oneOffWhen(t)}`} aria-haspopup="dialog" onClick={() => openTask(t.id)}>
          <span className="stname">
            <span className="stline">
              <i className="stdot oo" aria-hidden="true" />
              <span className="grow">{t.title}</span>
              <span className="sttasks stchev">
                <Icon name="chevron-right" size={16} />
              </span>
            </span>
            {props.phone && <span className="stsub small quiet">{oneOffWhen(t)}</span>}
          </span>
          {!props.phone && <span className="small quiet">{oneOffWhen(t)}</span>}
        </button>
      ))}
    </section>
  );
}

/** Done and dropped projects, and dropped goals, each with Restore. */
function Archived(props: { data: PlanData; ctx: PlanContext }) {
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

/** A goal's name over its card, which folds it, with Rename and Delete goal in its menu. */
function GoalHead(props: { goal: Objective; ctx: PlanContext; open: boolean; controls: string; line?: ReactNode; onToggle(): void }) {
  const { goal, open } = props;
  const goals = useGoalChanges(props.ctx);
  const land = useFocusLanding();
  const more = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <div className="pghead" ref={more}>
      {renaming ? (
        <RenameGoal
          goal={goal}
          save={(title) => goals.rename(goal, title)}
          onDone={() => {
            land(() => more.current?.querySelector<HTMLElement>('.pgmore'));
            setRenaming(false);
          }}
          onDelete={() => setDeleting(true)}
        />
      ) : (
        <>
          <h2>
            <button type="button" className="pgfold" aria-expanded={open} aria-controls={props.controls} onClick={props.onToggle}>
              <span className="pgname">
                {goal.title}
                <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
              </span>
              {props.line}
            </button>
          </h2>
          <MenuButton
            label={`More for ${goal.title}`}
            entries={[
              { id: 'rename', label: 'Rename' },
              { id: 'delete', label: 'Delete goal', tone: 'danger' },
            ]}
            onChoose={(id) => (id === 'rename' ? setRenaming(true) : setDeleting(true))}
          >
            {(openMenu, on) => <Button variant="icon" icon="more" className="pgmore" label={`More for ${goal.title}`} type="button" aria-haspopup="menu" aria-expanded={on} onClick={openMenu} />}
          </MenuButton>
        </>
      )}
      {deleting && <DeleteGoal goal={goal} onClose={() => setDeleting(false)} onDeleted={() => setRenaming(false)} />}
    </div>
  );
}

/** Opens what a link or the top of the page names, and brings it into view. */
function useShown(props: OnePageProps, openGoal: (id: string) => void, openProject: (id: string) => void) {
  const openPractice = useOpenPractice();
  const { homeOf } = goalsOf(props.data);
  // Once the page has slid in: in the page shown, since Plan as it was left stays drawn behind it.
  const reveal = (find: string, frames = 2) =>
    requestAnimationFrame(() => {
      if (frames > 0 || document.querySelector('.pane[data-enter]')) reveal(find, frames - 1);
      else document.querySelector(`.pane[aria-hidden="false"] ${find}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  useEffect(() => {
    const id = props.jump?.id;
    if (!id) return;
    openGoal(homeOf(props.data.plans.find((p) => p.project.id === id)?.project.objective_id));
    openProject(id);
    reveal(`[data-project="${CSS.escape(id)}"]`);
  }, [props.jump]);
  useEffect(() => {
    if (!props.show) return;
    const practice = going(props.data).find((p) => p.id === props.show);
    const goal = practice ? homeOf(practice.objective_id) : props.show;
    openGoal(goal);
    reveal(`[data-goal="${CSS.escape(goal)}"]`);
    if (practice) openPractice({ practice: practice.id });
  }, [props.show]);
}

/** Option A: each goal in turn, under one pinned line of months. Which goals are folded is kept on this device. */
export function ByGoal(props: OnePageProps) {
  const { data, rows, st, ctx, phone, wk } = props;
  const { clock } = useApp();
  const { goals, homeOf } = goalsOf(data);
  const goalState = useGoalState(data, ctx);
  const [folded, setFolded] = useStickyState<string[]>('foldedGoals', []);
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();
  const large = useLargeText();
  const fold = (key: string, on: boolean) => {
    // Goals no longer here drop out as it's saved.
    const rest = folded.filter((g) => g !== key && (g === NO_GOAL || goals.some((x) => x.id === g)));
    setFolded(on ? [...rest, key] : rest);
  };
  useShown(props, (goal) => fold(goal, false), setOpen);
  const practices = going(data);
  const section = (goal: Objective | null) => {
    const key = goal?.id ?? NO_GOAL;
    const mine = rows.filter((r) => homeOf(r.plan.project.objective_id) === key);
    const own = practices.filter((p) => homeOf(p.objective_id) === key);
    if (!goal && !mine.length && !own.length) return null;
    const has = mine.length + own.length > 0;
    const isOpen = !goal || !folded.includes(key);
    const { notNow, asks } = goal ? goalState(goal, has) : { notNow: false, asks: false };
    const tasks = goal ? (backlogOf(data, goal)?.tasks.filter(isOpenTask).length ?? 0) : 0;
    const counts = [mine.length && plural(mine.length, 'project'), own.length && plural(own.length, 'practice'), tasks && plural(tasks, 'task')].filter(Boolean).join(', ');
    const line = notNow ? `Not now. Asking again ${formatDate(goal!.not_now_until!)}.` : !has ? 'Nothing active.' : '';
    const summary = !isOpen && has;
    return (
      <section key={key} className="pggoal" data-goal={key} aria-label={goal?.title ?? 'No goal'}>
        {goal ? (
          <GoalHead
            goal={goal}
            ctx={ctx}
            open={isOpen}
            controls={`${id}-${key}`}
            onToggle={() => fold(key, isOpen)}
            line={
              (line || summary) && (
                <span className="small quiet pgline">
                  {line || counts}
                  {summary && <NeedsLine rows={mine} />}
                </span>
              )
            }
          />
        ) : (
          <div className="pghead">
            <h2 className="pgnone">No goal</h2>
          </div>
        )}
        <Fold open={isOpen} id={`${id}-${key}`} className="card stproj staims pgcard">
          {mine.map((row) => (
            <ProjectRow
              key={row.plan.project.id}
              {...props}
              row={row}
              aims={!phone}
              open={open === row.plan.project.id}
              onToggle={() => setOpen(open === row.plan.project.id ? null : row.plan.project.id)}
              onMoved={(to) => fold(to ?? NO_GOAL, false)}
            />
          ))}
          <div className="pgrest">
            {own.map((p) => (
              <PracticeRow key={p.id} practice={p} phone={phone} wk={wk} />
            ))}
            {goal && (tasks > 0 || !has) && <OwnTasksRow goal={goal} data={data} phone={phone} />}
            {goal && <GoalRest goal={goal} data={data} asks={asks} ctx={ctx} />}
            <AddUnder goal={goal} data={data} />
          </div>
        </Fold>
      </section>
    );
  };
  // With every project folded away there's no track for the months to be over.
  const tracks = rows.some((r) => !folded.includes(homeOf(r.plan.project.objective_id)));
  return (
    <>
      {/* The months stay pinned to the end of the goals, and no further. */}
      <div className="stack">
        {tracks && (
          <div className={`pgaxis${open || large ? '' : ' pinned'}`} aria-hidden="true">
            <div className="sthead">
              {!phone && <span className="sttitle">Goals</span>}
              <Axis st={st} week={thisWeek(clock)} />
              {!phone && <span className="sttitle stweekhead">This week</span>}
            </div>
          </div>
        )}
        {goals.length === 0 && (
          <section className="card stlist" aria-label="Goals">
            <h2 className="sttitle">Goals</h2>
            <p className="quiet pgempty">No goals yet.</p>
          </section>
        )}
        {goals.map(section)}
        {section(null)}
        {tracks && (
          <div className="pglegend">
            <Legend />
          </div>
        )}
      </div>
      <AddGoalOrPractice data={data} loose={practices.some((p) => homeOf(p.objective_id) === NO_GOAL)} />
      <OneOffsCard data={data} st={st} phone={phone} />
      {props.next}
      <Archived data={data} ctx={ctx} />
    </>
  );
}

/** The foot of the goals: Add goal, and Add practice while no practice is without a goal, since that has its own then. */
function AddGoalOrPractice(props: { data: PlanData; loose: boolean }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="row pgfoot">
      <AddGoal />
      {!props.loose && (
        <Button variant="quiet" icon="plus" type="button" onClick={() => setAdding(true)}>
          Add practice
        </Button>
      )}
      {adding && <PracticeAdd goals={props.data.objectives} objectiveId={null} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Option B: every project on one timeline, then practices, one offs and goals, narrowed to one goal from the top. */
export function ByWhen(props: OnePageProps) {
  const { data, st, ctx, phone, wk } = props;
  const { clock } = useApp();
  const { goals, homeOf } = goalsOf(data);
  const goalState = useGoalState(data, ctx);
  const [only, setOnly] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [goalOpen, setGoalOpen] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState<'project' | 'practice' | 'goal' | null>(null);
  const id = useId();
  useShown(props, (goal) => setGoalOpen((s) => ({ ...s, [goal]: true })), setOpen);
  const shown = (objective: string | null | undefined) => !only || homeOf(objective) === only;
  const title = (objective: string | null | undefined) => goals.find((g) => g.id === objective)?.title;
  const rows = props.rows.filter((r) => shown(r.plan.project.objective_id));
  const practices = going(data).filter((p) => shown(p.objective_id));
  const aims = !phone && rows.some((r) => wk?.aims[r.plan.project.id]);
  const chosen = goals.find((g) => g.id === only);
  const choices: MenuEntry[] = [
    { id: 'all', label: 'All goals', ...(only ? {} : { icon: 'done' as const }) },
    'separator',
    ...goals.map((g) => ({ id: g.id, label: g.title, ...(g.id === only ? { icon: 'done' as const } : {}) })),
    { id: NO_GOAL, label: 'No goal', ...(only === NO_GOAL ? { icon: 'done' as const } : {}) },
  ];
  const close = () => setAdding(null);
  return (
    <>
      <div className="pgtools">
        {goals.length > 0 && (
          <MenuButton label="Show" entries={choices} onChoose={(to) => setOnly(to === 'all' ? null : to)}>
            {(openMenu, on) => (
              <Button variant="quiet" iconEnd="chevron-down" type="button" aria-haspopup="menu" aria-expanded={on} onClick={openMenu}>
                {chosen?.title ?? (only ? 'No goal' : 'All goals')}
              </Button>
            )}
          </MenuButton>
        )}
        <MenuButton
          label="Add"
          entries={[
            { id: 'project', label: 'Add project' },
            { id: 'practice', label: 'Add practice' },
            { id: 'goal', label: 'Add goal' },
          ]}
          onChoose={(to) => setAdding(to as 'project')}
        >
          {(openMenu, on) => (
            <Button variant="quiet" icon="plus" type="button" aria-haspopup="menu" aria-expanded={on} onClick={openMenu}>
              Add
            </Button>
          )}
        </MenuButton>
      </div>
      {adding === 'project' && <ProjectAdd objectiveId={chosen?.id ?? null} goals={goals} onClose={close} />}
      {adding === 'practice' && <PracticeAdd goals={data.objectives} objectiveId={chosen?.id ?? null} onClose={close} />}
      {adding === 'goal' && <AddGoal bare onAdded={close} />}
      <section className={`card stproj${aims ? ' staims' : ''}`} aria-label="Projects">
        <div className="sthead">
          <h2 className="sttitle">Projects</h2>
          {rows.length > 0 && <Axis st={st} week={thisWeek(clock)} />}
          {aims && (
            <span className="sttitle stweekhead" aria-hidden="true">
              This week
            </span>
          )}
        </div>
        {rows.length === 0 && <p className="quiet pgempty">No projects yet.</p>}
        {rows.map((row) => (
          <ProjectRow
            key={row.plan.project.id}
            {...props}
            row={row}
            aims={aims}
            goal={only ? undefined : (title(row.plan.project.objective_id) ?? 'No goal')}
            open={open === row.plan.project.id}
            onToggle={() => setOpen(open === row.plan.project.id ? null : row.plan.project.id)}
          />
        ))}
        {rows.length > 0 && <Legend />}
      </section>
      {practices.length > 0 && (
        <section className="card stproj staims pglist" aria-label="Practices">
          <h2 className="sttitle">Practices</h2>
          {practices.map((p) => (
            <PracticeRow key={p.id} practice={p} phone={phone} wk={wk} goal={only ? undefined : (title(p.objective_id) ?? 'No goal')} />
          ))}
        </section>
      )}
      <section className="card stproj staims pglist" aria-label="Goals">
        <h2 className="sttitle">Goals</h2>
        {goals.length === 0 && <p className="quiet pgempty">No goals yet.</p>}
        {goals
          .filter((g) => shown(g.id))
          .map((goal) => {
            const mine = props.rows.filter((r) => r.plan.project.objective_id === goal.id).length;
            const own = going(data).filter((p) => p.objective_id === goal.id).length;
            const { notNow, asks } = goalState(goal, mine + own > 0);
            const tasks = backlogOf(data, goal)?.tasks.filter(isOpenTask).length ?? 0;
            const isOpen = !!goalOpen[goal.id] || only === goal.id;
            return (
              <div key={goal.id} className="strowwrap pgrow" data-goal={goal.id}>
                <GoalHead
                  goal={goal}
                  ctx={ctx}
                  open={isOpen}
                  controls={`${id}-${goal.id}`}
                  onToggle={() => setGoalOpen({ ...goalOpen, [goal.id]: !isOpen })}
                  line={
                    <span className="small quiet pgline">
                      {notNow
                        ? `Not now. Asking again ${formatDate(goal.not_now_until!)}.`
                        : [mine && plural(mine, 'project'), own && plural(own, 'practice'), tasks && plural(tasks, 'task')].filter(Boolean).join(', ') || 'Nothing active.'}
                    </span>
                  }
                />
                <Fold open={isOpen} id={`${id}-${goal.id}`} className="pgcard">
                  <OwnTasksRow goal={goal} data={data} phone={phone} />
                  <GoalRest goal={goal} data={data} asks={asks} ctx={ctx} />
                </Fold>
              </div>
            );
          })}
      </section>
      <OneOffsCard data={data} st={st} phone={phone} />
      <Archived data={data} ctx={ctx} />
    </>
  );
}
