// What every planning step reads for one week, and the figures they share. The rules live in core; this only
// gathers records and hands them over.

import { loadAnalyticsData } from '../../../core/analytics';
import type { AnalyticsData } from '../../../core/analytics';
import { aimBucket, pushbackLately, weeklyAims } from '../../../core/capacity';
import type { Clock } from '../../../core/clock';
import { addWeeks, dayRange, nowInstant, thisWeek, today, weekRange } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { gatherBacklogs, gatherPlans, plannable, suggestions, weekMinutesByTask } from '../../../core/plan';
import type { PlanContext, WeekInput } from '../../../core/plan';
import { blocksInRange, completionsSince, doneTasks, needsNewTime, oneOffTasks, projectMilestones, projectTasks, pushbackBlocks, pushbackOutcomes, shownTasks, weekPicks } from '../../../core/queries';
import type { BlockRow, QueueRow } from '../../../core/queries';
import { isLater } from '../../../core/later';
import { askedInPlanning, queueItems } from '../../../core/queue';
import { beforeThisWeek } from '../../../core/dayList';
import { CALENDAR_ID, getRecord, getSettings, listRecords, weekPlanId } from '../../../core/records';
import { slotContext } from '../../../core/slots';
import type { AwayPeriod, CalendarSource, CalendarState, LocalDate, Minutes, Practice, Settings, Task, TaskCompletion, TimeBlock, WeekPick, WeekPlan } from '../../../core/types';
import { aimMinutes, weekNumbers } from '../../../core/weekNumbers';

export interface PlanningData {
  week: LocalDate;
  settings: Settings;
  records: AnalyticsData;
  /** This week's picks and the last finished plan's, which the queue checks against, and every week plan. */
  picks: WeekPick[];
  /** The week after's picks, which say where a task that needs a new time went. */
  nextPicks: WeekPick[];
  weekPlans: WeekPlan[];
  /** This week's blocks, and those after it, which keep a task off its day's list (core/dayList.ts). */
  blocks: BlockRow[];
  ahead: BlockRow[];
  /** What was ticked in the week, which counts toward aims when it had no block. */
  done: Task[];
  completions: TaskCompletion[];
  queue: QueueRow[];
  calendar: CalendarState | null;
  sources: CalendarSource[];
}

/** Past any block's start. */
const FAR_AHEAD = '9999-12-31T00:00:00Z';

/** The week's blocks and those after it, from one read in order of start, as blocksInRange gives them. */
function splitAhead(held: BlockRow[], to: string): { blocks: BlockRow[]; ahead: BlockRow[] } {
  const after = held.findIndex((b) => b.start >= to);
  return after < 0 ? { blocks: held, ahead: [] } : { blocks: held.slice(0, after), ahead: held.slice(after) };
}

/**
 * Reads the week it plans, not the whole history, as Week does (screens/week/data.ts): its blocks and picks, and the last
 * finished plan's picks for the queue; open tasks, those finished today, which Pick keeps struck through, every task and
 * milestone of an active or paused project, and the tasks the blocks and picks name; what was ticked in the week; and the
 * blocks and answers of the weeks pushbackLately counts. Every goal, project, practice, time away and week plan, which
 * are few. Each stop of Pick's estimate slider is a write, and every write has this read again.
 */
