// A day's done list: what was finished that day and the time worked, read from the records the app already keeps.
// Nothing about it is stored, so a day's list shrinks as retention removes what it reads (docs/retention.md). doneOn
// builds one day's list from records; loadDone reads the records for a day, or a week, through indexed queries, never
// the whole history. Each finish and block carries its task's tags, from the tasks read, and doneShown keeps those the
// tag filter shows. DonePages reads everything done, newest first, a page at a time, and findDone what a search finds of
// it; unmarkedOf says which finishes a list no longer reads because they were unmarked, whose rows it keeps.

import { deliveredMinutes, metAt } from './analytics';
import { workMinutes } from './blocks';
import type { Clock } from './clock';
import { addDays, dayRange, instantMs, localDate, toInstant } from './dates';
import { sharedSql } from './db';
import type { Db, DbChange, Sql } from './db';
import { blocksInRange, doneCompletions, doneTasks, finishesBefore, finishTimes, metMilestones, tasksOfProject } from './queries';
import type { BlockRow } from './queries';
import { getRecords, outcomeId } from './records';
import { searchList } from './search';
import { matchesFilter, tagsOf } from './tags';
import type { TagFilter } from './tags';
import type { Instant, LocalDate, Milestone, Minutes, Project, Task, TaskCompletion } from './types';

/** Blue for projects, purple for one offs, teal for practices and grey for planning, as Week draws them. */
export type DoneKind = 'project' | 'one_off' | 'practice' | 'planning';

export interface DoneRecords {
  /** The blocks of the days read, with their answers. */
  blocks: BlockRow[];
  /**
   * The tasks finished in those days, those their blocks and completions name, and the other tasks of a project whose
   * milestone a finish may have reached. Deleted ones too, since a tombstone keeps its task's title for 30 days.
   */
  tasks: Task[];
  completions: TaskCompletion[];
  /** Those marked met in those days, and those of the tasks finished. */
  milestones: Milestone[];
  projects: Project[];
}

export interface DoneBlock {
  block: BlockRow;
  kind: DoneKind;
  /** The project a task's block is for. */
  project: string | null;
  /** The zone its day and times are in: the block's own. */
  zone: string;
  /** Its task was deleted since. */
  deleted: boolean;
  /** Its task's tags: none for a practice's or planning's. */
  tags: string[];
}

/** Time worked: a block answered Done or Partly, or a practice logged. */
export interface DoneWork extends DoneBlock {
  minutes: Minutes;
  /** After Partly, the time still left. */
  left: Minutes | null;
}

export interface DoneFinish {
  /** A one off's completion, or the task or milestone. */
  id: string;
  type: 'task' | 'milestone';
  task_id: string | null;
  title: string;
  kind: 'project' | 'one_off';
  project: string | null;
  milestone: string | null;
  at: Instant;
  zone: string;
  deleted: boolean;
  /** Its task's tags: none for a milestone. */
  tags: string[];
  /** The day's time worked on the task, shown under its finish rather than twice. */
  work: DoneWork[];
}

/** A day's finishes. */
export interface FinishDay {
  date: LocalDate;
  finished: DoneFinish[];
}

export interface DoneDay extends FinishDay {
  /** Each in the order it happened. */
  finished: DoneFinish[];
  worked: DoneWork[];
  /** Blocks that ended that day with no answer yet. */
  unmarked: DoneBlock[];
  total: { finished: number; worked_min: Minutes; by_kind: Record<DoneKind, Minutes> };
}

const kindOf = (b: BlockRow): DoneKind =>
  b.practice_id ? 'practice' : b.task_kind === 'one_off' || b.task_kind === 'planning' ? b.task_kind : 'project';

/** Sorting an Inbox item into a project, practice or goal closes it, and planning finishes, but neither is doing. */
const counts = (t: Task | undefined): t is Task => !!t && !t.became && t.kind !== 'planning';

