// A goal's backlog: the goal's tasks that aren't part of a project, in the order they arrived, each ticked done from its
// row and opened by its title. A task can be dragged to a new place: by its handle on desktop, by holding the row on
// phone, and with the arrow keys on its handle. It opens in place on Goals on desktop, and as its own page on phone.
// Each task shows its tags; the page, as phone and planning open it, has the tag filter's slot after its title. Select
// ticks tasks to make a project from, under the same goal, to move to a project, or to delete. Tasks set to Later fold
// into a closed group under the rest, each with Bring back, and one back on its day says Back for a week; on desktop a
// row's right-click offers Later.

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { backlogTitle, isBacklog, moveFromBacklog, orderBetween, projectFromBacklog, untouchedSince } from '../../../core/backlog';
import { formatDate, formatMinutes, nowInstant, thisWeek, today } from '../../../core/dates';
import { backSince, backWords, isLater, untilWords } from '../../../core/later';
import { laterOfProject } from '../../../core/queries';
import { applyPlanChange, minutesLeft } from '../../../core/plan';
import type { PlanChange, ProjectPlan } from '../../../core/plan';
import { colourOf, hereCounts, matchesFilter, tagsOf, tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter as Filter } from '../../../core/tags';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { closeTask, deleteTasks } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import type { Fields, Objective, Settings, Task } from '../../../core/types';
import { useLater } from '../../app/laterSetting';
import { useShowCompleted } from '../../app/showCompleted';
import { useMouse } from '../../app/pointer';
import { useApp, useMutation, useQuery } from '../../app/store';
import { ProjectAdd, TaskEditor, usePlanChange } from '../../components/editors';
import { LaterDateForm, laterEntries, UNTIL_A_DATE, useLaterActions, useLaterChoices } from '../../components/later/LaterChoices';
import { LaterFold } from '../../components/later/LaterFold';
import { BackLine } from '../../components/later/LaterRow';
import { choice, Menu, menuKeys } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { NoteMark } from '../../components/notes/NoteMark';
import { spokenMinutes } from '../../components/planning/usePlanning';
import { ShowCompleted, useTickAway } from '../../components/ShowCompleted';
import { useOpenTask } from '../../components/task/TaskName';
import { useFocusLanding } from '../../components/useFocusLanding';
import { useToast } from '../../components/Toast';
import { useHoldToMove } from './ProjectView';
import { Button, nothingTagged, TagFilter, useTagFilter } from '../../components/ds';
import { TagPills } from '../../components/ds/TagPill';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const isOpen = (t: Task) => !t.done_at && !t.cancelled_at;
/** Where Move to…'s choices open: this far below the button, as a block's Move…'s do. */
const MENU_GAP = 8;

