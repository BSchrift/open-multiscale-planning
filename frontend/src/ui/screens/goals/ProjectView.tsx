// A project: its status with what to do about it in view (Update date for an overdue milestone, Resume for a paused one,
// and Mark done), then its milestones as collapsible groups of tasks, each with its own Add task, then its pace or timeline, the overdue
// question and the latest change with Undo, and Project settings in a sheet. A project with no tasks shows only Add task
// and Add milestone under its status. The same body opens in place on desktop and as a page on phone.

import { useId, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { dayWordsMid, formatMinutes, isDay, localDate, today } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import {
  applyPlanChange,
  doneDateError,
  dueAfter,
  effectiveDue,
  moveDone,
  msReached,
  originalDue,
  pauseProject,
  replannedBadge,
  resumeProject,
  sortedMilestones,
} from '../../../core/plan';
import type { PlanChange, PlanContext, ProjectPlan } from '../../../core/plan';
import { onceWhen } from '../../../core/schedule';
import { status } from '../../../core/status';
import { colourOf, hereCounts, matchesFilter, tagsOf, tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter as Filter } from '../../../core/tags';
import { closeTask, undoProjectChange } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import type { Milestone, Objective, Settings, Task } from '../../../core/types';
import { useShowCompleted } from '../../app/showCompleted';
import { useApp, useMutation } from '../../app/store';
import { CloseProject, diamondFor, doneDiamond, GoalField, MilestoneEditor, OverdueFix, TaskEditor, UNSAVED, useCloseProject, useLeave, usePlanChange } from '../../components/editors';
import { EstimateSlider } from '../../components/EstimateSlider';
import { LateWarning, lateText } from '../../components/LateWarning';
import { MilestoneDiamond } from '../../components/MilestoneDiamond';
import { Pill } from '../../components/Pill';
import { Sheet } from '../../components/Sheet';
import { ShowCompleted, useTickAway } from '../../components/ShowCompleted';
import { useOpenTask } from '../../components/task/TaskName';
import { Said, TaskRow } from '../../components/TaskRow';
import { HOLD_MS, SLOP_PX, swallowClick } from '../../components/weekgrid';
import { ProjectProgress } from './ProjectTimeline';
import { Button, nothingTagged, TagFilter, useTagFilter } from '../../components/ds';
import { Icon } from '../../components/ds/Icon';
import { TagPills } from '../../components/ds/TagPill';
import { HomeNotes } from '../notes/NoteList';
import { MAX_TITLE } from '../../../core/captureTitle';
import { ActionBar } from '../../components/ds/Bars';
import { useFieldError } from '../../components/ds/Controls';
import { FieldError } from '../../components/ds/Form';

type Editing =
  | { kind: 'addTask'; at: string; milestone: string | null }
  | { kind: 'milestone'; id: string }
  | { kind: 'addMilestone' };

const LOOSE = 'loose';

const DATE = /((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+/g;
/** A status line or a milestone's meta, whose dates never break across lines. */
export function KeepDates({ children: text }: { children: string }) {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const m of text.matchAll(DATE)) {
    parts.push(text.slice(end, m.index), <span key={m.index} className="nobreak">{m[0]}</span>);
    end = m.index + m[0].length;
  }
  return [...parts, text.slice(end)];
}

type Point = { clientX: number; clientY: number };

/** A task being moved: where the pointer has it, the group or task under it, and its row's place across the page. */
interface Moving {
  id: string;
  title: string;
  y: number;
  over: string;
  left: number;
  width: number;
}

/** The copy of a row that follows the pointer while it moves, raised over the row's own place across the page. */
export function TaskGhost({ drag }: { drag: Moving }) {
  return (
    <div className="taskghost dlrow k-project" style={{ top: drag.y, left: drag.left, width: drag.width }} aria-hidden="true">
      <span className="checktarget">
        <span className="checkcircle" />
      </span>
      {drag.title}
    </div>
  );
}

/**
 * Phone: holding a task lifts it, and letting go over a group ([data-drop]) moves it there. Moving before the hold
 * scrolls instead. The Milestone selector in the task's sheet does the same without dragging. A goal backlog's rows use
 * it too, and its handles with no hold: they lift the row as soon as they move, so a press on one is still a press.
 */
export function useHoldToMove(onDrop: (taskId: string, key: string) => void, holdMs = HOLD_MS) {
  const [drag, setDrag] = useState<Moving | null>(null);
  const press = (id: string, title: string) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const row = e.currentTarget;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let lifted = false;
    const over = (m: Point) => document.elementFromPoint?.(m.clientX, m.clientY)?.closest('[data-drop]')?.getAttribute('data-drop') ?? '';
    const { left, width } = (row.closest('.taskline') ?? row).getBoundingClientRect();
    // Another finger on the screen isn't this one.
    const mine = (ev: Event) => (ev as PointerEvent).pointerId === e.pointerId;
    const track = (m: Point) => {
      lifted = true;
      setDrag({ id, title, y: m.clientY, over: over(m), left, width });
    };
    const block = (ev: Event) => {
      if (lifted) ev.preventDefault();
    };
    const on: Record<string, (ev: Event) => void> = {
      pointermove: (ev) => {
        if (!mine(ev)) return;
        const m = ev as PointerEvent;
        if (lifted) return track(m);
        if (Math.abs(m.clientX - x0) <= SLOP_PX && Math.abs(m.clientY - y0) <= SLOP_PX) return;
        if (holdMs) stop();
        else track(m);
      },
      pointerup: (ev) => {
        if (!mine(ev)) return;
        stop();
        if (!lifted) return;
        // The release after a drop also clicks the row; that click shouldn't open it.
        swallowClick(row);
        setDrag(null);
        const key = over(ev as PointerEvent);
        if (key) onDrop(id, key);
      },
      pointercancel: (ev) => {
        if (!mine(ev)) return;
        stop();
        setDrag(null);
      },
      // While lifted, the page holds still and the long-press menu stays away.
      touchmove: block,
      contextmenu: block,
    };
    const stop = () => {
      clearTimeout(timer);
      for (const [k, f] of Object.entries(on)) window.removeEventListener(k, f);
    };
    for (const [k, f] of Object.entries(on)) window.addEventListener(k, f, k === 'touchmove' ? { passive: false } : undefined);
    const timer = holdMs ? setTimeout(() => track({ clientX: x0, clientY: y0 }), holdMs) : undefined;
  };
  return { drag, press };
}

/**
 * onMoved runs as the project is moved to another goal (null for none), before the move is saved. Its tasks and notes
 * show their tags; filter, which a project's page gives, shows only those with the chosen tags.
 */
export function ProjectBody(props: {
  plan: ProjectPlan;
  ctx: PlanContext;
  goals: readonly Objective[];
  page?: boolean;
  colourOf(tag: string): TagColour;
  filter?: Filter | null;
  onClosed?(): void;
  onMoved?(goal: string | null): void;
}) {
  const { plan, ctx } = props;
  const filter = props.filter ?? null;
  const { layout, clock } = useApp();
  const phone = layout === 'phone';
  const apply = usePlanChange();
  const [editing, setEditing] = useState<Editing | null>(null);
  const openTask = useOpenTask();
  const [fold, setFold] = useState<Record<string, boolean>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fixRef = useRef<HTMLDivElement>(null);
  const heldEmpty = useRef({ tasks: false, milestones: false });
  const closing = useCloseProject(plan, ctx, { onClosed: props.onClosed });
  const showCompleted = useShowCompleted();
  const tickAway = useTickAway();
  const ticked = useRef(new Map<string, PlanChange>());
  const { drag, press } = useHoldToMove((taskId, key) => {
    const t = plan.tasks.find((x) => x.id === taskId);
    if (!t) return;
    const to = key === LOOSE ? null : key;
    if ((t.milestone_id ?? null) === to) return;
    const name = to ? plan.milestones.find((m) => m.id === to)?.title : 'Project end';
    void apply(() => ({ writes: [{ type: 'task', id: t.id, fields: { milestone_id: to, moved_from: null } }] }), { message: `Moved ${t.title} to ${name}.`, name: 'Move', subject: { type: 'task', id: t.id } });
  });
  // A new task can land in a folded group, Project end included, so that group opens to show it.
  const onAdded = (_id: string, milestoneId: string | null) => setFold((f) => ({ ...f, [milestoneId ?? LOOSE]: true }));
  const st = status(plan, ctx);
  const badge = replannedBadge(plan);
  const log = plan.project.slip_log ?? [];
  const latest = log.at(-1);
  const milestones = sortedMilestones(plan, ctx);
  const day = (d: string) => dayWordsMid(d, today(clock)).shown;
  const live = milestones.filter((m) => !m.dropped_at);
  const known = new Set(plan.milestones.map((m) => m.id));
  const loose = plan.tasks.filter((t) => !t.milestone_id || !known.has(t.milestone_id));
  const dropOn = (key: string) => (drag && drag.over === key ? ' dropon' : '');
  // Decided once, so a group never folds under you as its last task is ticked.
  // A project that opened with nothing to show decides when its first milestone or task arrives.
  const firstOpen = live.find((m) => !msReached(plan, m))?.id ?? (loose.length ? LOOSE : undefined);
  const [nextOpen, setNextOpen] = useState(firstOpen);
  if (nextOpen === undefined && firstOpen !== undefined) setNextOpen(firstOpen);
  // With no milestones, Project end holds every task and Add task, so it opens even with none yet.
  const isOpen = (key: string) => fold[key] ?? (key === nextOpen || (key === LOOSE && !live.length));
  const close = () => setEditing(null);
  // The same words on phone and desktop, so a screen reader and Voice Control hear the same command on both.
  const plus = (what: string) => (
    <>
      <Icon name="plus" />
      Add {what.toLowerCase()}
    </>
  );

  const undo = useMutation((w, p: ProjectPlan) => undoProjectChange(w, p, clock));
  const tick = useMutation(async (w, task: Task, done: boolean) => {
    if (done) {
      const reverse = await closeTask(w, task.id, 'done', clock);
      ticked.current.set(task.id, reverse);
      return { subject: { type: 'task' as const, id: task.id }, ...(await recorded(w.sql, reverse)) };
    }
    // Unticking reverses the tick, giving back the time it freed, while that's still known.
    const reverse = ticked.current.get(task.id);
    ticked.current.delete(task.id);
    if (reverse) await applyPlanChange(w, reverse);
    else await w.set('task', task.id, { done_at: null });
  });

  const taskRow = (t: Task, locked: boolean) => {
    const from = t.moved_from ? plan.milestones.find((m) => m.id === t.moved_from)?.title : undefined;
    // Its own date, a day or a range, before its estimate, with a warning when it falls after its deadline.
    const when = t.schedule?.type === 'once' ? onceWhen(t.schedule) : '';
    const live = !t.done_at && !t.cancelled_at;
    const lateBy = when && live ? dueAfter(plan, t, ctx) : null;
    const words = (minutes: (min: number) => string) =>
      [when, t.cancelled_at ? 'Dropped' : t.estimate_min && minutes(t.estimate_min), from && `from ${from}`].filter(Boolean).join(', ');
    // Its tags at the end of its line, less those the filter chose.
    const tags = tagsShown(tagsOf(t.tags), filter);
    const cls = [drag?.id === t.id ? 'lifted' : '', t.cancelled_at ? 's-dropped' : ''].filter(Boolean).join(' ');
    return (
      <TaskRow
        key={t.id}
        kind="project"
        title={t.title}
        checked={!!t.done_at}
        locked={locked || !!t.cancelled_at}
        line={words(formatMinutes) && <Said shown={words(formatMinutes)} said={words(minutesSaid)} />}
        pills={tags.length > 0 && <TagPills tags={tags} colourOf={props.colourOf} size="meta" />}
        details={!!t.notes}
        className={cls}
        {...(locked || t.cancelled_at ? {} : { onOpen: () => openTask(t.id) })}
        onPress={phone && live && !locked ? press(t.id, t.title) : undefined}
        onToggle={(done, box) => {
          if (!done || showCompleted) return void tick.run(t, done);
          void tickAway(box, t.title, () => tick.run(t, true));
        }}
      >
        {lateBy && <LateWarning text={lateText(lateBy)} />}
      </TaskRow>
    );
  };

  // add ends the list. Completed tasks wait behind each group's Show completed beside it, counted as in the progress (cancelled ones aren't).
  const taskRows = (all: Task[], locked: boolean, label: string, add: ReactNode) => {
    const tasks = all.filter((t) => matchesFilter(tagsOf(t.tags), filter));
    return (
      <div className="dllist">
        {tasks.filter((t) => showCompleted || !t.done_at).map((t) => taskRow(t, locked))}
        <div className="taskfoot">
          {add}
          <ShowCompleted count={tasks.filter((t) => t.done_at).length} list={label} />
        </div>
      </div>
    );
  };

  // Each group's own Add task, named by its group; a project with no tasks has one, under its status.
  const addTaskButton = (milestone: Milestone | null, alone = false) => {
    const at = milestone?.id ?? LOOSE;
    return (
      <div className="editrow addrow">
        <Button
          variant="quiet"
          size="compact"
          type="button"
          aria-label={alone ? undefined : `Add task to ${milestone ? milestone.title : 'Project end'}`}
          onClick={() => setEditing({ kind: 'addTask', at, milestone: milestone?.id ?? null })}
        >
          {plus('Task')}
        </Button>
        {editing?.kind === 'addTask' && editing.at === at && <TaskEditor plan={plan} ctx={ctx} milestoneId={editing.milestone} onAdded={onAdded} onClose={close} />}
      </div>
    );
  };

  /** '1 of 2 done, due Sun Oct 25' */
  const milestoneMeta = (m: Milestone) => {
    if (m.dropped_at) return `Dropped ${day(localDate(m.dropped_at, clock.zone()))}`;
    if (m.met_at) return `Done ${day(localDate(m.met_at, clock.zone()))}`;
    if (msReached(plan, m)) return 'Done';
    const own = plan.tasks.filter((t) => t.milestone_id === m.id && !t.cancelled_at);
    const progress = own.length ? `${own.filter((t) => t.done_at).length} of ${own.length} done, ` : '';
    const was = m.due && originalDue(plan, m, ctx) !== m.due ? `, was ${day(originalDue(plan, m, ctx))}` : '';
    return `${progress}${m.due ? 'due' : 'by'} ${day(effectiveDue(plan, m, ctx))}${was}`;
  };

  const foldButton = (key: string, label: string) => (
    <button
      className="msfold"
      type="button"
      aria-expanded={isOpen(key)}
      aria-label={`${label} tasks`}
      onClick={() => setFold({ ...fold, [key]: !isOpen(key) })}
    >
      <Icon name={isOpen(key) ? 'chevron-up' : 'chevron-down'} size={16} />
    </button>
  );

  // Held while an editor is open, so Add task's or Add milestone's form stays where it opened as the first one arrives.
  if (!editing) heldEmpty.current = { tasks: !plan.tasks.length, milestones: !plan.tasks.length && !milestones.length };
  const { tasks: empty, milestones: bare } = heldEmpty.current;
  const paused = plan.project.state === 'paused';
  const addMilestone = (
    <div className="editrow addrow">
      <Button variant="quiet" size="compact" type="button" onClick={() => setEditing({ kind: 'addMilestone' })}>
        {plus('Milestone')}
      </Button>
      {editing?.kind === 'addMilestone' && <MilestoneEditor plan={plan} ctx={ctx} onClose={close} />}
    </div>
  );
  // The overdue question comes after the tasks; Update date here brings it into view, with focus.
  const toFix = () => {
    const fix = fixRef.current?.querySelector<HTMLElement>('.fixpanel');
    fix?.scrollIntoView?.({ block: 'nearest' });
    fix?.focus({ preventScroll: true });
  };

  return (
    <div className="stack projectbody">
      <div className="stack8 projtop">
        <div className="statusline">
          {/* In place, its row over it already says how it's going. */}
          {props.page && <Pill tone={st.tone}>{st.pill}</Pill>}
          {/* A paused project's time is on its meter. */}
          {props.page && st.word && !(paused && !empty) && (
            <span className="small">
              <KeepDates>{st.word}</KeepDates>
            </span>
          )}
          {st.late && (
            <Button variant="quiet" size="compact" type="button" aria-label={`Update date for ${st.late.title}`} onClick={toFix}>
              Update date
            </Button>
          )}
          {paused && (
            <Button size="compact" icon="play" type="button" onClick={() => apply(() => resumeProject(plan, ctx))}>
              Resume
            </Button>
          )}
          <Button ref={closing.finishRef} size="compact" icon="done" type="button" onClick={() => closing.ask('finished')}>
            Mark done
          </Button>
        </div>
        {badge && (
          <div className="badgeline">
            <span className="badge">{badge}</span>
          </div>
        )}
        {empty && (
          <div className="row">
            {addTaskButton(null, true)}
            {bare && addMilestone}
          </div>
        )}
      </div>

      <div className="groups">
        {milestones.map((m) => {
          const late = st.late?.id === m.id;
          const meta = milestoneMeta(m);
          const own = plan.tasks.filter((t) => t.milestone_id === m.id);
          return (
            <div key={m.id} className={`msgroup${dropOn(m.id)}`} role="group" aria-label={`Milestone: ${m.title}`} data-drop={m.dropped_at ? undefined : m.id}>
              <div className="mshead editrow">
                {/* Milestone names are headings, so a screen reader can move between the groups. The diamond says milestone. */}
                <h2 className="msname">
                  <span className="sr">Milestone: </span>
                  {m.dropped_at ? (
                    <span className="msline">
                      <span className="mstitle quiet">
                        <MilestoneDiamond />
                        <span>{m.title}</span>
                      </span>
                      <span className="small quiet">
                        <span className="sr">, </span>
                        <KeepDates>{meta}</KeepDates>
                      </span>
                    </span>
                  ) : (
                    <button className="msline" type="button" aria-haspopup="dialog" aria-label={[m.title, late && 'Overdue', meta].filter(Boolean).join(', ')} onClick={() => setEditing({ kind: 'milestone', id: m.id })}>
                      <span className="mstitle">
                        <MilestoneDiamond state={diamondFor(plan, m, ctx)} />
                        <span>{m.title}</span>
                      </span>
                      {late && (
                        <>
                          <span className="sr">, </span>
                          <Pill>Overdue</Pill>
                        </>
                      )}
                      <span className="sr">, </span>
                      <span className="small quiet">
                        <KeepDates>{meta}</KeepDates>
                      </span>
                    </button>
                  )}
                </h2>
                {foldButton(m.id, m.title)}
                {editing?.kind === 'milestone' && editing.id === m.id && <MilestoneEditor plan={plan} ctx={ctx} milestoneId={m.id} onClose={close} />}
              </div>
              {isOpen(m.id) && <div className="mstasks">{taskRows(own, !!m.dropped_at, m.title, !m.dropped_at && addTaskButton(m))}</div>}
            </div>
          );
        })}
        {!bare && addMilestone}
        {/* The implicit Project end: the project's end, always last, holding the tasks with no milestone and its own Add
            task. A project with no tasks leaves it out, and has Add task under its status. */}
        {!empty && (
          <div className={`msgroup${dropOn(LOOSE)}`} role="group" aria-label={`Project end, due ${day(plan.project.end)}`} data-drop={LOOSE}>
            <div className="mshead">
              <h2 className="msname" aria-label={`Project end, due ${day(plan.project.end)}`}>
                <span className="msline">
                  <span className="mstitle">
                    <MilestoneDiamond state={doneDiamond(plan, ctx)} />
                    <span>Project end</span>
                  </span>
                  <span className="small quiet">
                    <KeepDates>{`due ${day(plan.project.end)}`}</KeepDates>
                  </span>
                </span>
              </h2>
              {foldButton(LOOSE, 'Project end')}
            </div>
            {isOpen(LOOSE) && <div className="mstasks">{taskRows(loose, false, 'Project end', addTaskButton(null))}</div>}
          </div>
        )}
        {drag && <TaskGhost drag={drag} />}
      </div>

      {/* The tasks come first; the timeline and the questions about the project follow them. */}
      {!empty && <ProjectProgress plan={plan} ctx={ctx} st={st} />}

      <div ref={fixRef}>
        <OverdueFix plan={plan} ctx={ctx} />
      </div>

      <div className="row small changeline" role="status">
        {latest?.text && (
          <>
            <span className="grow">{latest.text}</span>
            <Button variant="quiet" size="compact" type="button" onClick={() => void undo.run(plan)}>
              Undo
            </Button>
          </>
        )}
      </div>

      {st.ended && (
        <div className="panel stack8">
          <CloseProject plan={plan} ctx={ctx} closing={closing} finish={false} />
        </div>
      )}
      {closing.dialog}

      <HomeNotes home={{ type: 'project', id: plan.project.id }} filter={filter} />

      <div>
        <Button variant="quiet" size="compact" className="settingsbtn" type="button" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
          Project settings
        </Button>
      </div>
      {settingsOpen && (
        <ProjectSettings
          plan={plan}
          ctx={ctx}
          goals={props.goals}
          onClose={() => setSettingsOpen(false)}
          {...(props.onClosed ? { onClosed: props.onClosed } : {})}
          {...(props.onMoved ? { onMoved: props.onMoved } : {})}
        />
      )}
    </div>
  );
}

/**
 * A sheet of the project's fields, which change nothing until Save, which writes them in one go, with Undo. Under them
 * Pause or Resume, which acts at once, and Drop…, which asks. Cancel and Save are at its foot, Save its one filled
 * button until Drop's Yes takes the fill. With open tasks, Drop's dialog takes this one's place while it's open, rather
 * than opening over it.
 */
function ProjectSettings(props: {
  plan: ProjectPlan;
  ctx: PlanContext;
  goals: readonly Objective[];
  onClose(): void;
  onClosed?(): void;
  onMoved?(goal: string | null): void;
}) {
  const { layout } = useApp();
  const { plan, ctx } = props;
  const { project } = plan;
  const apply = usePlanChange();
  const live = {
    title: project.title,
    objective_id: project.objective_id ?? null,
    start: project.start,
    end: project.end,
    weekly_aim: project.weekly_aim ?? null,
  };
  // Only the fields edited here are kept, so the rest show and are checked as the project is now, after a sync or
  // Resume, and Save writes only those.
  const [edits, setEdits] = useState<Partial<typeof live>>({});
  const form = { ...live, ...edits };
  const [error, setError] = useState('');
  const closing = useCloseProject(plan, ctx, { onClosed: props.onClosed });
  const tie = useFieldError(error !== UNSAVED && error);
  const formId = useId();
  const st = status(plan, ctx);
  const older = (project.slip_log ?? []).slice(0, -1).reverse();
  const edit = (fields: Partial<typeof live>) => {
    setEdits({ ...edits, ...fields });
    setError('');
  };
  const changed = Object.entries(edits).some(([k, v]) => v !== live[k as keyof typeof live]);
  const { saveRef, leave } = useLeave(changed, props.onClose, setError);
  const pause = (
    <Button size="compact" type="button" onClick={() => apply(() => (project.state === 'paused' ? resumeProject(plan, ctx) : pauseProject(plan, ctx)))}>
      {project.state === 'paused' ? 'Resume' : 'Pause'}
    </Button>
  );

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const title = form.title.trim();
    const { start, end } = form;
    if (!title) return setError('Give it a name.');
    if (!isDay(start) || !isDay(end) || end < start) return setError('Pick an end date on or after the start.');
    const { end: moved, ...fields } = Object.fromEntries(Object.entries({ ...form, title }).filter(([k, v]) => v !== live[k as keyof typeof live]));
    // The end moves as it does anywhere else: logged, with Undo, which takes back a start changed with it too.
    const endError = moved ? doneDateError({ ...plan, project: { ...project, start } }, end) : null;
    if (endError) return setError(endError);
    if (!moved && !Object.keys(fields).length) return props.onClose();
    if ('objective_id' in fields) props.onMoved?.(form.objective_id);
    const writes = [{ type: 'project' as const, id: project.id, fields }, ...(moved ? moveDone(plan, end, ctx, 'start' in fields ? start : undefined).writes : [])];
    if (await apply(() => ({ writes }), { message: `Changed ${title}.`, name: 'Save', subject: { type: 'project', id: project.id } })) props.onClose();
  };

  return (
    <>
      <Sheet
        label="Project settings"
        title="Project settings"
        tall={layout === 'phone'}
        hidden={!!closing.dialog}
        onClose={() => void leave()}
        foot={
          <ActionBar
            message={error === UNSAVED && UNSAVED}
            {...(closing.question
              ? {}
              : {
                  secondary: (
                    <Button type="button" onClick={props.onClose}>
                      Cancel
                    </Button>
                  ),
                })}
            primary={
              <Button ref={saveRef} variant={closing.question ? 'secondary' : 'primary'} type="submit" form={formId}>
                Save
              </Button>
            }
          />
        }
      >
        <form id={formId} className="fields editor" onSubmit={save}>
          <label className="popfield">
            Name
            <input maxLength={MAX_TITLE} className="field" {...tie.field(!form.title.trim())} value={form.title} onChange={(event) => edit({ title: event.target.value })} />
          </label>
          <GoalField goals={props.goals} value={form.objective_id ?? ''} onChange={(id) => edit({ objective_id: id || null })} />
          <div className="row nowrap datepair">
            <label className="popfield grow">
              Starts
              <input className="field datefield" type="date" value={form.start} onChange={(event) => edit({ start: event.target.value })} />
            </label>
            <label className="popfield grow">
              Ends
              <input className="field datefield" {...tie.field(!!form.title.trim())} type="date" value={form.end} onChange={(event) => edit({ end: event.target.value })} />
            </label>
          </div>
          {project.state === 'active' && (
            <EstimateSlider kind="aim" label="Weekly aim" noneLabel="None" value={form.weekly_aim} onChange={(aim) => edit({ weekly_aim: aim || null })} />
          )}
          {error && error !== UNSAVED && (
            <div role="alert">
              <FieldError {...tie.message}>{error}</FieldError>
            </div>
          )}
        </form>
        {(project.state === 'active' || project.state === 'paused') && (
          <div className="editacts">
            {/* Past its end, Drop is on the project itself. */}
            {st.ended ? pause : <CloseProject plan={plan} ctx={ctx} changeEnd={false} finish={false} lead={pause} closing={closing} />}
          </div>
        )}
        {older.length > 0 && (
          <div className="stack8">
            <h3>Earlier changes</h3>
            {older.map((entry) => (
              <div key={entry.at + entry.text} className="small">
                {entry.text}
              </div>
            ))}
          </div>
        )}
      </Sheet>
      {closing.dialog}
    </>
  );
}