/** One day's list, from records loadDone read for a range that covers it. */
export function doneOn(date: LocalDate, records: DoneRecords, clock: Clock): DoneDay {
  const zone = clock.zone();
  const tasks = new Map(records.tasks.map((t) => [t.id, t]));
  const projects = new Map(records.projects.map((p) => [p.id, p]));
  const milestones = new Map(records.milestones.map((m) => [m.id, m]));
  const projectOf = (t: Task | undefined) => (t?.project_id ? (projects.get(t.project_id)?.title ?? null) : null);
  const onDay = (at: Instant, z: string) => localDate(at, z) === date;

  // A block's Done finishes its task at the block's end, or earlier when marked done before then, so within the block,
  // and that finish's day is in the block's zone, as the block's own day is. Any other finish keeps only its instant, so
  // its day is in this device's zone now: after travel, such a finish can move to the day before or after.
  const finishZone = (taskId: string, at: Instant) => {
    const ms = instantMs(at);
    const from = records.blocks.find((b) => b.task_id === taskId && b.result === 'done' && instantMs(b.start) <= ms && ms <= instantMs(b.end));
    return from?.tz || zone;
  };

  const finished: DoneFinish[] = [];
  const finish = (id: string, task: Task, at: Instant) => {
    const z = finishZone(task.id, at);
    if (!onDay(at, z)) return;
    const milestone = task.milestone_id ? (milestones.get(task.milestone_id)?.title ?? null) : null;
    const kind = task.kind === 'project' ? 'project' : 'one_off';
    finished.push({ id, type: 'task', task_id: task.id, title: task.title, kind, project: projectOf(task), milestone, at, zone: z, deleted: !!task.deleted_at, tags: tagsOf(task.tags), work: [] });
  };
  const completions = records.completions.filter((c) => !c.deleted_at);
  for (const c of completions) {
    const task = tasks.get(c.task_id);
    if (counts(task)) finish(c.id, task, c.done_at);
  }
  // A one off's finish has its completion, listed above.
  for (const t of records.tasks) {
    if (counts(t) && t.done_at && !completions.some((c) => c.task_id === t.id && c.done_at === t.done_at)) finish(t.id, t, t.done_at);
  }
  const kept = records.tasks.filter((t) => !t.deleted_at);
  for (const m of records.milestones) {
    const project = projects.get(m.project_id);
    const at = project && metAt(m, project, kept);
    if (!project || !at) continue;
    // Reached by its last task's finish, it's on that finish's day.
    const last = m.met_at ? undefined : kept.find((t) => t.milestone_id === m.id && t.done_at === at);
    const z = last ? finishZone(last.id, at) : zone;
    if (!onDay(at, z)) continue;
    finished.push({ id: m.id, type: 'milestone', task_id: null, title: m.title, kind: 'project', project: project.title, milestone: null, at, zone: z, deleted: !!m.deleted_at, tags: [], work: [] });
  }
  // Newest last, and a milestone after the task that reached it.
  finished.sort((a, b) => instantMs(a.at) - instantMs(b.at) || (a.type === b.type ? 0 : a.type === 'task' ? -1 : 1));

  const worked: DoneWork[] = [];
  const unmarked: DoneBlock[] = [];
  const by_kind: Record<DoneKind, Minutes> = { project: 0, practice: 0, one_off: 0, planning: 0 };
  const today = localDate(clock.now(), zone);
  const blocks = [...records.blocks].sort((a, b) => instantMs(a.start) - instantMs(b.start));
  for (const b of blocks) {
    const z = b.tz || zone;
    if (!onDay(b.start, z)) continue;
    const task = b.task_id ? tasks.get(b.task_id) : undefined;
    // Once a deleted task's tombstone has gone, its blocks name nothing and leave with it.
    if (b.task_id ? !task : !b.title) continue;
    const kind = kindOf(b);
    const shown: DoneBlock = { block: b, kind, project: projectOf(task), zone: z, deleted: !!task?.deleted_at, tags: tagsOf(task?.tags) };
    if (b.result === 'done' || b.result === 'partly') {
      const minutes = deliveredMinutes(b, { result: b.result, logged_min: b.logged_min ?? null }, workMinutes(b));
      if (minutes <= 0) continue;
      worked.push({ ...shown, minutes, left: b.result === 'partly' ? (b.remaining_min ?? null) : null });
      by_kind[kind] += minutes;
    } else if (!b.result && instantMs(b.ended_at ?? b.end) <= clock.now() && !task?.deleted_at) {
      // What Today asks about: work but not planning, and a practice only on its own day (reminders.missedBlocks).
      if (b.task_id ? kind !== 'planning' : date === today) unmarked.push(shown);
    }
  }

  const loose: DoneWork[] = [];
  for (const w of worked) {
    const under = [...finished].reverse().find((f) => f.task_id && f.task_id === w.block.task_id);
    if (under) under.work.push(w);
    else loose.push(w);
  }
  const worked_min = worked.reduce((sum, w) => sum + w.minutes, 0);
  return { date, finished, worked: loose, unmarked, total: { finished: finished.length, worked_min, by_kind } };
}

