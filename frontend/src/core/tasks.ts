// Closing a task from anywhere in the app. Deletes don't cascade in queries, so a closed task must give up its
// future blocks and picks here, or it would keep its time and fire reminders. Also making a home for an Inbox item,
// which can close it, and saving a task's fields, whose new day can take it out of a week.

import { backlogId, fileToBacklog, isBacklog } from './backlog';
import type { Clock } from './clock';
import { formatDate, instantMs, localDate, nowInstant, thisWeek, today, weekStart } from './dates';
import type { Params, Sql } from './db';
import { applyPlanChange, restoreProject, undoLastChange } from './plan';
import type { PlanChange, ProjectPlan, RecordWrite, ScheduledWork } from './plan';
import { isLater, laterUntil } from './later';
import { futureBlocks, futurePicks, laterTask, tasksOfProject } from './queries';
import { getRecord, listRecords, weekPickId } from './records';
import { GRID } from './slots';
import type { Writer } from './records';
import { blocksToRelease, isRepeating, planOf, retick, tick, untick } from './schedule';
import type { Fields, Instant, LocalDate, Minutes, Practice, SlipEntry, Task, TaskCompletion, TimeBlock, WeekPick } from './types';

export type TaskClose = 'done' | 'cancelled' | 'deleted';

const FIELD = { done: 'done_at', cancelled: 'cancelled_at', deleted: 'deleted_at' } as const;

/** Neither done nor cancelled. Callers that also skip deleted tasks check deleted_at themselves. */
export const isOpenTask = (t: Pick<Task, 'done_at' | 'cancelled_at'>) => !t.done_at && !t.cancelled_at;

/**
 * Finishes, cancels or deletes a task inside a transaction. Blocks not yet started are cancelled, and picks from
 * this week on are removed; past ones stay as history. Returns the exact reverse, for Undo.
 * A repeating one off finishes through schedule.tick instead, since it stays open for its next date.
 * `at` is when it happened, if not now, such as the end of a block answered later.
 */
export async function closeTask(w: Writer, taskId: string, how: TaskClose, clock: Clock, at?: Instant): Promise<PlanChange> {
  const task = await getRecord(w.sql, 'task', taskId);
  if (!task) throw new Error(`No task ${taskId}`);
  if (how === 'done' && isRepeating(task)) throw new Error('A repeating task finishes through schedule.tick');
  const now = nowInstant(clock);
  const blocks = await futureBlocks(w.sql, { task_id: taskId, now });
  const picks = await futurePicks(w.sql, { task_id: taskId, week_start: thisWeek(clock) });
  const writes: RecordWrite[] = [
    { type: 'task', id: taskId, fields: { [FIELD[how]]: (at ?? now) satisfies Instant } },
    ...blocks.map(({ id }): RecordWrite => ({ type: 'time_block', id, fields: { cancelled: true } })),
    ...picks.map(({ id }): RecordWrite => ({ type: 'week_pick', id, fields: { deleted_at: now } })),
  ];
  return applyPlanChange(w, { writes });
}

/** Deletes tasks as each one's Delete does, freeing what they had picked or placed, in one change with one reverse. */
export async function deleteTasks(w: Writer, ids: readonly string[], clock: Clock): Promise<PlanChange> {
  const reverse: RecordWrite[] = [];
  // The last task closed is the first put back.
  for (const id of ids) reverse.unshift(...(await closeTask(w, id, 'deleted', clock)).writes);
  return { writes: reverse };
}

/**
 * Writes a task's fields. A new day it's planned for, after a week it's picked for from this week on, takes that pick off
 * in the same change: the day says when it's for and counts it in its own week, so the pick would count it twice. A
 * deadline leaves the picks, as the work can come before it, and leaves a Later task in Later, which it comes back from
 * in time. Returns the exact reverse, for Undo.
 */
