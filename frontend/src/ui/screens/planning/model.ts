// What every planning step reads for one week, and the figures they share. The rules live in core; this only
// gathers records and hands them over.

import { loadAnalyticsData } from '../../../core/analytics';
import type { AnalyticsData } from '../../../core/analytics';
import { aimBucket, openTime, pushbackLately, weeklyAims, weekUse } from '../../../core/capacity';
import type { Clock } from '../../../core/clock';
import { blockMinutes, dayRange, nowInstant, thisWeek, today, weekRange } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { gatherBacklogs, gatherPlans, plannable, suggestions, weekMinutesByTask } from '../../../core/plan';
import type { PlanContext, WeekInput } from '../../../core/plan';
import { blocksInRange, needsNewTime, oneOffTasks, placedMinutes, projectMilestones, projectTasks, pushbackBlocks, pushbackOutcomes, shownTasks, weekPicks } from '../../../core/queries';
import type { BlockRow, QueueRow } from '../../../core/queries';
import { isLater } from '../../../core/later';
import { queueItems } from '../../../core/queue';
import { beforeThisWeek } from '../../../core/dayList';
import { CALENDAR_ID, getRecord, getSettings, listRecords, weekPlanId } from '../../../core/records';
import { practicesLeft, slotContext } from '../../../core/slots';
import type { AwayPeriod, CalendarSource, CalendarState, LocalDate, Minutes, Practice, Settings, TimeBlock, WeekPick, WeekPlan } from '../../../core/types';

export interface PlanningData {
  week: LocalDate;
  settings: Settings;
  records: AnalyticsData;
  /** This week's picks and the last finished plan's, which the queue checks against, and every week plan. */
  picks: WeekPick[];
  weekPlans: WeekPlan[];
  /** This week's blocks. */
  blocks: BlockRow[];
  queue: QueueRow[];
  calendar: CalendarState | null;
  sources: CalendarSource[];
  /** Time placed this week that wasn't picked and is still to come: practices and repeating work. */
  placed: Minutes;
}

/**
 * Reads the week it plans, not the whole history, as Week does (screens/week/data.ts): its blocks and picks, and the last
 * finished plan's picks for the queue; open tasks, those finished today, which Pick keeps struck through, every task and
 * milestone of an active or paused project, and the tasks the blocks and picks name; and the blocks and answers of the
 * weeks pushbackLately counts. Every goal, project, practice, time away and week plan, which are few. Each stop of Pick's
 * estimate slider is a write, and every write has this read again.
 */
export async function loadPlanning(sql: Sql, clock: Clock, week: LocalDate): Promise<PlanningData> {
  const range = weekRange(week, clock.zone());
  const current = thisWeek(clock);
  const [settings, records, picks, weekPlans, blocks, queue, calendar, sources, placed] = await Promise.all([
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
    listRecords(sql, 'week_plan'),
    blocksInRange(sql, range),
    needsNewTime(sql),
    getRecord(sql, 'calendar', CALENDAR_ID),
    listRecords(sql, 'calendar_source'),
    placedMinutes(sql, { ...range, week_start: week, now: nowInstant(clock) }),
  ]);
  return { week, settings, records, picks, weekPlans, blocks, queue, calendar: calendar ?? null, sources, placed };
}

/** What the week's open time and its use are worked out from: a little of what loadPlanning reads. */
export interface FitData {
  week: LocalDate;
  settings: Settings;
  /** This week's picks. */
  picks: WeekPick[];
  weekPlan: WeekPlan | null;
  practices: Practice[];
  blocks: BlockRow[];
  calendar: CalendarState | null;
  sources: CalendarSource[];
  placed: Minutes;
  /** Away dates, where a practice's set days need nothing. */
  away: AwayPeriod[];
}