/**
 * A project on its own page, as phone opens it and as other areas link to it. The tag filter's slot after the title
 * shows only the tasks and notes with the chosen tags, counting the tasks.
 */
export function ProjectPage(props: {
  plan: ProjectPlan | undefined;
  goal: string | undefined;
  goals: readonly Objective[];
  ctx: PlanContext;
  settings: Settings;
  known: readonly string[];
  onClosed(): void;
}) {
  const { plan, ctx, known } = props;
  const { layout } = useApp();
  const { filter, setFilter, notice } = useTagFilter(known);
  const statusId = useId();
  if (!plan || plan.project.state === 'finished' || plan.project.state === 'dropped') {
    return <p className="quiet">This project is no longer active.</p>;
  }
  const phone = layout === 'phone';
  const tagColour = (tag: string) => colourOf(tag, props.settings);
  const tags = plan.tasks.map((t) => tagsOf(t.tags));
  const shown = tags.filter((t) => matchesFilter(t, filter)).length;
  const title = <h1 aria-describedby={known.length > 0 || filter ? statusId : undefined}>{plan.project.title}</h1>;
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known}
      here={hereCounts(tags)}
      shown={shown}
      total={tags.length}
      colourOf={tagColour}
      phone={phone}
      statusId={statusId}
      notice={notice}
    />
  );
  return (
    <div className="stack projectpage">
      <div>
        {phone ? (
          title
        ) : (
          <div className="tagtitle">
            {title}
            {slot}
          </div>
        )}
        <div className="small quiet">{props.goal ?? 'No goal'}</div>
      </div>
      {phone && slot}
      {filter && tags.length > 0 && !shown && <p className="quiet">{nothingTagged(plan.project.title, filter)}</p>}
      <ProjectBody plan={plan} ctx={ctx} goals={props.goals} page colourOf={tagColour} filter={filter} onClosed={props.onClosed} />
    </div>
  );
}