/**
 * The day as the tag filter shows it: the finishes and the time worked whose task has the chosen tags, a finish with
 * its time under it, and the totals adding up only those. Blocks waiting for an answer stay, as the filter isn't theirs.
 */
export function doneShown(day: DoneDay, filter: TagFilter | null): DoneDay {
  if (!filter?.tags.length) return day;
  const finished = day.finished.filter((f) => matchesFilter(f.tags, filter));
  const worked = day.worked.filter((w) => matchesFilter(w.tags, filter));
  const by_kind: Record<DoneKind, Minutes> = { project: 0, practice: 0, one_off: 0, planning: 0 };
  for (const w of [...finished.flatMap((f) => f.work), ...worked]) by_kind[w.kind] += w.minutes;
  const worked_min = Object.values(by_kind).reduce((sum, m) => sum + m, 0);
  return { ...day, finished, worked, total: { finished: finished.length, worked_min, by_kind } };
}

/** The most two zones' clocks differ by, UTC-12 to UTC+14, and so how far a record's day in its own zone can be from here. */
const ZONES_APART_MS = 26 * 3_600_000;

/** What doneOn needs for the days from `from` to `to`, in this device's zone, with the hours a block's zone can add. */
export async function loadDone(sql: Sql, clock: Clock, from: LocalDate, to: LocalDate = from): Promise<DoneRecords> {
  const zone = clock.zone();
  const range = {
    from_utc: toInstant(instantMs(dayRange(from, zone).from_utc) - ZONES_APART_MS),
    to_utc: toInstant(instantMs(dayRange(to, zone).to_utc) + ZONES_APART_MS),
  };
  const blocks = await blocksInRange(sql, range);
  const completions = await doneCompletions(sql, range);
  const met = await metMilestones(sql, range);
  const tasks = new Map((await doneTasks(sql, range)).map((t) => [t.id, t]));
  const named = [...completions.map((c) => c.task_id), ...blocks.flatMap((b) => (b.task_id ? [b.task_id] : []))];
  for (const t of await getRecords(sql, 'task', named.filter((id) => !tasks.has(id)))) tasks.set(t.id, t);

  // A finish under a milestone may have reached it, which takes all of its project's tasks to tell.
  const inRange = (at: Instant | null | undefined): at is Instant => !!at && at >= range.from_utc && at < range.to_utc;
  const reaching = [...tasks.values()].filter((t) => inRange(t.done_at) && t.milestone_id && t.project_id);
  for (const projectId of new Set(reaching.map((t) => t.project_id!))) {
    for (const t of await tasksOfProject(sql, projectId)) if (!tasks.has(t.id)) tasks.set(t.id, t);
  }
  const milestoneIds = reaching.map((t) => t.milestone_id!).filter((id) => !met.some((m) => m.id === id));
  const milestones = [...met, ...(await getRecords(sql, 'milestone', milestoneIds))];
  const projectIds = [...[...tasks.values()].flatMap((t) => (t.project_id ? [t.project_id] : [])), ...milestones.map((m) => m.project_id)];
  const projects = await getRecords(sql, 'project', projectIds);
  return { blocks, tasks: [...tasks.values()], completions, milestones, projects };
}

/** About how many finishes a page of everything done holds, and the most days one reads, however far apart they are. */
const PAGE = 30;
const PAGE_DAYS = 31;

export interface DonePage {
  /** The days with something done, newest first. */
  days: DoneDay[];
  /** The day the next page starts at, or null with nothing older. */
  next: LocalDate | null;
  /** The records it was read from, a change to any of which can change it. */
  ids: ReadonlySet<string>;
}

/**
 * A page of everything done, from the end of `to` back, in whole days so none is split between two pages. The times of
 * the next finishes come from the indexes, and only the days they cover are read, so a long history costs a page.
 * Given `until`, it goes back exactly that far, as a page read again does.
 */