export async function saveTask(w: Writer, taskId: string, fields: Fields<'task'>, clock: Clock): Promise<PlanChange> {
  const writes: RecordWrite[] = [{ type: 'task', id: taskId, fields }];
  const task = await getRecord(w.sql, 'task', taskId);
  const after = { ...task, ...fields } as Task;
  const day = planOf(after)?.from;
  if (day && day !== (task && planOf(task)?.from)) {
    for (const p of await futurePicks(w.sql, { task_id: taskId, week_start: thisWeek(clock) })) {
      if (p.week_start < weekStart(day)) writes.push({ type: 'week_pick', id: p.id, fields: { deleted_at: nowInstant(clock) } });
    }
  }
  // Planned, or back already, it's live, and the mark goes, so nothing written later brings that back.
  if (task?.later_on && !('later_on' in fields) && ['next_due', 'planned_for'].some((f) => f in fields)) {
    const marked = await laterTask(w.sql, { id: taskId, this_week: thisWeek(clock), now: nowInstant(clock) });
    const waits = !day && !!marked && isLater(marked, today(clock));
    // Back by its old deadline, it's back by the new one, or on no day once that's gone; back on a day chosen, it still is.
    const chosen = marked?.later_until === laterUntil({ ...task, later_until: null }) ? null : (marked?.later_until ?? null);
    writes[0]!.fields = { ...fields, ...(waits ? { later_until: laterUntil({ ...after, later_until: chosen }) } : { later_on: null, later_until: null }) };
  }
  return applyPlanChange(w, { writes });
}

/**
 * Change the estimate, after a block of a task was made shorter: the task's estimate, and its minutes in that week's
 * plan if it was picked for it, each `by` shorter, never under a quarter hour. Returns the exact reverse, for Undo.
 */
export async function shortenEstimate(w: Writer, taskId: string, by: Minutes, week: LocalDate): Promise<PlanChange> {
  const task = await getRecord(w.sql, 'task', taskId);
  const pick = await getRecord(w.sql, 'week_pick', weekPickId(week, taskId));
  const less = (m: Minutes) => Math.max(GRID, m - by);
  const writes: RecordWrite[] = [];
  if (task?.estimate_min) writes.push({ type: 'task', id: taskId, fields: { estimate_min: less(task.estimate_min) } });
  if (pick && !pick.deleted_at) writes.push({ type: 'week_pick', id: pick.id, fields: { minutes: less(pick.minutes) } });
  return applyPlanChange(w, { writes });
}

/** What's still scheduled or picked for some tasks, so a plan change that closes them can free it, as closeTask does. */
export async function scheduledWork(sql: Sql, taskIds: readonly string[], clock: Clock): Promise<Required<ScheduledWork>> {
  const now = nowInstant(clock);
  const week_start = thisWeek(clock);
  const blocks: TimeBlock[] = [];
  const picks: WeekPick[] = [];
  for (const task_id of taskIds) {
    blocks.push(...(await futureBlocks(sql, { task_id, now })));
    picks.push(...(await futurePicks(sql, { task_id, week_start })));
  }
  return { blocks, picks };
}

/**
 * The goals whose backlogs, and the projects and open milestones, a task can move to, as Belongs to and closing a
 * project list them: goals in their order, projects by id, milestones by date then name. `keep` is where a task is now,
 * listed even when it's no longer open.
 */
export async function taskHomes(sql: Sql, keep: { goal?: string | undefined; project?: string | null | undefined; milestone?: string | null | undefined } = {}) {
  const projects = (await listRecords(sql, 'project')).filter((p) => !isBacklog(p) && (p.state === 'active' || p.state === 'paused' || p.id === keep.project));
  const goals = (await listRecords(sql, 'objective')).filter((g) => g.state !== 'archived' || g.id === keep.goal);
  goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const milestones = (await listRecords(sql, 'milestone'))
    .filter((m) => (!m.met_at && !m.dropped_at) || m.id === keep.milestone)
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title));
  return { goals, projects, milestones };
}

/**
 * Where one of a closing project's open tasks goes: its goal's backlog, One offs, the Inbox, another project's milestone
 * (or, with none, its Done), done or deleted. Drop, only for the rest, cancels it with the project, as Restore expects.
 */
export type TaskGoes = 'backlog' | 'oneoffs' | 'inbox' | 'done' | 'delete' | { project: string; milestone: string | null };

