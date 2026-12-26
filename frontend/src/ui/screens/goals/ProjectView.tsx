// A project: its status with Mark done, then milestones as collapsible groups of tasks, then its pace or timeline, the
// overdue question and the latest change with Undo. The same body opens inline on desktop and as a page on phone. Its
// name on the page, or its pen inline, opens its popup (screens/project), where everything else about it is changed.

import { useId, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { formatDate, formatMinutes, localDate } from '../../../core/dates';
import {
  applyPlanChange,
  dueAfter,
  effectiveDue,
  msReached,
  originalDue,
  replannedBadge,
  sortedMilestones,
} from '../../../core/plan';
import type { PlanChange, PlanContext, ProjectPlan } from '../../../core/plan';
import { onceWhen } from '../../../core/schedule';
import { status } from '../../../core/status';
import { colourOf, hereCounts, matchesFilter, tagsOf, tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter as Filter } from '../../../core/tags';
import { closeTask, undoProjectChange } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import type { Milestone, Settings, Task } from '../../../core/types';
import { useShowCompleted } from '../../app/showCompleted';
import { useApp, useMutation } from '../../app/store';
import { CloseProject, diamondFor, doneDiamond, isClosed, MilestoneEditor, OverdueFix, TaskEditor, useCloseProject, usePlanChange, useProjectChanges } from '../../components/editors';
import { UnmarkDone } from '../../components/blocks/BlockSection';
import { LateWarning, lateText } from '../../components/LateWarning';
import { MilestoneDiamond } from '../../components/MilestoneDiamond';
import { Pill } from '../../components/Pill';
import { useOpenProject } from '../../components/ProjectName';
import { ShowCompleted, useTickAway } from '../../components/ShowCompleted';
import { spokenMinutes } from '../../components/planning/usePlanning';
import { useOpenTask } from '../../components/task/TaskName';
import { Said, TaskRow } from '../../components/TaskRow';
import { HOLD_MS, SLOP_PX, swallowClick } from '../../components/weekgrid';
import { ProjectProgress } from './ProjectTimeline';
import { Button, Fold, nothingTagged, TagFilter, useTagFilter } from '../../components/ds';
import { Icon } from '../../components/ds/Icon';
import { TagPills } from '../../components/ds/TagPill';
import { HomeNotes } from '../notes/NoteList';
import { useFocusLanding } from '../../components/useFocusLanding';

type Editing =
  | { kind: 'addTask'; at: string; milestone: string | null }
  | { kind: 'milestone'; id: string }
  | { kind: 'addMilestone' };

const LOOSE = 'loose';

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
 * Its tasks and notes show their tags; filter, which a project's page gives, shows only those with the chosen tags.
 * onClosed runs once it's marked done or dropped from here.
 */
export function ProjectBody(props: {
  plan: ProjectPlan;
  ctx: PlanContext;
  page?: boolean;
  colourOf(tag: string): TagColour;
  filter?: Filter | null;
  onClosed?(): void;
}) {
  const { plan, ctx } = props;
  const filter = props.filter ?? null;
  const { layout, clock } = useApp();
  const phone = layout === 'phone';
  const apply = usePlanChange();
  const [editing, setEditing] = useState<Editing | null>(null);
  const openTask = useOpenTask();
  const [fold, setFold] = useState<Record<string, boolean>>({});
  const openProject = useOpenProject();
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
        line={words(formatMinutes) && <Said shown={words(formatMinutes)} said={words(spokenMinutes)} />}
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

  const addTaskButton = (at: string, milestone: Milestone | null) => (
    <div className="editrow addrow">
      <Button
        variant={layout === 'phone' ? 'quiet' : 'secondary'} size="compact"
        type="button"
        aria-label={milestone ? `Add task to ${milestone.title}` : undefined}
        onClick={() => setEditing({ kind: 'addTask', at, milestone: milestone?.id ?? null })}
      >
        {plus('Task')}
      </Button>
      {editing?.kind === 'addTask' && editing.at === at && <TaskEditor plan={plan} ctx={ctx} milestoneId={editing.milestone} onAdded={onAdded} onClose={close} />}
    </div>
  );

  const milestoneMeta = (m: Milestone) => {
    if (m.dropped_at) return `Dropped ${formatDate(localDate(m.dropped_at, clock.zone()))}`;
    if (m.met_at) return `Done ${formatDate(localDate(m.met_at, clock.zone()))}`;
    if (msReached(plan, m)) return 'Done';
    const own = plan.tasks.filter((t) => t.milestone_id === m.id && !t.cancelled_at);
    const progress = own.length ? `${own.filter((t) => t.done_at).length} of ${own.length} done, ` : '';
    const was = m.due && originalDue(plan, m, ctx) !== m.due ? `, was ${formatDate(originalDue(plan, m, ctx))}` : '';
    return `${progress}${m.due ? 'due' : 'by'} ${formatDate(effectiveDue(plan, m, ctx))}${was}`;
  };

  const foldButton = (key: string, label: string) => (
    <button
      className="msfold"
      type="button"
      aria-expanded={isOpen(key)}
      aria-label={`${label} tasks`}
      onClick={() => setFold({ ...fold, [key]: !isOpen(key) })}
    >
      <span aria-hidden="true"><Icon name={isOpen(key) ? 'chevron-down' : 'chevron-right'} size={16} /></span>
    </button>
  );

  return (
    <div className="stack projectbody">
      <div>
        {closing.asking === 'finished' && closing.question ? (
          closing.question
        ) : (
          <div className="projstatus">
            <div className="pillrow">
              {props.page && <Pill tone={st.tone}>{st.pill}</Pill>}
              <span className={props.page ? 'small' : 'small quiet'}>{st.word}</span>
            </div>
            <div className="row nowrap">
              <Button ref={closing.finishRef} size="compact" type="button" onClick={() => closing.ask('finished')}>
                <Icon name="done" size={16} />
                Mark done
              </Button>
              {!props.page && <Button variant="icon" size="compact" icon="pen" label={`Edit ${plan.project.title}`} type="button" aria-haspopup="dialog" onClick={() => openProject(plan.project.id)} />}
            </div>
          </div>
        )}
        {badge && (
          <div className="badgeline">
            <span className="badge">{badge}</span>
          </div>
        )}
      </div>

      <div className="stack8 groups">
        {milestones.map((m) => {
          const late = st.late?.id === m.id;
          const meta = milestoneMeta(m);
          const own = plan.tasks.filter((t) => t.milestone_id === m.id);
          return (
            <div key={m.id} className={`msgroup${dropOn(m.id)}`} role="group" aria-label={`Milestone: ${m.title}`} data-drop={m.dropped_at ? undefined : m.id}>
              <div className="mshead editrow">
                {foldButton(m.id, m.title)}
                {/* Milestone names are headings, so a screen reader can move between the groups. */}
                {m.dropped_at ? (
                  <h2 className="msname" aria-label={`Milestone: ${m.title}, ${meta}`}>
                    <div className="rowstatic taskstatic grow">
                      <span className="grow strong done">
                        <MilestoneDiamond />
                        {`Milestone: ${m.title}`}
                      </span>
                      <span className="small quiet">{meta}</span>
                    </div>
                  </h2>
                ) : (
                  <h2 className="msname" aria-label={`Milestone: ${m.title}, ${meta}`}>
                    <button className="rowbtn" type="button" aria-label={`Milestone: ${m.title}, ${meta}`} onClick={() => setEditing({ kind: 'milestone', id: m.id })}>
                      <span className="grow strong">
                        <MilestoneDiamond state={diamondFor(plan, m, ctx)} />
                        <span className={late ? 'latetext' : undefined}>Milestone: {m.title}</span>
                      </span>
                      <span className="small quiet">{meta}</span>
                    </button>
                  </h2>
                )}
                {editing?.kind === 'milestone' && editing.id === m.id && <MilestoneEditor plan={plan} ctx={ctx} milestoneId={m.id} onClose={close} />}
              </div>
              <Fold open={isOpen(m.id)} className="mstasks">
                {taskRows(own, !!m.dropped_at, m.title, !m.dropped_at && addTaskButton(m.id, m))}
              </Fold>
            </div>
          );
        })}
        {/* The implicit Project end: the project's end, always last, holding the tasks with no milestone. */}
        <div className={`msgroup${dropOn(LOOSE)}`} role="group" aria-label={`Project end, due ${formatDate(plan.project.end)}`} data-drop={LOOSE}>
          <div className="mshead">
            {foldButton(LOOSE, 'Project end')}
            <h2 className="msname" aria-label={`Project end, due ${formatDate(plan.project.end)}`}>
              <div className="rowstatic taskstatic grow">
                <span className="grow strong">
                  <MilestoneDiamond state={doneDiamond(plan, ctx)} />
                  Project end
                </span>
                <span className="small quiet">{`due ${formatDate(plan.project.end)}`}</span>
              </div>
            </h2>
          </div>
          <Fold open={isOpen(LOOSE)} className="mstasks">
            {taskRows(loose, false, 'Project end', !live.length && addTaskButton('project', null))}
          </Fold>
        </div>
        {drag && <TaskGhost drag={drag} />}
      </div>

      <div className="row">
        {live.length > 0 && addTaskButton('project', null)}
        <div className="editrow addrow">
          <Button variant={layout === 'phone' ? 'quiet' : 'secondary'} size="compact" type="button" onClick={() => setEditing({ kind: 'addMilestone' })}>
            {plus('Milestone')}
          </Button>
          {editing?.kind === 'addMilestone' && <MilestoneEditor plan={plan} ctx={ctx} onClose={close} />}
        </div>
      </div>

      {/* The tasks come first; the timeline and the questions about the project follow them. */}
      <ProjectProgress plan={plan} ctx={ctx} st={st} />

      <OverdueFix plan={plan} ctx={ctx} />

      <div className="row small changeline" role="status">
        {latest?.text && (
          <>
            <span className="grow">{latest.text}</span>
            <button className="link small" type="button" onClick={() => void undo.run(plan)}>
              Undo
            </button>
          </>
        )}
      </div>

      {st.ended && (
        <div className="panel stack8">
          <CloseProject plan={plan} ctx={ctx} closing={closing} finish={false} />
        </div>
      )}

      <HomeNotes home={{ type: 'project', id: plan.project.id }} filter={filter} />
      {closing.dialog}
    </div>
  );
}

/** A done or dropped project's page: its state, with Unmark done or Restore in Mark done's place, and its notes. */
function ClosedProject(props: { plan: ProjectPlan; ctx: PlanContext; filter: Filter | null; onReopen(): void }) {
  const { project } = props.plan;
  const changes = useProjectChanges();
  const st = status(props.plan, props.ctx);
  const reopen = () => {
    props.onReopen();
    void changes.reopen(project);
  };
  return (
    <div className="stack projectbody">
      <div className="projstatus">
        <div className="pillrow">
          <Pill tone={st.tone}>{st.pill}</Pill>
        </div>
        {project.state === 'finished' ? (
          <UnmarkDone onClick={reopen} />
        ) : (
          <Button size="compact" type="button" onClick={reopen}>
            Restore
          </Button>
        )}
      </div>
      <HomeNotes home={{ type: 'project', id: project.id }} filter={props.filter} />
    </div>
  );
}

/**
 * A project on its own page, as phone opens it and as other areas link to it. Its name opens its popup. The tag
 * filter's slot after the title shows only the tasks and notes with the chosen tags, counting the tasks. Marked done or
 * dropped, the page stays, to take that back.
 */
export function ProjectPage(props: {
  plan: ProjectPlan | undefined;
  goal: string | undefined;
  ctx: PlanContext;
  settings: Settings;
  known: readonly string[];
}) {
  const { plan, ctx, known } = props;
  const { layout } = useApp();
  const { filter, setFilter, notice } = useTagFilter(known);
  const statusId = useId();
  const openProject = useOpenProject();
  const name = useRef<HTMLButtonElement>(null);
  const land = useFocusLanding();
  if (!plan) return <p className="quiet">This project is no longer active.</p>;
  const closed = isClosed(plan.project);
  const landOnName = () => land(() => name.current);
  const phone = layout === 'phone';
  const tagColour = (tag: string) => colourOf(tag, props.settings);
  const tags = plan.tasks.map((t) => tagsOf(t.tags));
  const shown = tags.filter((t) => matchesFilter(t, filter)).length;
  const title = (
    <h1 aria-label={plan.project.title} aria-describedby={!closed && (known.length > 0 || filter) ? statusId : undefined}>
      <button ref={name} className="taskpopname" type="button" aria-haspopup="dialog" aria-label={`Edit ${plan.project.title}`} onClick={() => openProject(plan.project.id)}>
        <span>{plan.project.title}</span>
        <span className="pen" aria-hidden="true">
          <Icon name="pen" />
        </span>
      </button>
    </h1>
  );
  const slot = !closed && (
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
      {closed ? (
        <ClosedProject plan={plan} ctx={ctx} filter={filter} onReopen={landOnName} />
      ) : (
        <ProjectBody plan={plan} ctx={ctx} page colourOf={tagColour} filter={filter} onClosed={landOnName} />
      )}
    </div>
  );
}