export async function loadDonePage(sql: Sql, clock: Clock, to: LocalDate, filter: TagFilter | null = null, until?: LocalDate): Promise<DonePage> {
  const zone = clock.zone();
  const at = await finishesBefore(sql, { before: dayRange(to, zone).to_utc, limit: PAGE + 1, tags: filter });
  if (!at.length) return { days: [], next: null, ids: new Set() };
  const dayOf = (i: number) => localDate(at[i]!, zone);
  const from = [dayOf(Math.min(PAGE, at.length) - 1), addDays(dayOf(0), -PAGE_DAYS), until ?? ''].reduce((a, b) => (a > b ? a : b));
  // A finish's day can be the one after in its block's zone.
  const after = addDays(dayOf(0), 1);
  const last = after < to ? after : to;
  const next = at.length > PAGE || dayOf(at.length - 1) < from ? addDays(from, -1) : null;
  const days: DoneDay[] = [];
  const ids = new Set<string>();
  if (last >= from) {
    const records = await loadDone(sql, clock, from, last);
    for (let day = last; day >= from; day = addDays(day, -1)) {
      const done = doneShown(doneOn(day, records, clock), filter);
      if (done.finished.length) days.push(done);
    }
    for (const list of [records.tasks, records.completions, records.milestones, records.projects, records.blocks]) for (const r of list) ids.add(r.id);
    for (const b of records.blocks) ids.add(outcomeId(b.id));
  }
  if (until === undefined || !next || next < until) return { days, next, ids };
  const rest = await loadDonePage(sql, clock, next, filter, until);
  return { days: [...days, ...rest.days], next: rest.next, ids: new Set([...ids, ...rest.ids]) };
}

/** Past this many records in one change, as a sync brings, everything's read again rather than worked out page by page. */
const MANY_CHANGED = 100;

/**
 * Everything done as far back as a list has gone, kept between reads: after a change only the pages it touches are read
 * again, so a list scrolled back years costs a page for each change. `changed` hears every change to the database
 * before the read it brings on.
 */
export class DonePages {
  private pages: (DonePage & { to: LocalDate })[] = [];
  private showing = '';
  private readonly pending = new Set<string>();
  private changes = 0;

  constructor(private readonly clock: Clock) {}

  changed(change: DbChange): void {
    if (change.source === 'status') return;
    this.changes++;
    for (const id of change.ids ?? []) this.pending.add(id);
    if (change.landing || !change.ids || this.pending.size > MANY_CHANGED) {
      this.pages = [];
      this.pending.clear();
    }
  }

  /** The first `count` pages from the end of `to` back. */
  async read(sql: Sql, to: LocalDate, filter: TagFilter | null, count: number): Promise<{ days: DoneDay[]; more: boolean }> {
    const showing = JSON.stringify([to, filter, this.clock.zone()]);
    const changes = this.changes;
    const held = showing === this.showing ? this.pages : [];
    const moved = held.length && this.pending.size ? await this.touched(sql) : () => false;
    const pages: typeof this.pages = [];
    for (let next: LocalDate | null = to, n = 0; next && n < count; n++) {
      const was: (typeof this.pages)[number] | undefined = held[n]?.to === next ? held[n] : undefined;
      // The oldest page goes on to the start of the history, and any other as far as it did.
      const until: LocalDate | undefined = was && (was.next ? addDays(was.next, 1) : FIRST_DAY);
      const page: (typeof this.pages)[number] = was && !moved(was, until!) ? was : { ...(await loadDonePage(sql, this.clock, next, filter, until)), to: next };
      pages.push(page);
      next = page.next;
    }
    // A screen's read that stopped part way got no rows (Db.reading), and one a change landed in may be of before it.
    if (this.changes === changes && (await sql.get('SELECT 1 AS here'))) {
      this.pages = pages;
      this.showing = showing;
      this.pending.clear();
    }
    return { days: pages.flatMap((p) => p.days), more: !!pages.at(-1)?.next };
  }

  /** Whether a page needs reading again for what has changed: a record it was read from, or one that belongs in its days. */
  private async touched(sql: Sql): Promise<(page: DonePage & { to: LocalDate }, from: LocalDate) => boolean> {
    const ids = [...this.pending];
    const rows = await finishTimes(sql, ids);
    const days = rows.flatMap((r) => (r.at ? [localDate(r.at, this.clock.zone())] : []));
    const homes = [...ids, ...rows.flatMap((r) => (r.home ? [r.home] : []))];
    // A day either side, for a finish whose day is in its block's zone.
    return (page, from) => homes.some((id) => page.ids.has(id)) || days.some((day) => day >= addDays(from, -1) && day <= addDays(page.to, 1));
  }
}