/** The fields that move a task, as Belongs to writes them: its day and its deadline go with it. */
function movedTo(goes: 'oneoffs' | 'inbox' | { project: string; milestone: string | null }): Fields<'task'> {
  if (goes === 'inbox') return { kind: 'inbox', project_id: null, milestone_id: null };
  if (goes === 'oneoffs') return { kind: 'one_off', project_id: null, milestone_id: null };
  return { kind: 'project', project_id: goes.project, milestone_id: goes.milestone, moved_from: null };
}

/**
 * Finishes or drops a project, sending each open task where `each` says and every other one where `rest` says, by
 * default dropping it with the project. Done and delete close through closeTask, freeing the time still ahead; a moved
 * task keeps its blocks and picks, since it's still open work. A task sent to the backlog remembers its milestone in
 * moved_from; with no goal, it's dropped instead. Returns the exact reverse of it all, for one Undo.
 */
export async function closeProject(
  w: Writer,
  projectId: string,
  state: 'finished' | 'dropped',
  clock: Clock,
  { each = {}, rest = 'drop' }: { each?: Readonly<Record<string, TaskGoes>>; rest?: TaskGoes | 'drop' } = {},
): Promise<PlanChange> {
  const open = await w.sql.all<{ id: string; milestone_id: string | null }>(
    'SELECT id, milestone_id FROM task WHERE project_id = :project AND done_at IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL',
    { project: projectId },
  );
  const project = await getRecord(w.sql, 'project', projectId);
  if (!project) throw new Error(`No project ${projectId}`);
  const now = nowInstant(clock);
  const goesOf = (id: string) => {
    const goes = each[id] ?? rest;
    return goes === 'backlog' && !project.objective_id ? 'drop' : goes;
  };
  const dropped = open.filter((t) => goesOf(t.id) === 'drop');
  const filed = open.filter((t) => goesOf(t.id) === 'backlog');
  const reverses: PlanChange[] = [];
  const moves: RecordWrite[] = [];
  for (const { id, milestone_id } of open) {
    const goes = goesOf(id);
    if (goes === 'drop') reverses.unshift(await closeTask(w, id, 'cancelled', clock));
    else if (goes === 'done' || goes === 'delete') reverses.unshift(await closeTask(w, id, goes === 'done' ? 'done' : 'deleted', clock));
    else if (goes === 'backlog') {
      if (milestone_id) moves.push({ type: 'task', id, fields: { moved_from: milestone_id } });
    } else moves.push({ type: 'task', id, fields: movedTo(goes) });
  }
  if (filed.length) reverses.unshift(await fileToBacklog(w, project.objective_id!, filed.map((t) => t.id), clock));
  reverses.unshift(await applyPlanChange(w, { writes: moves }));
  // A milestone a move or delete leaves with nothing open would read as met, or as open in a closed project, so it is
  // dropped. One still holding a task dropped with the project stays, so Restore brings both back; one whose tasks were
  // marked done reads as met, which it is.
  const leaving = new Set(open.filter((t) => t.milestone_id && goesOf(t.id) !== 'done' && goesOf(t.id) !== 'drop').map((t) => t.milestone_id!));
  for (const t of dropped) if (t.milestone_id) leaving.delete(t.milestone_id);
  const milestones = (await Promise.all([...leaving].map((id) => getRecord(w.sql, 'milestone', id)))).filter((m) => m && !m.met_at && !m.dropped_at);
  // Each dropped task is marked, so Restore can reopen it later; the time it gave up stays free. The entry is history,
  // and what Restore goes by for an older app or a close from before the marks. Restore in any app version only reopens
  // the project and what it dropped, so moves, finishes and deletes stay out of it; the toast's Undo reverses those.
  const entry: SlipEntry = {
    at: now,
    kind: 'close',
    text: `${formatDate(today(clock))}: ${state === 'finished' ? 'Done' : 'Dropped'}.`,
    undo: [
      { type: 'project', id: projectId, fields: { state: project.state } },
      ...dropped.map(({ id }): RecordWrite => ({ type: 'task', id, fields: { cancelled_at: null, cancelled_by: null } })),
    ] satisfies RecordWrite[],
  };
  const writes: RecordWrite[] = [
    { type: 'project', id: projectId, fields: { state, slip_log: [...(project.slip_log ?? []), entry] } },
    ...dropped.map(({ id }): RecordWrite => ({ type: 'task', id, fields: { cancelled_by: projectId } })),
    ...milestones.map((m): RecordWrite => ({ type: 'milestone', id: m!.id, fields: { dropped_at: now } })),
  ];
  reverses.unshift(await applyPlanChange(w, { writes }));
  return { writes: reverses.flatMap((r) => r.writes) };
}