export async function loadPlanning(sql: Sql, clock: Clock, week: LocalDate): Promise<PlanningData> {
  const range = weekRange(week, clock.zone());
  const current = thisWeek(clock);
  const next = addWeeks(week, 1);
  const [settings, records, picks, nextPicks, weekPlans, held, done, completions, queue, calendar, sources] = await Promise.all([
    getSettings(sql),
    loadAnalyticsData(sql, {
      milestones: projectMilestones(sql),
      // A paused project's tasks too, which shownTasks leaves out, each once, by id as every reader returns them. One offs
      // and backlog tasks as Later reads them (core/later.ts), over shownTasks' copies.
      tasks: Promise.all([
        shownTasks(sql, { doneFrom: dayRange(today(clock), clock.zone()).from_utc, blocks: range, pushbackBefore: current, week }),
        projectTasks(sql, { this_week: current, now: nowInstant(clock) }),
        oneOffTasks(sql, { since: dayRange(today(clock), clock.zone()).from_utc, this_week: current, now: nowInstant(clock) }),
      ]).then((lists) => [...new Map(lists.flat().map((t) => [t.id, t])).values()].sort((a, b) => (a.id < b.id ? -1 : 1))),
      blocks: pushbackBlocks(sql, current),
      outcomes: pushbackOutcomes(sql, current),
    }),
    weekPicks(sql, week),
    weekPicks(sql, next).then((all) => all.filter((p) => p.week_start === next)),
    listRecords(sql, 'week_plan'),
    blocksInRange(sql, { from_utc: range.from_utc, to_utc: FAR_AHEAD }),
    doneTasks(sql, range),
    completionsSince(sql, { since: range.from_utc }),
    needsNewTime(sql),
    getRecord(sql, 'calendar', CALENDAR_ID),
    listRecords(sql, 'calendar_source'),
  ]);
  return { week, settings, records, picks, nextPicks, weekPlans, ...splitAhead(held, range.to_utc), done, completions, queue, calendar: calendar ?? null, sources };
}

/** What the week's open time and its use are worked out from: a little of what loadPlanning reads. */
export interface FitData {
  week: LocalDate;
  settings: Settings;
  /** This week's picks. */
  picks: WeekPick[];
  weekPlan: WeekPlan | null;
  practices: Practice[];
  /** This week's blocks, and those after it, which keep a task off its day's list. */
  blocks: BlockRow[];
  ahead: BlockRow[];
  /** The tasks the picks name, and the open tasks a day's list can show. */
  tasks: Task[];
  calendar: CalendarState | null;
  sources: CalendarSource[];
  /** Away dates, where a practice's set days need nothing. */
  away: AwayPeriod[];
}

/** Only what the fit needs, so Does it fit can show on every step without reading the whole history again. */
export async function loadFit(sql: Sql, clock: Clock, week: LocalDate): Promise<FitData> {
  const range = weekRange(week, clock.zone());
  const [settings, picks, weekPlan, practices, held, tasks, calendar, sources, away] = await Promise.all([
    getSettings(sql),
    listRecords(sql, 'week_pick'),
    getRecord(sql, 'week_plan', weekPlanId(week)),
    listRecords(sql, 'practice'),
    blocksInRange(sql, { from_utc: range.from_utc, to_utc: FAR_AHEAD }),
    shownTasks(sql, { blocks: range, week }),
    getRecord(sql, 'calendar', CALENDAR_ID),
    listRecords(sql, 'calendar_source'),
    listRecords(sql, 'away_period'),
  ]);
  return {
    week,
    settings,
    picks: picks.filter((p) => p.week_start === week),
    weekPlan: weekPlan && !weekPlan.deleted_at ? weekPlan : null,
    practices,
    ...splitAhead(held, range.to_utc),
    tasks,
    calendar: calendar ?? null,
    sources,
    away,
  };
}

/** The week's numbers (core/weekNumbers.ts), its open time, which the meter's full is, and how much of it is used. */
export function weekFit(d: FitData, clock: Clock) {
  const slot = slotContext({
    week: d.week,
    availability: d.settings.availability,
    avoided: d.settings.avoided_slots,
    sources: d.sources,
    calendar: d.calendar,
    blocks: d.blocks,
    clock,
    away: d.away,
    keptFree: d.weekPlan?.kept_free_days,
  });
  const numbers = weekNumbers({ ctx: slot, picks: d.picks, tasks: d.tasks, blocks: d.blocks, held: [...d.blocks, ...d.ahead], practices: d.practices, weekPlan: d.weekPlan, clock });
  const used = numbers.planned.total;
  return { slot, numbers, open: numbers.available - numbers.events, use: { used, free: numbers.free, over: Math.max(0, -numbers.free), share: numbers.share } };
}