/** Before anything was done. */
const FIRST_DAY: LocalDate = '1970-01-01';

/** The first of `list` that fill about `about` rows, taking all of the last one's day. */
function wholeDays<T>(list: readonly T[], about: number, dayOf: (x: T) => LocalDate): number {
  let n = Math.min(about, list.length);
  while (n > 0 && n < list.length && dayOf(list[n]!) === dayOf(list[n - 1]!)) n++;
  return n;
}

/**
 * About `about` of the finishes that what's typed finds (core/search.ts), newest first in whole days, with the tags the
 * filter has. A search finds no milestone.
 */
export async function findDone(sql: Sql, clock: Clock, search: { typed: string; known?: readonly string[]; filter?: TagFilter | null; about: number }): Promise<{ days: FinishDay[]; more: boolean }> {
  const { typed, known, filter, about } = search;
  const zone = clock.zone();
  const list = searchList(sharedSql(sql) as Db);
  await list.ready();
  const hits = (list.find(typed, known).find((g) => g.kind === 'done')?.hits ?? [])
    .flatMap((h) => (h.state === 'done' && h.day && (!filter || matchesFilter(h.tags, filter)) ? [{ id: h.id, task: h.of ?? h.id, at: h.day }] : []))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const shown = hits.slice(0, wholeDays(hits, about, (h) => localDate(h.at, zone)));
  const tasks = await getRecords(sql, 'task', shown.map((h) => h.task));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const projects = new Map((await getRecords(sql, 'project', tasks.flatMap((t) => t.project_id ?? []))).map((p) => [p.id, p.title]));
  const milestones = new Map((await getRecords(sql, 'milestone', tasks.flatMap((t) => t.milestone_id ?? []))).map((m) => [m.id, m.title]));
  const days: FinishDay[] = [];
  for (const h of shown) {
    const task = byId.get(h.task);
    if (!counts(task)) continue;
    const date = localDate(h.at, zone);
    if (days.at(-1)?.date !== date) days.push({ date, finished: [] });
    days.at(-1)!.finished.push({
      id: h.id,
      type: 'task',
      task_id: task.id,
      title: task.title,
      kind: task.kind === 'project' ? 'project' : 'one_off',
      project: projects.get(task.project_id ?? '') ?? null,
      milestone: milestones.get(task.milestone_id ?? '') ?? null,
      at: h.at,
      zone,
      deleted: false,
      tags: tagsOf(task.tags),
      work: [],
    });
  }
  return { days, more: hits.length > shown.length };
}

/** A finish and the day it's under. */
export interface SeenFinish {
  date: LocalDate;
  finish: DoneFinish;
}

/**
 * Of finishes a list showed and no longer reads, those unmarked since, as their tasks now are, for the list to keep in
 * their places. One that was deleted or dropped, or marked done again at another time, isn't among them.
 */
export async function unmarkedOf(sql: Sql, gone: readonly SeenFinish[]): Promise<SeenFinish[]> {
  if (!gone.length) return [];
  const of = (type: DoneFinish['type']) => gone.filter((g) => g.finish.type === type);
  const tasks = new Map((await getRecords(sql, 'task', of('task').map((g) => g.finish.task_id!))).map((t) => [t.id, t]));
  const logged = new Map((await getRecords(sql, 'task_completion', of('task').map((g) => g.finish.id))).map((c) => [c.id, c]));
  const milestones = new Map((await getRecords(sql, 'milestone', of('milestone').map((g) => g.finish.id))).map((m) => [m.id, m]));
  return gone.flatMap((g): SeenFinish[] => {
    const { finish } = g;
    if (finish.type === 'milestone') {
      const m = milestones.get(finish.id);
      return m && !m.deleted_at && !m.met_at ? [{ ...g, finish: { ...finish, title: m.title } }] : [];
    }
    const task = tasks.get(finish.task_id!);
    const done = finish.id === finish.task_id ? !!task?.done_at : !logged.get(finish.id)?.deleted_at;
    if (!task || task.deleted_at || task.cancelled_at || task.done_at || done) return [];
    return [{ ...g, finish: { ...finish, title: task.title, tags: tagsOf(task.tags) } }];
  });
}