/** Opens a done or dropped project again, with every task closing it dropped. Returns the exact reverse. */
export async function reopenProject(w: Writer, projectId: string): Promise<PlanChange> {
  const project = await getRecord(w.sql, 'project', projectId);
  if (project?.state !== 'finished' && project?.state !== 'dropped') return { writes: [] };
  return applyPlanChange(w, restoreProject({ project, milestones: [], tasks: await tasksOfProject(w.sql, projectId) }));
}

const under = (type: 'project' | 'milestone' | 'task' | 'practice', parent: 'objective_id' | 'project_id') =>
  `SELECT id, title FROM ${type} WHERE ${parent} = :id AND deleted_at IS NULL ORDER BY id`;
const ids = async (sql: Sql, query: string, params: Params) => (await sql.all<{ id: string }>(query, params)).map((r) => r.id);

/** Everything deleting a goal takes with it: its projects with their milestones and tasks, and its practices. */
export async function goalContents(sql: Sql, goalId: string) {
  const projects = [];
  for (const { id, title } of await sql.all<{ id: string; title: string }>(under('project', 'objective_id'), { id: goalId })) {
    projects.push({ id, title, milestones: await ids(sql, under('milestone', 'project_id'), { id }), tasks: await ids(sql, under('task', 'project_id'), { id }) });
  }
  return { projects, practices: await sql.all<{ id: string; title: string }>(under('practice', 'objective_id'), { id: goalId }) };
}

/** Takes a practice's sessions still to come off the calendar, so it keeps no time ahead. Returns the reverse. */
async function dropSessionsAhead(w: Writer, practiceId: string, clock: Clock): Promise<PlanChange> {
  const sessions = await ids(
    w.sql,
    'SELECT id FROM time_block WHERE practice_id = :id AND start > :now AND started_at IS NULL AND cancelled IS NOT 1 AND deleted_at IS NULL',
    { id: practiceId, now: nowInstant(clock) },
  );
  return applyPlanChange(w, { writes: sessions.map((id): RecordWrite => ({ type: 'time_block', id, fields: { cancelled: true } })) });
}

/** Ends a practice. Its past and what's under way stay as history; its sessions still to come go. Returns the exact reverse. */
export async function endPractice(w: Writer, practiceId: string, clock: Clock): Promise<PlanChange> {
  const dropped = await dropSessionsAhead(w, practiceId, clock);
  const ended = await applyPlanChange(w, { writes: [{ type: 'practice', id: practiceId, fields: { state: 'ended' } }] });
  return { writes: [...ended.writes, ...dropped.writes] };
}

/**
 * Deletes a goal and everything goalContents lists. Tasks close through closeTask, and practices give up their
 * sessions still to come, so nothing deleted keeps time on the week. Past blocks and their answers stay, as a deleted
 * task's do. Returns the exact reverse, for Undo.
 */
// shortcut: an edit on another device before this syncs can be caught by it (a project moved to another goal is
// deleted) or miss it (a task added there lives on without its project, keeping its blocks); sweep orphans after a pull if that shows up.
export async function deleteGoal(w: Writer, goalId: string, clock: Clock): Promise<PlanChange> {
  const { projects, practices } = await goalContents(w.sql, goalId);
  const now = nowInstant(clock);
  const gone = (type: RecordWrite['type'], id: string): RecordWrite => ({ type, id, fields: { deleted_at: now } });
  const reverses: PlanChange[] = [];
  const writes: RecordWrite[] = [];
  for (const project of projects) {
    for (const id of project.tasks) reverses.unshift(await closeTask(w, id, 'deleted', clock));
    writes.push(...project.milestones.map((id) => gone('milestone', id)), gone('project', project.id));
  }
  for (const { id } of practices) {
    reverses.unshift(await dropSessionsAhead(w, id, clock));
    writes.push(gone('practice', id));
  }
  writes.push(gone('objective', goalId));
  reverses.unshift(await applyPlanChange(w, { writes }));
  return { writes: reverses.flatMap((r) => r.writes) };
}