/** Only what the fit needs, so Does it fit can show on every step without reading the whole history again. */
export async function loadFit(sql: Sql, clock: Clock, week: LocalDate): Promise<FitData> {
  const range = weekRange(week, clock.zone());
  const [settings, picks, weekPlan, practices, blocks, calendar, sources, placed, away] = await Promise.all([
    getSettings(sql),
    listRecords(sql, 'week_pick'),
    getRecord(sql, 'week_plan', weekPlanId(week)),
    listRecords(sql, 'practice'),
    blocksInRange(sql, range),
    getRecord(sql, 'calendar', CALENDAR_ID),
    listRecords(sql, 'calendar_source'),
    placedMinutes(sql, { ...range, week_start: week, now: nowInstant(clock) }),
    listRecords(sql, 'away_period'),
  ]);
  return {
    week,
    settings,
    picks: picks.filter((p) => p.week_start === week),
    weekPlan: weekPlan && !weekPlan.deleted_at ? weekPlan : null,
    practices,
    blocks,
    calendar: calendar ?? null,
    sources,
    placed,
    away,
  };
}

/** The week's open time, and how much of it practices, repeating work and picks use. */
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
  });
  const open = openTime(slot);
  // A pick counts its share, or its task's time placed this week when that's more, as the aim meters count it:
  // placedMinutes leaves out picked tasks' blocks.
  // shortcut: picks count in full in a week under way, work already done on them too; take off their past blocks if replanning mid-week reads too full.
  const counted = weekMinutesByTask({ weekStart: d.week, picks: d.picks, blocks: d.blocks.map((b) => ({ ...b, tz: b.tz ?? clock.zone() })) });
  const picked = d.picks.reduce((sum, p) => sum + (counted.get(p.task_id) ?? p.minutes), 0);
  // Practices still to place take their time too, so Pick tasks counts them before Schedule.
  const practices = practicesLeft(d.practices, slot, d.weekPlan?.skipped_practices ?? [], d.weekPlan?.skipped_sessions ?? []).reduce((sum, p) => sum + p.minutes, 0);
  const repeating = d.placed + practices;
  return { slot, open, repeating, use: weekUse({ open, placed: repeating, picked }) };
}

/** The figures Pick tasks and Review share. later: this device shows Later, so a Later one off is never suggested. */
export function weekModel(d: PlanningData, clock: Clock, later = false) {
  const { week, settings, records } = d;
  const ctx: PlanContext = { settings, clock, away: records.away };
  const plans = gatherPlans(records.projects, records.milestones, records.tasks);
  const ranked = plannable(plans, ctx);
  // Goal backlogs: picked from their own band, never suggested, and scheduled like any picked task.
  const backlogs = gatherBacklogs(records.projects, records.milestones, records.tasks).filter((b) => b.project.state === 'active');
  const weekPlan = d.weekPlans.find((p) => p.week_start === week) ?? null;
  const queue = queueItems(d.queue, d.weekPlans, d.picks, clock);
  const picks = d.picks.filter((p) => p.week_start === week);
  const blocks: TimeBlock[] = d.blocks.map((b) => ({ ...b, tz: b.tz ?? clock.zone() }));
  // shortcut: only this week's blocks keep a task off, so one held by an unanswered block of an earlier week shows here too; read those blocks if that confuses.
  const left = beforeThisWeek(records.tasks, d.blocks, clock, week);
  const { slot, open, repeating, use } = weekFit({ ...d, picks, weekPlan, practices: records.practices, away: records.away }, clock);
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
  // Pick tasks counts each task's share or its time placed, as suggestions do; Review counts what's placed.
  const planned: Record<string, Minutes> = {};
  const placedBy: Record<string, Minutes> = {};
  for (const [taskId, minutes] of weekMinutesByTask(input)) add(planned, taskId, minutes);
  for (const b of d.blocks) add(placedBy, b.task_id, blockMinutes(b));
  const aimRows = (got: Record<string, Minutes>) =>
    weeklyAims({ projects: ranked.map((p) => p.project), oneOffsAim: settings.one_offs_weekly_aim, weekPlan, got });

  const pushback = pushbackLately(d.weekPlans, records, clock);

  return { ctx, plans, ranked, backlogs, weekPlan, queue, left, picks, slot, open, repeating, use, input, oneOffs, hints, pushback, planned, placedBy, aimRows };
}

export type WeekModel = ReturnType<typeof weekModel>;