/** The ticks with this one ticked, or unticked if it was. */
export function toggled(ticks: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(ticks);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Select's bar, as the Inbox's: while selecting, Select all and a count, before the toggle it's given. */
export function SelectToggleBar(props: { selecting: boolean; count: number; onAll(): void; children: ReactNode }) {
  return (
    <div className="inboxbar backlogbar">
      {props.selecting && (
        <>
          <button className="link" type="button" onClick={props.onAll}>
            Select all
          </button>
          <span className="inboxcount" role="status">
            {props.count} selected
          </span>
        </>
      )}
      {props.children}
    </div>
  );
}

/** A task's row while selecting: its box picks it, and nothing else on the row acts. */
export function SelectRow(props: { task: Task; picked: boolean; onPick(): void; children: ReactNode }) {
  return (
    <label className="taskline editrow backlogline">
      <span className="taskcheck">
        <input type="checkbox" aria-label={`Select ${props.task.title}`} checked={props.picked} onChange={props.onPick} />
      </span>
      <span className="rowstatic taskstatic grow">
        <span className="grow">{props.task.title}</span>
        {props.children}
      </span>
    </label>
  );
}

/** One definition, said wherever the backlog is. */
export const BACKLOG_LINE = "Tasks for this goal that aren't part of a project.";

/** "Learn to bake bread, No project", for sentences and accessible names. */
export const backlogFor = (goal: Pick<Objective, 'title'>) => backlogTitle(goal.title);

/** "5 tasks, 4h 30m", or "No tasks" while it has none open. */
export function backlogSummary(plan: ProjectPlan | undefined): string {
  const open = plan?.tasks.filter(isOpen) ?? [];
  if (!open.length) return 'No tasks';
  const minutes = open.reduce((sum, t) => sum + minutesLeft(t), 0);
  return minutes ? `${plural(open.length, 'task')}, ${formatMinutes(minutes)}` : plural(open.length, 'task');
}

/** filter: the tag filter, which only the page gives, showing only the tasks with the chosen tags. */
export function BacklogBody(props: {
  goal: Objective;
  plan: ProjectPlan | undefined;
  touches: Record<string, number>;
  colourOf(tag: string): TagColour;
  filter?: Filter | null;
}) {
  const { goal, plan, touches } = props;
  const filter = props.filter ?? null;
  const { layout, clock } = useApp();
  const phone = layout === 'phone';
  const mouse = useMouse();
  const apply = usePlanChange();
  const openTask = useOpenTask();
  const showCompleted = useShowCompleted();
  const tickAway = useTickAway();
  const land = useFocusLanding();
  const [adding, setAdding] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [making, setMaking] = useState(false);
  const [moveAt, setMoveAt] = useState<{ x: number; y: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const moveRef = useRef<HTMLButtonElement>(null);
  const actsRef = useRef<HTMLDivElement>(null);
  const ticked = useRef(new Map<string, PlanChange>());
  const on = today(clock);
  // Its marked tasks read for Later, which can tell a date or pick written since the mark (core/later.ts).
  const laterOn = useLater();
  const projectId = plan?.project.id;
  const marked = useQuery(
    (sql, clock) => (laterOn && projectId ? laterOfProject(sql, { project_id: projectId, this_week: thisWeek(clock), now: nowInstant(clock) }) : Promise.resolve([])),
    [laterOn, projectId],
  ).data;
  const asLater = new Map((marked ?? []).map((t) => [t.id, t]));
  const parked = (t: Task) => isOpen(t) && !!asLater.get(t.id) && isLater(asLater.get(t.id)!, on);
  const backOf = (t: Task) => (asLater.get(t.id) ? backSince(asLater.get(t.id)!, on) : null);
  const tasks = (plan?.tasks ?? []).filter((t) => matchesFilter(tagsOf(t.tags), filter));
  // Those coming back soonest first, then those with no date.
  const laterTasks = tasks.filter(parked).sort((a, b) => (asLater.get(a.id)!.later_until ?? '9999').localeCompare(asLater.get(b.id)!.later_until ?? '9999'));
  const open = tasks.filter((t) => isOpen(t) && !parked(t));
  const done = tasks.filter((t) => t.done_at);
  const shown = tasks.filter((t) => (isOpen(t) && !parked(t)) || (!selecting && showCompleted && t.done_at));
  // Only tasks still open here count, so one moved or finished elsewhere meanwhile drops out.
  const selected = open.filter((t) => picked.has(t.id));
  const list = backlogFor(goal);
  // Where Move to… can send them: projects still going, the goal's own first.
  // shortcut: Menu doesn't scroll, so more projects than fit on the screen run off it; search them, as Belongs to does, if that happens.
  const projects = (useQuery((sql) => listRecords(sql, 'project'), []).data ?? []).filter((p) => p.state === 'active' && !isBacklog(p));
  const own = projects.filter((p) => p.objective_id === goal.id);
  const others = projects.filter((p) => p.objective_id !== goal.id);
  const moves: MenuEntry[] = [...own, ...(own.length && others.length ? ['separator' as const] : []), ...others].map((p) =>
    p === 'separator' ? p : { id: p.id, label: p.title },
  );
  const choices = useLaterChoices();
  const later = useLaterActions();
  const laterId = useId();
  const [laterOpen, setLaterOpen] = useState(false);
  const foldRef = useRef<HTMLElement>(null);
  const bringBacks = useRef(new Map<string, HTMLButtonElement>());
  // A right-click's Later on a row, at the pointer, and Until a date…'s field under the row it's for. el is the row.
  const [menu, setMenu] = useState<{ task: Task; at: { x: number; y: number }; el: HTMLElement } | null>(null);
  const [dateFor, setDateFor] = useState<{ task: Task; el: HTMLElement } | null>(null);
  // After Bring back, focus goes to the next row's Bring back, else the group's heading, else, with the group gone, the
  // task back among the rest. It waits for the list to show the task back, so it never lands on a row on its way out.
  const [focusAfter, setFocusAfter] = useState<{ id: string; after: string[]; title: string } | null>(null);
  const goingBack = !!focusAfter && laterTasks.some((t) => t.id === focusAfter.id);
  useEffect(() => {
    if (!focusAfter || goingBack) return;
    setFocusAfter(null);
    const next = focusAfter.after.map((id) => bringBacks.current.get(id)).find((b) => b?.isConnected);
    const back = [...document.querySelectorAll<HTMLElement>('.backlogtasks .rowbtn')].find((b) => b.getAttribute('aria-label')?.startsWith(`Edit task ${focusAfter.title},`));
    (next ?? foldRef.current?.querySelector<HTMLElement>('.laterfold') ?? back)?.focus();
  }, [focusAfter, goingBack]);
  const bringBack = async (task: Task) => {
    const after = laterTasks.slice(laterTasks.indexOf(task) + 1).map((t) => t.id);
    if (await later.bringBack(task)) setFocusAfter({ id: task.id, after, title: task.title });
  };
  // A row set to Later leaves the list: focus goes to the next row's name, or the Later group's heading.
  const toLater = async ({ task, el }: { task: Task; el: HTMLElement }, until: string | null) => {
    const next = el.nextElementSibling?.querySelector<HTMLElement>('.rowbtn');
    const saved = await later.later(task, until);
    if (saved) requestAnimationFrame(() => (next?.isConnected ? next : foldRef.current?.querySelector<HTMLElement>('.laterfold'))?.focus());
    return saved;
  };
  const chooseLater = (id: string) => {
    if (!menu) return;
    setMenu(null);
    if (id === UNTIL_A_DATE) return setDateFor(menu);
    const choice = choices.find((c) => c.id === id);
    if (choice) void toLater(menu, choice.until);
  };

  const tick = useMutation(async (w, task: Task, finished: boolean) => {
    if (finished) {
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

  // Comes back with its reverse, for the undo history: the tasks back in their backlog places, and the project deleted.
  const make = useMutation(async (w, ids: readonly string[], fields: Fields<'project'>) => {
    const made = await projectFromBacklog(w, ids, fields, clock);
    return { id: made.id, ...(await recorded(w.sql, made.reverse)) };
  });
  // Each comes back with what it wrote, for the undo history.
  const change = useMutation(async (w, build: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await build(w)));
  // Nothing is written while selecting, so leaving only forgets the ticks.
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
    setAsking(false);
    setMaking(false);
  };
  const pick = (id: string) => setPicked((now) => toggled(now, id));
  /** Makes the project with the selected tasks in it, in one change with one Undo. Focus goes to its row, or on phone to Select. */
  const makeProject = async (fields: Fields<'project'> & { title: string }) => {
    const ids = selected.map((t) => t.id);
    const made = await make.run(ids, fields);
    if (!made) return false;
    const { id, ...done } = made;
    toast.show(`Made ${fields.title} with ${plural(ids.length, 'task')}.`, { step: { name: 'Make project', subject: { type: 'project', id }, ...done } });
    land(() => (phone ? toggleRef.current : document.querySelector<HTMLElement>(`[data-project="${CSS.escape(id)}"] .pmain`)));
    stopSelecting();
    return true;
  };
  /**
   * Moves or deletes the selected tasks in one change with one Undo. Focus goes to the row after the first one gone, else
   * to Select; with none left, to the toast's Undo.
   */
  const changeSelected = async (build: (w: Writer, ids: readonly string[]) => Promise<PlanChange>, message: string, name: string) => {
    const ids = selected.map((t) => t.id);
    const done = await change.run((w) => build(w, ids));
    if (!done) return;
    const left = open.filter((t) => !ids.includes(t.id));
    const next = open.slice(open.findIndex((t) => ids.includes(t.id))).find((t) => !ids.includes(t.id));
    if (left.length) land(() => (next && document.querySelector<HTMLElement>(`[data-task="${CSS.escape(next.id)}"] input`)) || toggleRef.current);
    toast.show(message, { step: { name, subject: { type: 'task', id: ids[0]! }, ...done }, focusUndo: !left.length });
    stopSelecting();
  };
  const moveSelected = (projectId: string) => {
    setMoveAt(null);
    const to = projects.find((p) => p.id === projectId);
    if (to) void changeSelected((w, ids) => moveFromBacklog(w, ids, to.id), `Moved ${plural(selected.length, 'task')} to ${to.title}.`, 'Move');
  };
  const deleteSelected = () => void changeSelected((w, ids) => deleteTasks(w, ids, clock), `Deleted ${plural(selected.length, 'task')}.`, 'Delete');
  const openMoves = () => {
    const r = moveRef.current!.getBoundingClientRect();
    setMoveAt({ x: r.left, y: r.bottom + MENU_GAP });
  };
  const closeMoves = () => {
    setMoveAt(null);
    moveRef.current?.focus();
  };
  // The question takes the buttons' place, so focus moves to its safe answer, and back again.
  const ask = (on: boolean) => {
    setAsking(on);
    land(() => actsRef.current?.querySelector<HTMLElement>(on ? '[data-keep]' : '[data-delete]'));
  };

  const handleOf = (id: string) => document.querySelector<HTMLElement>(`[data-handle="${CSS.escape(id)}"]`);
  /** Moves a task to an index among the open ones, saying where it went, with Undo. Focus stays on its handle. */
  const moveTo = (task: Task, index: number) => {
    const from = open.findIndex((t) => t.id === task.id);
    if (index < 0 || index >= open.length || index === from) return;
    land(() => handleOf(task.id));
    void apply(() => ({ writes: [{ type: 'task', id: task.id, fields: { order: orderBetween(open, task.id, index) } }] }), {
      message: `Moved ${task.title} to ${index + 1} of ${open.length}.`,
      name: 'Move',
      subject: { type: 'task', id: task.id },
    });
  };
  const dropOn = (taskId: string, key: string) => {
    const task = open.find((t) => t.id === taskId);
    const to = open.findIndex((t) => t.id === key);
    if (task && to >= 0) moveTo(task, to);
  };
  // A handle drags at once; a row on phone lifts after a hold, so a swipe still scrolls.
  const byHandle = useHoldToMove(dropOn, 0);
  const byRow = useHoldToMove(dropOn);
  const drag = byHandle.drag ?? byRow.drag;
  const keys = (task: Task, index: number) => (event: KeyboardEvent) => {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    moveTo(task, index + step);
  };

  const row = (t: Task) => {
    const index = open.indexOf(t);
    const since = isOpen(t) ? untouchedSince(touches[t.id], on) : null;
    const back = laterOn && isOpen(t) ? backOf(t) : null;
    const meta = back ? (t.estimate_min ? `${backWords(back, on).spoken}, ${spokenMinutes(t.estimate_min)}` : backWords(back, on).spoken) : t.estimate_min ? formatMinutes(t.estimate_min) : 'No estimate';
    const shownMeta = back ? <BackLine since={back} today={on} estimate={t.estimate_min} /> : meta;
    // Its tags at the end of its line, less those the filter chose.
    const tags = tagsShown(tagsOf(t.tags), filter);
    const line = (
      <span className={tags.length ? 'small quiet rowmeta' : 'small quiet'}>
        {tags.length ? <span>{shownMeta}</span> : shownMeta}
        {tags.length > 0 && <TagPills tags={tags} colourOf={props.colourOf} size="meta" />}
      </span>
    );
    const dropOn = drag && drag.over === t.id && drag.id !== t.id ? ' dropon' : '';
    if (selecting) {
      return (
        <SelectRow key={t.id} task={t} picked={picked.has(t.id)} onPick={() => pick(t.id)}>
          {line}
        </SelectRow>
      );
    }
    return (
      <div
        key={t.id}
        className={`taskline editrow backlogline${drag?.id === t.id ? ' lifted' : ''}${dropOn}`}
        data-task={t.id}
        data-drop={isOpen(t) ? t.id : undefined}
        {...(laterOn && mouse && isOpen(t)
          ? {
              onContextMenu: (event: MouseEvent<HTMLElement>) => {
                event.preventDefault();
                setMenu({ task: t, at: { x: event.clientX, y: event.clientY }, el: event.currentTarget });
              },
              onKeyDown: menuKeys((at, el) => setMenu({ task: t, at, el })),
            }
          : {})}
      >
        <label className="taskcheck">
          <input
            type="checkbox"
            aria-label={`${t.title} done`}
            checked={!!t.done_at}
            onChange={(event) => {
              if (!event.target.checked || showCompleted) return void tick.run(t, event.target.checked);
              void tickAway(event.target, t.title, () => tick.run(t, true));
            }}
          />
        </label>
        {isOpen(t) ? (
          <button
            className="rowbtn"
            type="button"
            aria-label={`Edit task ${t.title}, ${meta}${since ? `, untouched since ${formatDate(since)}` : ''}${t.notes ? ', has details' : ''}${tags.length ? `, tags: ${tags.join(', ')}` : ''}`}
            onPointerDown={phone ? byRow.press(t.id, t.title) : undefined}
            onClick={() => openTask(t.id)}
          >
            <span className="grow">
              {t.title}
              {t.notes && <NoteMark />}
              {since && <span className="small quiet lineblock">Untouched since {formatDate(since)}</span>}
            </span>
            {line}
            <span className="editcue" aria-hidden="true">
              Edit
            </span>
          </button>
        ) : (
          <div className="rowstatic taskstatic grow">
            <span className="grow done">{t.title}</span>
            {line}
          </div>
        )}
        {isOpen(t) && open.length > 1 && (
          <button
            className={phone ? 'icbtn draghandle' : 'icon draghandle'}
            type="button"
            data-handle={t.id}
            aria-label={`Reorder ${t.title}, ${index + 1} of ${open.length}`}
            aria-describedby={`${goal.id}-reorder`}
            onPointerDown={byHandle.press(t.id, t.title)}
            onKeyDown={keys(t, index)}
          >
            <span aria-hidden="true">⠿</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="stack8 backlogbody">
      <p className="small quiet">{BACKLOG_LINE}</p>
      <span id={`${goal.id}-reorder`} className="sr" hidden>
        Up and down arrows move it.
      </span>
      {open.length > 0 && (
        <SelectToggleBar selecting={selecting} count={selected.length} onAll={() => setPicked(new Set(open.map((t) => t.id)))}>
          {/* One button that changes its words, so focus stays on it either way. */}
          <button
            ref={toggleRef}
            className="link inboxtoggle"
            type="button"
            aria-label={selecting ? undefined : `Select tasks in ${list}`}
            onClick={() => {
              land(() => toggleRef.current);
              if (selecting) stopSelecting();
              else setSelecting(true);
            }}
          >
            {selecting ? 'Cancel' : 'Select'}
          </button>
        </SelectToggleBar>
      )}
      {selecting && (
        <div className="editrow">
          {asking ? (
            <div ref={actsRef} className="inboxacts" role="alert">
              <span className="strong small">Delete {plural(selected.length, 'task')}?</span>
              <Button variant="destructive" filled size="compact" type="button" disabled={!selected.length || change.pending} onClick={deleteSelected}>
                Yes, delete
              </Button>
              <Button size="compact" type="button" data-keep onClick={() => ask(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div ref={actsRef} className="inboxacts">
              <Button variant="primary" size="compact" type="button" disabled={!selected.length} onClick={() => setMaking(true)}>
                Make a project
              </Button>
              {moves.length > 0 && (
                <Button ref={moveRef} size="compact" type="button" aria-haspopup="menu" aria-expanded={!!moveAt} disabled={!selected.length || change.pending} onClick={openMoves}>
                  Move to…
                </Button>
              )}
              <Button variant="destructive" size="compact" type="button" data-delete disabled={!selected.length} onClick={() => ask(true)}>
                Delete…
              </Button>
            </div>
          )}
          {making && <ProjectAdd objectiveId={goal.id} goalTitle={goal.title} fromTasks={selected.length} save={makeProject} onClose={() => setMaking(false)} />}
          {moveAt && <Menu label="Move to" entries={moves} at={moveAt} onChoose={moveSelected} onClose={closeMoves} />}
        </div>
      )}
      {open.length === 0 && laterTasks.length === 0 && !showCompleted && !filter && (
        <p className="small quiet">No tasks yet. Add tasks for this goal that don't belong to a project, or move Inbox items here from Process.</p>
      )}
      <div className="backlogtasks" role="group" aria-label={`Tasks in ${list}`}>
        {shown.flatMap((t) => [
          row(t),
          dateFor?.task.id === t.id && <LaterDateForm key={`${t.id}-later`} title={t.title} onSave={(until) => toLater(dateFor, until)} onClose={() => setDateFor(null)} />,
        ])}
        <ShowCompleted count={done.length} list={list} />
      </div>
      {laterTasks.length > 0 && (
        <section ref={foldRef} className="stack8" aria-label="Later">
          <LaterFold count={laterTasks.length} minutes={laterTasks.reduce((sum, t) => sum + (t.estimate_min ?? 0), 0)} open={laterOpen} controls={laterId} onToggle={() => setLaterOpen(!laterOpen)} level={3} />
          {laterOpen && (
            <div id={laterId} className="backlogtasks" role="group" aria-label={`Later in ${list}`}>
              {laterTasks.map((t) => {
                const until = untilWords(asLater.get(t.id)!.later_until);
                return (
                  <div key={t.id} className="taskline editrow backlogline">
                    <label className="taskcheck">
                      <input
                        type="checkbox"
                        aria-label={`${t.title} done`}
                        checked={false}
                        onChange={(event) => {
                          if (showCompleted) return void tick.run(t, true);
                          void tickAway(event.target, t.title, () => tick.run(t, true));
                        }}
                      />
                    </label>
                    <button
                      className="rowbtn"
                      type="button"
                      aria-label={`Edit task ${t.title}, ${until}${t.estimate_min ? `, ${spokenMinutes(t.estimate_min)}` : ''}${t.notes ? ', has details' : ''}`}
                      onClick={() => openTask(t.id)}
                    >
                      <span className="grow">
                        {t.title}
                        {t.notes && <NoteMark />}
                      </span>
                      <span className="small quiet">{t.estimate_min ? `${until}, ${formatMinutes(t.estimate_min)}` : until}</span>
                    </button>
                    <Button
                      ref={(b: HTMLButtonElement | null) => {
                        if (b) bringBacks.current.set(t.id, b);
                        else bringBacks.current.delete(t.id);
                      }}
                      variant={phone ? 'quiet' : 'link'}
                      className={phone ? undefined : 'small'}
                      type="button"
                      aria-label={`Bring back, ${t.title}`}
                      onClick={() => void bringBack(t)}
                    >
                      Bring back
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
      {menu && (
        <Menu
          label={menu.task.title}
          entries={[choice('later', { submenu: laterEntries(choices) })]}
          at={menu.at}
          onChoose={chooseLater}
          onClose={() => {
            menu.el.querySelector<HTMLElement>('.rowbtn')?.focus();
            setMenu(null);
          }}
        />
      )}
      {drag && (
        <div className="taskghost" style={{ top: drag.y }} aria-hidden="true">
          {drag.title}
        </div>
      )}
      <div className="editrow addrow">
        <Button ref={addRef} variant={phone ? 'quiet' : 'secondary'} size="compact" icon="plus" type="button" aria-label={`Add task to ${list}`} onClick={() => setAdding(true)}>
          Add task
        </Button>
        {adding && (
          <BacklogAdd
            goal={goal}
            onClose={() => {
              setAdding(false);
              land(() => addRef.current);
            }}
          />
        )}
      </div>
    </div>
  );
}

/** Add task for a goal's backlog: TaskEditor with no milestone, which closes on Add. */
export function BacklogAdd(props: { goal: Objective; onClose(): void }) {
  return <TaskEditor backlog={{ goalId: props.goal.id, goalTitle: props.goal.title }} label={`Add task to ${backlogFor(props.goal)}`} onClose={props.onClose} />;
}

/**
 * The backlog as its own page on phone, its goal inside the heading so the headings rotor tells goals apart. The tag
 * filter's slot after the title shows only the tasks with the chosen tags.
 */
export function BacklogPage(props: { goal: Objective | undefined; plan: ProjectPlan | undefined; touches: Record<string, number>; settings: Settings; known: readonly string[] }) {
  const { known } = props;
  const { layout } = useApp();
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  const { filter, setFilter, notice } = useTagFilter(known);
  const statusId = useId();
  if (!props.goal) return <p className="quiet">This goal is no longer here.</p>;
  const tagColour = (tag: string) => colourOf(tag, props.settings);
  const tags = (props.plan?.tasks ?? []).map((t) => tagsOf(t.tags));
  const shown = tags.filter((t) => matchesFilter(t, filter)).length;
  const title = (
    <h1
      ref={(el) => {
        heading.current = el;
        if (el && !focused.current) {
          focused.current = true;
          el.focus();
        }
      }}
      tabIndex={-1}
      aria-describedby={known.length > 0 || filter ? statusId : undefined}
    >
      <span className="small quiet lineblock">{props.goal.title}</span> No project
    </h1>
  );
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known}
      here={hereCounts(tags)}
      shown={shown}
      total={tags.length}
      colourOf={tagColour}
      phone={layout === 'phone'}
      statusId={statusId}
      notice={notice}
    />
  );
  return (
    <div className="stack">
      {layout === 'phone' ? (
        <>
          {title}
          {slot}
        </>
      ) : (
        <div className="tagtitle">
          {title}
          {slot}
        </div>
      )}
      {filter && tags.length > 0 && !shown && <p className="quiet">{nothingTagged(backlogFor(props.goal), filter)}</p>}
      <BacklogBody goal={props.goal} plan={props.plan} touches={props.touches} colourOf={tagColour} filter={filter} />
    </div>
  );
}