/**
 * Applies a one off's finish. A one-time one closes through closeTask, keeping the finish's own time; a repeating one
 * moves on to its next date, and the occurrence it used up gives up its time left, where it was to start next and its
 * blocks still to come.
 * Returns the exact reverse.
 */
async function finish(w: Writer, task: Task, fields: Fields<'task'>, clock: Clock): Promise<RecordWrite[]> {
  if (!isRepeating(task)) {
    const reverse = (await closeTask(w, task.id, 'done', clock)).writes;
    await w.set('task', task.id, fields);
    return reverse;
  }
  const blocks = await w.sql.all<TimeBlock>('SELECT * FROM time_block WHERE task_id = :task', { task: task.id });
  const released = blocksToRelease(blocks, { ...task, ...fields } as Task, clock);
  const writes: RecordWrite[] = [
    { type: 'task', id: task.id, fields: { ...fields, remaining_min: null, ...(task.start_with ? { start_with: null } : {}) } },
    ...released.map(({ id }): RecordWrite => ({ type: 'time_block', id, fields: { cancelled: true } })),
  ];
  return (await applyPlanChange(w, { writes })).writes;
}

/** What a completion keeps of its finish's reverse, for an untick: all but the task's dates, which untick restores itself. */
function undoOf(reverse: readonly RecordWrite[]): RecordWrite[] {
  return reverse.flatMap((r) => {
    if (r.type !== 'task') return [r];
    const fields = Object.fromEntries(Object.entries(r.fields).filter(([field]) => field !== 'done_at' && field !== 'next_due'));
    return Object.keys(fields).length ? [{ ...r, fields }] : [];
  });
}

/**
 * Ticks a one off and logs its completion, which keeps what the finish freed so a later untick can give it back.
 * `done_at` is when it was finished, if not now. Returns the exact reverse, for Undo.
 */
export async function tickOneOff(w: Writer, taskId: string, clock: Clock, done_at?: Instant): Promise<PlanChange> {
  const task = await getRecord(w.sql, 'task', taskId);
  if (!task) throw new Error(`No task ${taskId}`);
  if (!isRepeating(task) && task.done_at) return { writes: [] };
  const { task: fields, completion } = tick(task, clock, done_at);
  const reverse = await finish(w, task, fields, clock);
  await w.create('task_completion', { ...completion.fields, undo: undoOf(reverse) }, completion.id);
  const logged: RecordWrite = { type: 'task_completion', id: completion.id, fields: { deleted_at: nowInstant(clock) } };
  return { writes: [...reverse, logged] };
}

async function readFinish(w: Writer, completionId: string) {
  const completion = await getRecord(w.sql, 'task_completion', completionId);
  const task = completion && (await getRecord(w.sql, 'task', completion.task_id));
  if (!completion || !task) throw new Error(`No completion ${completionId}`);
  const all = await w.sql.all<TaskCompletion>('SELECT * FROM task_completion WHERE task_id = :task', { task: task.id });
  return { completion, task, all };
}

/**
 * What a reverse still gives back, as an untick or a later undo: blocks yet to start, and picks from this week on. Given
 * since, when the change was made, only what has started or passed since then is left out, so an undo still puts back
 * a block that had already passed or started, as when a missed block was answered or a block under way paused.
 */
export async function stillAhead(w: Writer, undo: readonly RecordWrite[], clock: Clock, since = -Infinity): Promise<RecordWrite[]> {
  const kept: RecordWrite[] = [];
  for (const write of undo) {
    if (write.type === 'time_block') {
      const block = await getRecord(w.sql, 'time_block', write.id);
      if (!block) continue;
      const start = instantMs(block.start);
      if (block.started_at && instantMs(block.started_at) > since) continue;
      if (start <= clock.now() && start > since) continue;
    }
    if (write.type === 'week_pick') {
      const pick = await getRecord(w.sql, 'week_pick', write.id);
      if (!pick) continue;
      if (pick.week_start < thisWeek(clock) && (since === -Infinity || pick.week_start >= weekStart(localDate(since, clock.zone())))) continue;
    }
    kept.push(write);
  }
  return kept;
}

