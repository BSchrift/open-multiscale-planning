// A project: its status line with what needs doing in view (Update date for an overdue milestone, and the state actions
// Pause or Resume, Mark done… and Drop…, which ask in place), then milestones as collapsible groups of tasks, each with its
// own Add task, then its pace or timeline, the overdue question and the latest change with Undo, and Project settings, its
// fields only, in a sheet. A project with no tasks shows only Add task and Add milestone under its status. The same body
// opens in place on desktop and as a page on phone.

import { useId, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react';
import { formatDate, formatDateLong, formatMinutes, formatWeekdayLong, isDay, localDate } from '../../../core/dates';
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
import { CloseProject, diamondFor, doneDiamond, GoalSelect, MilestoneEditor, OverdueFix, TaskEditor, UNSAVED, useLeave, usePlanChange } from '../../components/editors';
import type { DiamondState } from '../../components/MilestoneDiamond';
import { EstimateSlider } from '../../components/EstimateSlider';
import { LateWarning, lateText } from '../../components/LateWarning';
import { spokenMinutes } from '../../components/planning/usePlanning';
import { MilestoneDiamond } from '../../components/MilestoneDiamond';
import { Pill } from '../../components/Pill';
import { Sheet } from '../../components/Sheet';
import { NoteMark } from '../../components/notes/NoteMark';
import { ShowCompleted, useTickAway } from '../../components/ShowCompleted';
import { useOpenTask } from '../../components/task/TaskName';
import { HOLD_MS, SLOP_PX, swallowClick } from '../../components/weekgrid';
import { ProjectProgress } from './ProjectTimeline';
import { Button, nothingTagged, TagFilter, useTagFilter } from '../../components/ds';
import { Icon } from '../../components/ds/Icon';
import { TagPills } from '../../components/ds/TagPill';
import { HomeNotes } from '../notes/NoteList';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../../components/ds/Controls';

type Editing =
  | { kind: 'addTask'; at: string; milestone: string | null }
  | { kind: 'milestone'; id: string }
  | { kind: 'addMilestone' };

const LOOSE = 'loose';

/** A date as a name says it, with its non-breaking space so it never splits across lines where it shows. */
const keepDate = (text: string) => text.replace(/\b([A-Z][a-z]{2}) (\d+)\b/g, '$1\u00a0$2');

/** A milestone's state where only its diamond's fill shows it, for its name: ', overdue', ', in this plan'. */
const diamondSaid = (d: DiamondState) => (d.met ? '' : d.late ? ', overdue' : d.on ? ', in this plan' : ', not in this plan');

/** A one-time task's day or days in full words: 'Thursday, November 19', or 'November 19 to November 21'. */
const whenSaid = (s: Task['schedule']) => {
  if (s?.type !== 'once' || !s.from) return '';
  return s.to && s.to !== s.from ? `${formatDateLong(s.from)} to ${formatDateLong(s.to)}` : `${formatWeekdayLong(s.from)}, ${formatDateLong(s.from)}`;
};

type Point = { clientX: number; clientY: number };

/**
 * Phone: holding a task lifts it, and letting go over a group ([data-drop]) moves it there. Moving before the hold
 * scrolls instead. The Milestone selector in the task's sheet does the same without dragging. A goal backlog's rows use
 * it too, with no hold for a drag handle, whose press without a drag stays a click, which opens Move up and Move down.
 */
export function useHoldToMove(onDrop: (taskId: string, key: string) => void, holdMs = HOLD_MS) {
  const [drag, setDrag] = useState<{ id: string; title: string; y: number; over: string } | null>(null);
  const press = (id: string, title: string) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const row = e.currentTarget;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let lifted = false;
    let travelled = false;
    const over = (m: Point) => document.elementFromPoint?.(m.clientX, m.clientY)?.closest('[data-drop]')?.getAttribute('data-drop') ?? '';
    const track = (m: Point) => setDrag({ id, title, y: m.clientY, over: over(m) });
    const block = (ev: Event) => {
      if (lifted) ev.preventDefault();
    };
    const on: Record<string, (ev: Event) => void> = {
      pointermove: (ev) => {
        const m = ev as PointerEvent;
        if (lifted) {
          travelled ||= Math.abs(m.clientX - x0) > SLOP_PX || Math.abs(m.clientY - y0) > SLOP_PX;
          track(m);
        } else if (Math.abs(m.clientX - x0) > SLOP_PX || Math.abs(m.clientY - y0) > SLOP_PX) stop();
      },
      pointerup: (ev) => {
        stop();
        // A handle pressed and let go where it was is a tap, left for its click.
        if (lifted && !travelled && holdMs === 0) setDrag(null);
        if (!lifted || (!travelled && holdMs === 0)) return;
        // The release after a drop also clicks the row; that click shouldn't open it.
        swallowClick(row);
        setDrag(null);
        const key = over(ev as PointerEvent);
        if (key) onDrop(id, key);
      },
      pointercancel: () => {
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
    const timer = setTimeout(() => {
      lifted = true;
      track({ clientX: x0, clientY: y0 });
    }, holdMs);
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
  // While Mark done… or Drop… asks, its Yes is the body's one filled button, so the overdue question's steps down.
  const fixRef = useRef<HTMLDivElement>(null);
  const emptyHeld = useRef(plan.tasks.length === 0);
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
  // Project end with no tasks has nothing to fold away, so it shows open, its Add task in view.
  const isOpen = (key: string) => fold[key] ?? (key === nextOpen || (key === LOOSE && !loose.length));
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
    const meta = t.cancelled_at ? 'Dropped' : `${t.estimate_min ? formatMinutes(t.estimate_min) : 'No estimate'}${from ? `, from ${from}` : ''}`;
    // Its own date, a day or a range, beside its estimate, with a warning when it falls after its deadline.
    const when = t.schedule?.type === 'once' ? onceWhen(t.schedule) : '';
    // Its tags at the end of its line, less those the filter chose.
    const tags = tagsShown(tagsOf(t.tags), filter);
    const lateBy = when && !t.done_at && !t.cancelled_at ? dueAfter(plan, t, ctx) : null;
    const late = lateBy && lateText(lateBy);
    // Its name: the title, then its meta in full words, with no verb.
    const said = [
      t.title,
      whenSaid(t.schedule),
      t.cancelled_at ? 'Dropped' : t.estimate_min ? spokenMinutes(t.estimate_min) : 'No estimate',
      from ? `from ${from}` : '',
      lateBy ? `due after ${lateBy.milestone ? lateBy.milestone.title : 'the project ends'}, ${formatDateLong(lateBy.due)}` : '',
      t.notes ? 'has details' : '',
      tags.length ? `tags: ${tags.join(', ')}` : '',
    ].filter(Boolean);
    const editable = !locked && !t.cancelled_at && !t.done_at;
    const cls = t.done_at || t.cancelled_at ? 'done' : undefined;
    const line = (
      <span className={tags.length ? 'small quiet rowmeta' : 'small quiet'}>
        {tags.length ? <span>{when ? `${when} · ${meta}` : meta}</span> : when ? `${when} · ${meta}` : meta}
        {tags.length > 0 && <TagPills tags={tags} colourOf={props.colourOf} size="meta" />}
      </span>
    );
    return (
      <div key={t.id} className={`taskline editrow${drag?.id === t.id ? ' lifted' : ''}`}>
        <label className="taskcheck">
          <input
            type="checkbox"
            aria-label={`${t.title} done`}
            checked={!!t.done_at}
            disabled={locked || !!t.cancelled_at}
            onChange={(event) => {
              if (!event.target.checked || showCompleted) return void tick.run(t, event.target.checked);
              void tickAway(event.target, t.title, () => tick.run(t, true));
            }}
          />
        </label>
        {editable ? (
          <button
            className="rowbtn"
            type="button"
            aria-label={said.join(', ')}
            onPointerDown={phone ? press(t.id, t.title) : undefined}
            onClick={() => openTask(t.id)}
          >
            <span className="grow">
              {t.title}
              {t.notes && <NoteMark />}
            </span>
            {line}
            {late && <LateWarning text={late} />}
          </button>
        ) : (
          <div className="rowstatic taskstatic grow">
            <span className={`grow ${cls ?? ''}`.trim()}>{t.title}</span>
            {line}
          </div>
        )}
      </div>
    );
  };

  // Completed tasks wait behind each group's Show completed, counted as in the progress (cancelled ones aren't).
  const taskRows = (all: Task[], locked: boolean, label: string) => {
    const tasks = all.filter((t) => matchesFilter(tagsOf(t.tags), filter));
    return (
      <>
        {tasks.filter((t) => showCompleted || !t.done_at).map((t) => taskRow(t, locked))}
        <ShowCompleted count={tasks.filter((t) => t.done_at).length} list={label} />
      </>
    );
  };

  // Each group's own Add task, named by its group; a project with no tasks has one, under its status.
  const addTaskButton = (at: string, milestone: Milestone | null, alone = false) => (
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

  /** '1 of 2 done, due Oct 25' as shown; with fmt formatDateLong, as said. */
  const milestoneMeta = (m: Milestone, fmt = formatDate) => {
    if (m.dropped_at) return `${fmt === formatDate ? 'Dropped' : 'dropped'} ${fmt(localDate(m.dropped_at, clock.zone()))}`;
    if (m.met_at) return `${fmt === formatDate ? 'Done' : 'done'} ${fmt(localDate(m.met_at, clock.zone()))}`;
    if (msReached(plan, m)) return fmt === formatDate ? 'Done' : 'done';
    const own = plan.tasks.filter((t) => t.milestone_id === m.id && !t.cancelled_at);
    const progress = own.length ? `${own.filter((t) => t.done_at).length} of ${own.length} done, ` : '';
    const was = m.due && originalDue(plan, m, ctx) !== m.due ? `, was ${fmt(originalDue(plan, m, ctx))}` : '';
    return `${progress}${m.due ? 'due' : 'by'} ${fmt(effectiveDue(plan, m, ctx))}${was}`;
  };

  const foldButton = (key: string, label: string) => (
    <button
      className="msfold"
      type="button"
      aria-expanded={isOpen(key)}
      aria-label={`${label} tasks`}
      onClick={() => setFold({ ...fold, [key]: !isOpen(key) })}
    >
      <Icon name={isOpen(key) ? 'chevron-up' : 'chevron-down'} size="text" />
    </button>
  );

  // Held while an editor is open, so Add task's form stays where it opened as its first task arrives.
  if (!editing) emptyHeld.current = plan.tasks.length === 0;
  const empty = emptyHeld.current;
  const paused = plan.project.state === 'paused';
  const addMilestone = (
    <div className="editrow addrow">
      <Button variant="quiet" size="compact" type="button" onClick={() => setEditing({ kind: 'addMilestone' })}>
        {plus('Milestone')}
      </Button>
      {editing?.kind === 'addMilestone' && <MilestoneEditor plan={plan} ctx={ctx} onClose={close} />}
    </div>
  );
  // The overdue question sits after the tasks, as tested; its Update date here brings it into view and focus.
  const toFix = () => {
    const fix = fixRef.current?.querySelector<HTMLElement>('.fixpanel');
    fix?.scrollIntoView?.({ block: 'nearest' });
    fix?.focus();
  };
  // A paused project's time shows once, on its meter.
  const word = paused && !empty ? '' : st.word;
  return (
    <div className="stack projectbody">
      <div className="stack8 projtop">
        <div className="pillrow statusline">
          {props.page && (
            <Pill tone={st.tone} icon={paused ? 'pause' : undefined}>
              {st.pill}
            </Pill>
          )}
          {word && <span className={props.page ? 'small' : 'small quiet'}>{keepDate(word)}</span>}
          {st.late && (
            <Button variant="quiet" size="compact" type="button" aria-label={`Update date: ${st.late.title}`} onClick={toFix}>
              Update date
            </Button>
          )}
        </div>
        {badge && (
          <div className="badgeline">
            <span className="badge">{badge}</span>
          </div>
        )}
        {/* Past its end, it asks up front: Mark done, Drop, or Update end date. */}
        {st.ended && <CloseProject plan={plan} ctx={ctx} {...(props.onClosed ? { onClosed: props.onClosed } : {})} />}
        {empty && (
          <div className="row">
            {addTaskButton('project', null, true)}
            {addMilestone}
          </div>
        )}
      </div>

      <div className="stack8 groups">
        {milestones.map((m) => {
          const late = st.late?.id === m.id;
          const meta = milestoneMeta(m);
          const own = plan.tasks.filter((t) => t.milestone_id === m.id);
          const diamond = diamondFor(plan, m, ctx);
          // Its name, then the word milestone, the diamond's state, then its meta, in full words.
          const name = m.dropped_at ? `${m.title}, milestone, ${milestoneMeta(m, formatDateLong)}` : `${m.title}, milestone${diamondSaid(diamond)}, ${milestoneMeta(m, formatDateLong)}`;
          return (
            <div key={m.id} className={`msgroup${dropOn(m.id)}`} role="group" aria-label={`Milestone: ${m.title}`} data-drop={m.dropped_at ? undefined : m.id}>
              <div className="mshead editrow">
                {/* Milestone names are headings, so a screen reader can move between the groups. */}
                {m.dropped_at ? (
                  <h2 className="msname" aria-label={name}>
                    <div className="rowstatic taskstatic grow msline">
                      <span className="grow strong small done">
                        <MilestoneDiamond />
                        {m.title}
                      </span>
                      <span className="small quiet msmeta">{keepDate(meta)}</span>
                    </div>
                  </h2>
                ) : (
                  <h2 className="msname" aria-label={name}>
                    <button className="rowbtn msline" type="button" aria-label={name} onClick={() => setEditing({ kind: 'milestone', id: m.id })}>
                      <span className="grow strong small">
                        <MilestoneDiamond state={diamond} />
                        <span className={late ? 'latetext' : undefined}>{m.title}</span>
                      </span>
                      <span className="small quiet msmeta">{keepDate(meta)}</span>
                    </button>
                  </h2>
                )}
                {foldButton(m.id, m.title)}
                {editing?.kind === 'milestone' && editing.id === m.id && <MilestoneEditor plan={plan} ctx={ctx} milestoneId={m.id} onClose={close} />}
              </div>
              {isOpen(m.id) && (
                <div className="mstasks">
                  {taskRows(own, !!m.dropped_at, m.title)}
                  {!m.dropped_at && addTaskButton(m.id, m)}
                </div>
              )}
            </div>
          );
        })}
        {/* The implicit Project end: the project's end, always last, holding the tasks with no milestone, and its own Add
            task. Left out while the project has no tasks, when Add task sits under the status. */}
        {!empty && (
          <div className={`msgroup${dropOn(LOOSE)}`} role="group" aria-label={`Project end, due ${formatDate(plan.project.end)}`} data-drop={LOOSE}>
            <div className="mshead">
              <h2 className="msname" aria-label={`Project end, due ${formatDateLong(plan.project.end)}`}>
                <div className="rowstatic taskstatic grow msline">
                  <span className="grow strong small">
                    <MilestoneDiamond state={doneDiamond(plan, ctx)} />
                    Project end
                  </span>
                  <span className="small quiet msmeta">due {keepDate(formatDate(plan.project.end))}</span>
                </div>
              </h2>
              {foldButton(LOOSE, 'Project end')}
            </div>
            {isOpen(LOOSE) && (
              <div className="mstasks">
                {taskRows(loose, false, 'Project end')}
                {addTaskButton('project', null)}
              </div>
            )}
          </div>
        )}
        {drag && (
          <div className="taskghost" style={{ top: drag.y }} aria-hidden="true">
            {drag.title}
          </div>
        )}
      </div>

      {!empty && addMilestone}

      {/* The tasks come first; the timeline and the questions about the project follow them. */}
      {!empty && <ProjectProgress plan={plan} ctx={ctx} st={st} />}

      <div ref={fixRef}>
        <OverdueFix plan={plan} ctx={ctx} />
      </div>

      <div className="row small changeline" role="status">
        {latest?.text && (
          <>
            <span className="grow">{latest.text}</span>
            <Button variant="link" className="small" type="button" onClick={() => void undo.run(plan)}>
              Undo
            </Button>
          </>
        )}
      </div>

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
 * A sheet of the project's fields, which change nothing until Save, which writes them in one go, with Undo; Cancel drops
 * them, and Esc or the backdrop does when nothing has changed. Then a row of the project's state actions, which act at
 * once: Pause or Resume, and Mark done… and Drop…, which ask in place. Cancel and Save are pinned at its foot, Save the
 * one filled button until a question asks: then the question's Yes takes the fill and Save steps down.
 */
function ProjectSettings(props: {
  plan: ProjectPlan;
  ctx: PlanContext;
  goals: readonly Objective[];
  onClose(): void;
  onClosed?(): void;
  onMoved?(goal: string | null): void;
}) {
  const { plan, ctx } = props;
  const { project } = plan;
  const { layout } = useApp();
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
  const tie = useFieldError(error !== UNSAVED && error);
  const older = (project.slip_log ?? []).slice(0, -1).reverse();
  const formId = useId();
  const btn = { size: 'compact' as const, className: layout === 'phone' ? 'grow' : undefined };
  const [asking, setAsking] = useState(false);
  const st = status(plan, ctx);
  const paused = project.state === 'paused';
  const running = project.state === 'active' || paused;
  const pauseButton = (
    <Button size="compact" type="button" onClick={() => apply(() => (paused ? resumeProject(plan, ctx) : pauseProject(plan, ctx)))}>
      {paused ? 'Resume' : 'Pause'}
    </Button>
  );
  const edit = (fields: Partial<typeof live>) => {
    setEdits({ ...edits, ...fields });
    setError('');
  };
  const { saveRef, leave } = useLeave(
    Object.entries(edits).some(([k, v]) => v !== live[k as keyof typeof live]),
    props.onClose,
    setError,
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
    if (await apply(() => ({ writes }), { message: `Saved ${title}.`, name: 'Save', subject: { type: 'project', id: project.id } })) props.onClose();
  };

  return (
    <Sheet
      title="Project settings"
      tall
      onClose={leave}
      footer={
        <>
          {error && (
            <div className="fielderr" {...tie.message} role="alert">
              {error}
            </div>
          )}
          <div className="btnrow">
            <Button {...btn} type="button" onClick={props.onClose}>
              Cancel
            </Button>
            <Button ref={saveRef} {...btn} variant={asking ? 'secondary' : 'primary'} type="submit" form={formId}>
              Save
            </Button>
          </div>
        </>
      }
    >
      <form id={formId} className="stack8 editor" onSubmit={save}>
        <label className="popfield">
          Name
          <input maxLength={MAX_TITLE} className="field" {...tie.field(!form.title.trim())} value={form.title} onChange={(event) => edit({ title: event.target.value })} />
        </label>
        <GoalSelect goals={props.goals} value={form.objective_id ?? ''} onChange={(id) => edit({ objective_id: id || null })} />
        <div className="row nowrap">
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
      </form>
      {/* Past its end, Mark done and Drop ask on the project itself, so only Pause or Resume stays here. */}
      {running && (st.ended ? (
        <div className="row">{pauseButton}</div>
      ) : (
        <CloseProject plan={plan} ctx={ctx} changeEnd={false} lead={pauseButton} onAsking={setAsking} {...(props.onClosed ? { onClosed: props.onClosed } : {})} />
      ))}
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