/** The figures Pick tasks and Review share. later: this device shows Later, so a Later one off is never suggested. */
export function weekModel(d: PlanningData, clock: Clock, later = false) {
  const { week, settings, records } = d;
  const ctx: PlanContext = { settings, clock, away: records.away };
  const plans = gatherPlans(records.projects, records.milestones, records.tasks);
  const ranked = plannable(plans, ctx, week);
  // Goal backlogs: picked from their own band, never suggested, and scheduled like any picked task.
  const backlogs = gatherBacklogs(records.projects, records.milestones, records.tasks).filter((b) => b.project.state === 'active');
  const weekPlan = d.weekPlans.find((p) => p.week_start === week) ?? null;
  // Work missed 4 weeks ago or more is an ordinary task here, so the list stays short after time away.
  const queue = queueItems(d.queue, d.weekPlans, d.picks, clock).filter((q) => askedInPlanning(q, clock));
  const picks = d.picks.filter((p) => p.week_start === week);
  const blocks: TimeBlock[] = d.blocks.map((b) => ({ ...b, tz: b.tz ?? clock.zone() }));
  // shortcut: only this week's blocks keep a task off, so one held by an unanswered block of an earlier week shows here too; read those blocks if that confuses.
  const left = beforeThisWeek(records.tasks, d.blocks, clock, week);
  const { slot, numbers, open, use } = weekFit({ ...d, picks, weekPlan, practices: records.practices, away: records.away, tasks: records.tasks }, clock);
  const input: WeekInput = {
    weekStart: week,
    picks,
    blocks,
    // Missed blocks, and tasks whose day went by before this week, wait under Needs a new time.
    carried: new Set([...queue.filter((q) => !q.stale).map((q) => q.id), ...left.map((r) => r.task.id)]),
    stale: new Set(queue.filter((q) => q.stale).map((q) => q.id)),
    aims: weekPlan?.aims ?? {},
    oneOffAim: settings.one_offs_weekly_aim ?? null,
    freeMin: use.free,
  };
  const oneOffs = records.tasks.filter((t) => t.kind === 'one_off');
  const hints = suggestions(plans, later ? oneOffs.filter((t) => !isLater(t, today(clock))) : oneOffs, input, ctx);

  const bucketOf = new Map(records.tasks.map((t) => [t.id, aimBucket(t)]));
  const add = (into: Record<string, Minutes>, taskId: string | null | undefined, minutes: Minutes) => {
    const bucket = taskId ? bucketOf.get(taskId) : undefined;
    if (bucket) into[bucket] = (into[bucket] ?? 0) + minutes;
  };
  // Pick tasks counts each task's share or its time placed, as suggestions do; Review counts what's placed and what was
  // ticked with no block, as Week does.
  const planned: Record<string, Minutes> = {};
  for (const [taskId, minutes] of weekMinutesByTask(input)) add(planned, taskId, minutes);
  const range = weekRange(week, clock.zone());
  const placedBy = aimMinutes({ placed: slot.placed, blocks: d.blocks, tasks: records.tasks, done: d.done, completions: d.completions, from: range.from_utc, to: range.to_utc });
  const aimRows = (got: Record<string, Minutes>) =>
    weeklyAims({ projects: ranked.map((p) => p.project), oneOffsAim: settings.one_offs_weekly_aim, weekPlan, got });

  const pushback = pushbackLately(d.weekPlans, records, clock);

  return { ctx, plans, ranked, backlogs, weekPlan, queue, left, picks, slot, numbers, open, use, input, oneOffs, hints, pushback, planned, placedBy, aimRows };
}

export type WeekModel = ReturnType<typeof weekModel>;