/**
 * Unticks one finish of a one off, from its row or the finished list. Only the latest finish changes the task. Returns
 * the exact reverse.
 */
export async function untickOneOff(w: Writer, completionId: string, clock: Clock): Promise<PlanChange> {
  const { completion, task, all } = await readFinish(w, completionId);
  const result = untick(task, completion, all, clock);
  const latest = Object.keys(result.task).length > 0;
  return applyPlanChange(w, {
    writes: [
      ...(latest ? [{ type: 'task' as const, id: task.id, fields: result.task }] : []),
      { type: 'task_completion', id: completionId, fields: result.completion },
      ...(latest ? await stillAhead(w, (completion.undo ?? []) as RecordWrite[], clock) : []),
    ],
  });
}

/**
 * Opens a done task again, as unticking it in its list does: a one off gives up its last finish. `marked` is what marking
 * it done changed, where that's known, whose time still ahead comes back too. Returns the exact reverse, for Undo.
 */
export async function unmarkDone(w: Writer, taskId: string, clock: Clock, marked?: PlanChange): Promise<PlanChange> {
  const task = await getRecord(w.sql, 'task', taskId);
  if (!task?.done_at) return { writes: [] };
  if (marked) return applyPlanChange(w, { writes: await stillAhead(w, marked.writes, clock) });
  const finishes = await w.sql.all<TaskCompletion>('SELECT * FROM task_completion WHERE task_id = :task ORDER BY done_at DESC', { task: taskId });
  const last = finishes.find((c) => !c.deleted_at);
  if (last) return untickOneOff(w, last.id, clock);
  return applyPlanChange(w, { writes: [{ type: 'task', id: taskId, fields: { done_at: null } }] });
}

/**
 * Undo on a project's change line, which can come days later. Like an untick, it gives back only blocks still ahead and
 * picks from this week on, so time that has passed doesn't come back as a missed block. Returns the reverse.
 */
export async function undoProjectChange(w: Writer, plan: ProjectPlan, clock: Clock): Promise<PlanChange> {
  const undo = undoLastChange(plan);
  return undo ? applyPlanChange(w, { writes: await stillAhead(w, undo.writes, clock) }) : { writes: [] };
}

/** A goal for a new project or practice: one there is, or a new one by its name. */
export type GoalPick = { id: string } | { title: string } | null;

/**
 * A new home for an Inbox item. keep: the item stays open on its card, to add next: to the project, as its first task,
 * or anywhere after a practice or goal. backlog: a new goal takes the item into its backlog. Otherwise the item is what
 * was made, and closes with a link to it.
 */
export type Home =
  | { kind: 'project'; title: string; goal: GoalPick; start: LocalDate; end: LocalDate; keep: boolean }
  | { kind: 'practice'; title: string; goal: GoalPick; target_min: Minutes; per: Practice['per']; keep: boolean }
  | { kind: 'goal'; title: string; keep: boolean; backlog?: boolean };

/** What makeHome made: the record, and a goal made with it, for undoHome. */
export interface Made {
  type: 'project' | 'practice' | 'objective';
  id: string;
  goal: string | null;
}

/** Makes a project, practice or goal, with a new goal if asked. Returns what was made and the exact reverse. */
export async function addHome(w: Writer, home: Home, clock: Clock): Promise<{ made: Made; reverse: PlanChange }> {
  const now = nowInstant(clock);
  const pick = home.kind === 'goal' ? null : home.goal;
  const goal = pick && 'title' in pick ? await w.create('objective', { title: pick.title, state: 'active' }) : null;
  const objective_id = goal ?? (pick && 'id' in pick ? pick.id : null);
  const { title } = home;
  let made: Made;
  if (home.kind === 'project') {
    const id = await w.create('project', { objective_id, title, state: 'active', start: home.start, end: home.end, added_on: today(clock) });
    made = { type: 'project', id, goal };
  } else if (home.kind === 'practice') {
    made = { type: 'practice', id: await w.create('practice', { objective_id, title, target_min: home.target_min, per: home.per, preferred_times: [], state: 'active' }), goal };
  } else {
    made = { type: 'objective', id: await w.create('objective', { title, state: 'active' }), goal };
  }
  const gone = (type: RecordWrite['type'], id: string): RecordWrite => ({ type, id, fields: { deleted_at: now } });
  return { made, reverse: { writes: [gone(made.type, made.id), ...(goal ? [gone('objective', goal)] : [])] } };
}

/**
 * Makes a project, practice or goal from an Inbox item (addHome), all in the caller's one transaction.
 * An item that becomes what was made closes as a finish with its completion, as a ticked one off does, so it lists under Done tasks, and links to it; one kept is left as
 * it is, for the caller to add; one filed in a new goal's backlog takes extra with it. Returns what was made and the exact reverse.
 */
export async function makeHome(w: Writer, itemId: string, home: Home, clock: Clock, extra: Fields<'task'> = {}): Promise<{ made: Made; reverse: PlanChange }> {
  const now = nowInstant(clock);
  const { made, reverse } = await addHome(w, home, clock);
  let filed: RecordWrite[] = [];
  if (home.kind === 'goal' && home.backlog) {
    // The backlog is as new as its goal, so it goes with it on Undo.
    filed = [...(await fileToBacklog(w, made.id, [itemId], clock, extra)).writes, { type: 'project', id: backlogId(made.id), fields: { deleted_at: now } }];
  } else if (!home.keep) {
    const closed = await tickOneOff(w, itemId, clock);
    const linked = await applyPlanChange(w, { writes: [{ type: 'task', id: itemId, fields: { became: { type: made.type, id: made.id } } }] });
    filed = [...linked.writes, ...closed.writes];
  }
  return { made, reverse: { writes: [...filed, ...reverse.writes] } };
}

/**
 * Undoes makeHome. A project another device has put tasks in since stays, with a goal made with it, and only the item
 * comes back. Returns whether it stayed.
 */
export async function undoHome(w: Writer, itemId: string, made: Made, reverse: PlanChange): Promise<boolean> {
  const others =
    made.type === 'project' &&
    !!(await w.sql.get('SELECT id FROM task WHERE project_id = :project AND id != :item AND deleted_at IS NULL', { project: made.id, item: itemId }));
  const kept = new Set(others ? [made.id, made.goal] : []);
  await applyPlanChange(w, { writes: reverse.writes.filter((r) => !kept.has(r.id)) });
  return others;
}

/** Takes back one finish: a one off's by its completion's id, or a task's by its own. Returns the exact reverse, for Undo. */
export async function unmarkFinish(w: Writer, finish: { id: string; task_id: string }, clock: Clock, marked?: PlanChange): Promise<PlanChange> {
  return finish.id === finish.task_id ? unmarkDone(w, finish.task_id, clock, marked) : untickOneOff(w, finish.id, clock);
}

/** Marks a finish just taken back done again, when it was, so it keeps its day. */
export async function remarkFinish(w: Writer, finish: { id: string; task_id: string; at: Instant }, clock: Clock): Promise<void> {
  if (finish.id !== finish.task_id) return retickOneOff(w, finish.id, clock);
  const task = await getRecord(w.sql, 'task', finish.task_id);
  if (task?.kind === 'one_off') await tickOneOff(w, finish.task_id, clock, finish.at);
  else await closeTask(w, finish.task_id, 'done', clock, finish.at);
}

/** Ticks an unticked finish again from the finished list, giving back what it set when it's the latest again. */
export async function retickOneOff(w: Writer, completionId: string, clock: Clock): Promise<void> {
  const { completion, task, all } = await readFinish(w, completionId);
  const result = retick(task, completion, all, clock);
  await w.set('task_completion', completionId, result.completion);
  if (!Object.keys(result.task).length) return;
  const reverse = await finish(w, task, result.task, clock);
  await w.set('task_completion', completionId, { undo: undoOf(reverse) });
}
